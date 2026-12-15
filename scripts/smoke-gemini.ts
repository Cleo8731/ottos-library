// Opt-in smoke check for Gemini: real calls through the call layer, on the real Antigravity sign-in (the user's Google
// plan). They use a throwaway study folder, never the real one, and draw a little on the plan's usage.
//
//   npm run smoke:gemini                 one tiny call, with no tools
//   npm run smoke:gemini -- tool         a call that must use one of the app's own tools to answer
//   npm run smoke:gemini -- web          a call that searches the web and must read a web page to answer
//   npm run smoke:gemini -- scan         reads a page of a PDF as a picture, as PDF reading does
//   npm run smoke:gemini -- usage        reads both tools' usage as the usage stop does; no model is called
//
// `--events <file>` also writes each event the tool prints to that file, one a line. `--model <id>` and `--effort <level>`
// choose the model (Gemini 4 Hydrogen at low effort when absent).
//
// It prints the sign-in check, the call's outcome, the tools the model used and the row that was logged.
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import * as z from "zod/v4";
import { defineAppTool } from "../src/core/calls/app-tools.ts";
import { runModelCall, type CallDeps } from "../src/core/calls/call.ts";
import { realGeminiBackend, type GeminiBackend } from "../src/core/calls/gemini-backend.ts";
import { isEffort } from "../src/core/calls/models.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { describeOutage } from "../src/core/calls/outage.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { codexUsageReader, geminiUsageReader } from "../src/core/calls/tool-usage.ts";
import { openStudyDb } from "../src/core/db.ts";
import { pageReaderFor } from "../src/core/sources/scan.ts";
import { STUDY_DIR_ENV } from "../src/core/study-folder.ts";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const mode = args[0] !== undefined && !args[0].startsWith("--") ? args[0] : "plain";
const model = flag("--model") ?? "gemini-4-hydrogen";
const effort = flag("--effort") ?? "low";
const eventsFile = flag("--events");
if (!isEffort(effort)) throw new Error(`no such effort: ${effort}`);

// The real tool, with each of its events also written to the file that was asked for.
const real = realGeminiBackend();
const gemini: GeminiBackend = {
  ...real,
  run(inv) {
    const events = real.run(inv);
    return (async function* () {
      for await (const e of events) {
        if (eventsFile !== undefined) appendFileSync(eventsFile, `${JSON.stringify(e)}\n`);
        yield e;
      }
    })();
  },
};

const SECRET = "pelican";
const system = "You answer in the shape you are given and nothing else.";

const dir = mkdtempSync(join(tmpdir(), "otto-smoke-gemini-"));
const db = openStudyDb({ [STUDY_DIR_ENV]: dir });
const deps: CallDeps = { db, gemini };
let exitCode = 0;

const said = (result: Awaited<ReturnType<typeof runModelCall>>): void => {
  if (result.ok) {
    console.log("outcome: ok", JSON.stringify(result.value), JSON.stringify(result.author));
  } else {
    exitCode = 1;
    console.log(`outcome: ${result.outcome}\nreason: ${result.reason}`);
    if (result.outage !== undefined) console.log("screen would say:", describeOutage(result.outage));
  }
  console.log("tools used:", JSON.stringify(result.toolUses));
};

try {
  if (mode === "usage") {
    const at = new Date().toISOString();
    for (const [name, read] of [["Gemini", geminiUsageReader()], ["ChatGPT", codexUsageReader()]] as const) {
      const started = Date.now();
      const windows = await read(at).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
      console.log(`${name} usage, read in ${Date.now() - started} ms:`, JSON.stringify(windows));
    }
  } else {
    console.log("antigravity status:", JSON.stringify(await gemini.status()));
    saveSetting(db, "teacher", model, effort);
    saveSetting(db, "pdf_reader", model, effort);
    const started = Date.now();
    if (mode === "plain") {
      const shape = defineShape({
        name: "give_answer",
        description: "Give the greeting and the sum.",
        schema: z.object({ greeting: z.string().min(1).describe("The single word: hello"), sum: z.number().int().describe("The result of 2 + 3") }),
        extraChecks: (v) => (v.sum === 5 ? [] : [`sum: must be 5, not ${v.sum}`]),
      });
      said(await runModelCall(deps, { job: "teacher", system, prompt: "Say hello and add 2 and 3.", shape }));
    } else if (mode === "tool") {
      const shape = defineShape({
        name: "give_answer",
        description: "Give the secret word.",
        schema: z.object({ word: z.string().min(1).describe("The secret word, as the tool gave it.") }),
        extraChecks: (v) => (v.word.trim().toLowerCase() === SECRET ? [] : ["word: that is not the secret word; call the tool secret_word to get it"]),
      });
      const tool = defineAppTool({ name: "secret_word", description: "Gives the secret word. It takes no input.", fields: {}, run: async () => ({ text: `The secret word is ${SECRET}.` }) });
      said(await runModelCall(deps, { job: "teacher", system, prompt: "Call the tool secret_word, then give the word it told you.", shape, tools: [tool] }));
    } else if (mode === "web") {
      const shape = defineShape({
        name: "give_answer",
        description: "Give the page's main heading.",
        schema: z.object({ heading: z.string().min(1).describe("The text of the page's main heading, word for word.") }),
        extraChecks: (v) => (/example domain/i.test(v.heading) ? [] : ["heading: that is not the heading of the page; read the page first"]),
      });
      said(await runModelCall(deps, { job: "teacher", system, prompt: "First search the web for: example.com reserved example domain. Then read the web page at https://example.com and give the text of its main heading. If one of the two is refused, go on with the other.", shape, webSearch: true }));
    } else if (mode === "scan") {
      const pdf = await PDFDocument.create();
      const page = pdf.addPage([600, 300]);
      page.drawText("The bird on this page", { x: 60, y: 190, size: 36, font: await pdf.embedFont(StandardFonts.Helvetica) });
      page.drawText(`is a ${SECRET}.`, { x: 60, y: 130, size: 36, font: await pdf.embedFont(StandardFonts.Helvetica) });
      const pages = await pageReaderFor(deps).read({ fileName: "bird.pdf", pdf: await pdf.save(), pages: [1] });
      for (const [n, page] of pages) console.log(`--- page ${n}${page.shown ? " (shown as printed)" : ""}\n${page.text}`);
      if (![...pages.values()].some((page) => page.text.toLowerCase().includes(SECRET))) {
        exitCode = 1;
        console.log("the page's words were not read");
      }
    } else {
      throw new Error(`no such mode: ${mode}`);
    }
    console.log(`took ${((Date.now() - started) / 1000).toFixed(1)} s`);
    for (const row of db.prepare("SELECT id, job, model, effort, provider, outcome, attempts, input_tokens, output_tokens, cache_read_tokens, error FROM model_calls").all()) console.log("logged row:", JSON.stringify(row));
  }
} catch (e) {
  exitCode = 1;
  console.log("failed:", e instanceof Error ? e.message : String(e));
  for (const row of db.prepare("SELECT job, model, outcome, error FROM model_calls").all()) console.log("logged row:", JSON.stringify(row));
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
