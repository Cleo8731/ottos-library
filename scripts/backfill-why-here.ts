// One-time backfill of the "whyHere" line for the concepts of plans made before lenses existed (SN-2): one
// model call for each subject that has plan rows, on the course planner's job (its model and effort come from
// Settings, else from the job table). All the work is in src/core/librarian/backfill-why-here.ts; this file
// reads the command line and prints.
//
//   npm run backfill:why-here -- --dry-run          makes the calls and prints the lines, writes nothing
//   npm run backfill:why-here                       writes the lines, for every subject that has plan rows
//   npm run backfill:why-here -- ssd                only the subject with this code (add --dry-run to look first)
//
// Close the app first. The study folder is OTTO_STUDY_DIR, or "Otto's Library" in the home folder, as in the app.
// Only a row that has no line gets one, and only its `entry` changes, so running it twice is safe. A subject
// whose answer the app refused twice is left as it was. The call stops, as the app's own jobs do, while the
// user's Claude usage is at or over the percent set in Settings. Every call is saved in the model calls table.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DB_FILE_NAME, openStudyDb } from "../src/core/db.ts";
import { resolveSetting } from "../src/core/calls/settings.ts";
import { PlanUsage } from "../src/core/calls/plan-usage.ts";
import { BACKFILL_JOB, BackfillRefused, backfillWhyHere, type SubjectResult } from "../src/core/librarian/backfill-why-here.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";

const USAGE = `Usage: npm run backfill:why-here -- [--dry-run] [<subject code>]
  --dry-run   make the calls and print the lines, but write nothing
Close the app first.`;

const { values, positionals } = parseArgs({ options: { "dry-run": { type: "boolean" }, help: { type: "boolean" } }, allowPositionals: true });
if (values.help === true || positionals.length > 1) {
  console.log(USAGE);
  process.exit(values.help === true ? 0 : 1);
}
const dryRun = values["dry-run"] === true;
const subject = positionals[0];

const studyDir = studyDirPath();
if (!existsSync(join(studyDir, DB_FILE_NAME))) {
  console.error(`There is no ${DB_FILE_NAME} in ${studyDir}. Set ${STUDY_DIR_ENV} to a study folder.`);
  process.exit(1);
}
console.log(`Study folder: ${studyDir} (${STUDY_DIR_ENV} moves it)`);
console.log(dryRun ? "Dry run: the lines are printed and nothing is written." : "Writing: each line goes into its concept's row. Close the app first if it is open.");

const db = openStudyDb();
let exitCode = 0;
try {
  const job = resolveSetting(db, BACKFILL_JOB);
  console.log(`Model: ${job.model}, effort ${job.effort} (the "${BACKFILL_JOB}" job's choice in Settings, else its default)`);
  const print = (r: SubjectResult): void => {
    console.log(`\n== ${r.name} (${r.subject})`);
    if (r.status === "nothing-to-do") {
      console.log(`Nothing to do: ${r.alreadyHave === 0 ? "it has no concepts" : `all ${r.alreadyHave} concepts already have a line`}. No call was made.`);
      return;
    }
    if (r.status === "written" || r.status === "dry-run") {
      for (const l of r.lines) console.log(`  ${l.key} (${l.title}): ${l.whyHere}`);
      console.log(
        r.status === "dry-run"
          ? `Dry run: ${r.lines.length} lines given (model call ${r.callId}); nothing written.`
          : `Wrote ${r.written} of ${r.lines.length} lines (model call ${r.callId})${r.skipped === 0 ? "" : `; ${r.skipped} left alone because the row had changed meanwhile`}.`,
      );
      return;
    }
    exitCode = 1;
    console.error(
      r.status === "refused"
        ? `Nothing was changed for this subject: the app refused the model's lines twice (model call ${r.callId}). ${r.reason}`
        : r.status === "held"
          ? `Not started, and the run stops here: ${r.reason}`
          : `Nothing was changed for this subject: the call failed (model call ${r.callId}). ${r.reason}`,
    );
  };
  const results = await backfillWhyHere({ db, usage: new PlanUsage({ db }), onResult: print }, { dryRun, ...(subject === undefined ? {} : { subject }) });
  const done = results.filter((r) => r.status === "written" || r.status === "dry-run").length;
  const written = results.reduce((n, r) => n + (r.status === "written" ? r.written : 0), 0);
  console.log(`\n${dryRun ? "Dry run done" : "Done"}: ${done} of ${results.length} subjects ${dryRun ? "given lines" : `written, ${written} lines in all`}.`);
} catch (e) {
  if (e instanceof BackfillRefused) console.error(e.message);
  else throw e;
  exitCode = 1;
} finally {
  db.close();
}
process.exit(exitCode);
