// Opt-in smoke check for Codex: real calls through the call layer, on the real Codex
// sign-in (the user's ChatGPT plan). They use a throwaway study folder, never the real one,
// and draw a little on the plan's usage.
//
//   npm run smoke:codex                    one tiny call, with the app's tool server and web search off
//   npm run smoke:codex -- scan file.pdf   reads the pages of a scanned PDF as pictures, as PDF reading does
//
// It prints the sign-in check, the call's outcome and the row that was logged.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as z from "zod/v4";
import { openStudyDb } from "../src/core/db.ts";
import { STUDY_DIR_ENV } from "../src/core/study-folder.ts";
import { runModelCall } from "../src/core/calls/call.ts";
import { realCodexBackend } from "../src/core/calls/codex-backend.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { describeOutage } from "../src/core/calls/outage.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { codexPageReader } from "../src/core/sources/scan.ts";

const shape = defineShape({
  name: "give_answer",
  description: "Give the greeting and the sum.",
  schema: z.object({
    greeting: z.string().min(1).describe("The single word: hello"),
    sum: z.number().int().describe("The result of 2 + 3"),
    note: z.string().optional().describe("Leave this out."),
  }),
  extraChecks: (v) => (v.sum === 5 ? [] : [`sum: must be 5, not ${v.sum}`]),
});

const [mode, file] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "otto-smoke-codex-"));
const db = openStudyDb({ [STUDY_DIR_ENV]: dir });
let exitCode = 0;
try {
  console.log("codex status:", JSON.stringify(await realCodexBackend().status()));
  const log = (): void => {
    for (const row of db.prepare("SELECT id, job, model, effort, provider, outcome, attempts, input_tokens, output_tokens, cache_read_tokens, started_at, ended_at, error FROM model_calls").all()) console.log("logged row:", JSON.stringify(row));
  };
  if (mode === "scan") {
    if (file === undefined) throw new Error("name a PDF: npm run smoke:codex -- scan file.pdf");
    const started = Date.now();
    const pages = await codexPageReader({ db }).read({ fileName: file, pdf: new Uint8Array(readFileSync(file)), pages: [1, 2] });
    console.log(`read in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    for (const [n, page] of pages) console.log(`--- page ${n}${page.shown ? " (shown as printed)" : ""}\n${page.text}`);
  } else {
    saveSetting(db, "teacher", "gpt-6.1-terra", "low");
    const result = await runModelCall({ db }, { job: "teacher", system: "You answer in the shape you are given and nothing else.", prompt: "Say hello and add 2 and 3.", shape });
    if (result.ok) {
      console.log("outcome: ok", JSON.stringify(result.value), JSON.stringify(result.author));
    } else {
      exitCode = 1;
      console.log(`outcome: ${result.outcome}\nreason: ${result.reason}`);
      if (result.outage !== undefined) console.log("screen would say:", describeOutage(result.outage));
    }
  }
  log();
} catch (e) {
  exitCode = 1;
  console.log("failed:", e instanceof Error ? e.message : String(e));
  for (const row of db.prepare("SELECT job, model, outcome, error FROM model_calls").all()) console.log("logged row:", JSON.stringify(row));
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
