// Opt-in smoke check: one tiny real call that must use Claude Code's WebSearch tool,
// through the call layer, on the real Claude sign-in. It proves web search works on the
// subscription before the Librarian builds on it. Run it with `npm run smoke:websearch`.
// It uses a throwaway study folder, never the real one.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as z from "zod/v4";
import { openStudyDb } from "../src/core/db.ts";
import { STUDY_DIR_ENV } from "../src/core/study-folder.ts";
import { runModelCall } from "../src/core/calls/call.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { describeOutage } from "../src/core/calls/outage.ts";

const shape = defineShape({
  name: "give_answer",
  description: "Give the answer found on the web.",
  schema: z.object({
    page_title: z.string().min(1).describe("The title of the web page the answer came from."),
    page_url: z.string().min(1).describe("The address of that page."),
    answer: z.string().min(1).describe("One sentence: what the Python Software Foundation's documentation calls the standard module for binary search on sorted lists."),
  }),
});

const dir = mkdtempSync(join(tmpdir(), "otto-smoke-web-"));
const db = openStudyDb({ [STUDY_DIR_ENV]: dir });
let exitCode = 0;
try {
  const result = await runModelCall(
    { db },
    {
      job: "smoke_test",
      system: "Search the web with the WebSearch tool, then answer in the shape you are given.",
      prompt: "Use WebSearch to find the documentation page for Python's bisect module. Report that page's title and address, and what the module is for.",
      shape,
      webSearch: true,
    },
  );
  console.log("tool uses:", JSON.stringify(result.toolUses));
  if (result.ok) {
    console.log("outcome: ok");
    console.log("value:", JSON.stringify(result.value, null, 2));
    if ((result.toolUses["WebSearch"] ?? 0) === 0) {
      exitCode = 1;
      console.log("PROBLEM: the call finished but never used WebSearch");
    }
  } else {
    exitCode = 1;
    console.log(`outcome: ${result.outcome}`);
    console.log("reason:", result.reason);
    if (result.outage !== undefined) console.log("screen would say:", describeOutage(result.outage));
  }
  const row = db.prepare("SELECT outcome, attempts, input_tokens, output_tokens, started_at, ended_at FROM model_calls WHERE id = ?").get(result.callId);
  console.log("logged row:", JSON.stringify(row));
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
