// Opt-in smoke check: one tiny real call through the call layer, on the real Claude
// sign-in. It prints the sign-in check, the call's outcome and the row that was logged.
// Run it with `npm run smoke:claude`. It uses a throwaway study folder, never the real one.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as z from "zod/v4";
import { openStudyDb } from "../src/core/db.ts";
import { STUDY_DIR_ENV } from "../src/core/study-folder.ts";
import { runModelCall } from "../src/core/calls/call.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { describeOutage } from "../src/core/calls/outage.ts";
import { checkSignIn } from "../src/core/calls/sign-in.ts";
import { resolveSetting } from "../src/core/calls/settings.ts";

const shape = defineShape({
  name: "give_answer",
  description: "Give the greeting and the sum.",
  schema: z.object({
    greeting: z.string().min(1).describe("The single word: hello"),
    sum: z.number().int().describe("The result of 2 + 3"),
  }),
  extraChecks: (v) => (v.sum === 5 ? [] : [`sum: must be 5, not ${v.sum}`]),
});

const dir = mkdtempSync(join(tmpdir(), "otto-smoke-"));
const db = openStudyDb({ [STUDY_DIR_ENV]: dir });
let exitCode = 0;
try {
  const job = resolveSetting(db, "smoke_test");
  console.log(`job smoke_test: ${job.model}, effort ${job.effort}`);
  console.log("sign-in check:", JSON.stringify(await checkSignIn()));

  const result = await runModelCall(
    { db },
    {
      job: "smoke_test",
      system: "You answer in the shape you are given and nothing else.",
      prompt: "Say hello and add 2 and 3.",
      shape,
    },
  );
  if (result.ok) {
    console.log("outcome: ok");
    console.log("value:", JSON.stringify(result.value));
    console.log("author tag:", JSON.stringify(result.author));
  } else {
    exitCode = 1;
    console.log(`outcome: ${result.outcome}`);
    console.log("reason:", result.reason);
    if (result.outage !== undefined) console.log("screen would say:", describeOutage(result.outage));
  }

  // The logged row, without the long input text.
  const row = db.prepare("SELECT * FROM model_calls WHERE id = ?").get(result.callId) as Record<string, unknown>;
  console.log("logged row:", JSON.stringify({ ...row, input: `<${String(row["input"]).length} characters>` }, null, 2));
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
