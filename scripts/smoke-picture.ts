// Opt-in smoke check: a picture that one of the app's own tools hands back in the middle of a call reaches the model. One short
// real call on the real sign-in of the provider named, with a throwaway study folder. The tool's reply is a card with four
// random letters drawn on it; the letters are nowhere in the request or in the reply's text, so the model can give them only by
// seeing the picture.
//
//   npm run smoke:picture -- claude
//   npm run smoke:picture -- codex
//   npm run smoke:picture -- gemini
//
// `--model <id>` and `--effort <level>` choose the model (each provider's cheapest at low effort when absent). `--events <file>`
// also writes each event a command-line tool prints to that file, one a line (Codex and Gemini).
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import * as z from "zod/v4";
import { defineAppTool } from "../src/core/calls/app-tools.ts";
import { runModelCall, type CallDeps } from "../src/core/calls/call.ts";
import { realCodexBackend } from "../src/core/calls/codex-backend.ts";
import { realGeminiBackend } from "../src/core/calls/gemini-backend.ts";
import { isEffort } from "../src/core/calls/models.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { describeOutage } from "../src/core/calls/outage.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { openStudyDb } from "../src/core/db.ts";
import { STUDY_DIR_ENV } from "../src/core/study-folder.ts";

const DEFAULT_MODEL = { claude: "claude-haiku-5-5", codex: "gpt-6.1-terra", gemini: "gemini-4-hydrogen" } as const;
type Provider = keyof typeof DEFAULT_MODEL;

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const provider = args[0] as Provider;
if (!(provider in DEFAULT_MODEL)) throw new Error("name a provider: npm run smoke:picture -- claude | codex | gemini");
const model = flag("--model") ?? DEFAULT_MODEL[provider];
const effort = flag("--effort") ?? "low";
const eventsFile = flag("--events");
if (!isEffort(effort)) throw new Error(`no such effort: ${effort}`);

/** Each event of a command-line tool's turn, also written to the file that was asked for. */
function tapped<I, E>(run: (inv: I) => AsyncIterable<E>): (inv: I) => AsyncIterable<E> {
  return (inv) => {
    const events = run(inv);
    return (async function* () {
      for await (const e of events) {
        if (eventsFile !== undefined) appendFileSync(eventsFile, `${JSON.stringify(e)}\n`);
        yield e;
      }
    })();
  };
}

// Four letters nobody could guess, without the ones that look like another letter or a digit.
const LETTERS = "ABCDEFGHJKLMNPRSTUVWXYZ";
const mark = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join("");

/** The card: the four letters, large and black on white. */
function card(): Uint8Array {
  const canvas = createCanvas(640, 240);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 640, 240);
  ctx.fillStyle = "black";
  ctx.font = "bold 120px Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(mark.split("").join(" "), 320, 120);
  return canvas.toBuffer("image/png");
}

const shape = defineShape({
  name: "give_answer",
  description: "Give the four letters on the card.",
  schema: z.object({ letters: z.string().min(1).describe("The four letters drawn on the card, with no spaces. If you were shown no picture, write NONE.") }),
  extraChecks: (v) => (v.letters.replace(/\s+/g, "").toUpperCase() === mark ? [] : ["letters: those are not the letters on the card; call show_card and read them from the picture"]),
});
const tool = defineAppTool({
  name: "show_card",
  description: "Shows the card: its reply holds a picture of it. It takes no input.",
  fields: {},
  run: async () => ({ text: "The card is the picture in this reply.", images: [{ data: card(), mediaType: "image/png" }] }),
});

const dir = mkdtempSync(join(tmpdir(), "otto-smoke-picture-"));
const db = openStudyDb({ [STUDY_DIR_ENV]: dir });
const codex = realCodexBackend();
const gemini = realGeminiBackend();
const deps: CallDeps = { db, codex: { ...codex, run: tapped((inv) => codex.run(inv)) }, gemini: { ...gemini, run: tapped((inv) => gemini.run(inv)) } };
let exitCode = 0;
try {
  saveSetting(db, "teacher", model, effort);
  console.log(`${provider}: ${model}, effort ${effort}; the card's letters are ${mark}`);
  const started = Date.now();
  const result = await runModelCall(deps, {
    job: "teacher",
    system: "You answer in the shape you are given and nothing else.",
    prompt: "Call the tool show_card. Its reply holds a picture of a card with four letters on it. Give those four letters.",
    shape,
    tools: [tool],
  });
  if (result.ok) {
    console.log("outcome: ok; the model read", JSON.stringify(result.value.letters));
  } else {
    exitCode = 1;
    console.log(`outcome: ${result.outcome}\nreason: ${result.reason}`);
    if (result.outage !== undefined) console.log("screen would say:", describeOutage(result.outage));
  }
  console.log("tools used:", JSON.stringify(result.toolUses), `| took ${((Date.now() - started) / 1000).toFixed(1)} s`);
  for (const row of db.prepare("SELECT job, model, effort, provider, outcome, attempts, input_tokens, output_tokens, error FROM model_calls").all()) console.log("logged row:", JSON.stringify(row));
} catch (e) {
  exitCode = 1;
  console.log("failed:", e instanceof Error ? e.message : String(e));
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
