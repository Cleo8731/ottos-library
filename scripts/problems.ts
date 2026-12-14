// Prints what went wrong in a study record: the model calls that failed, the answers the app's checks refused (with
// each reason, and how long a rewrite took), the tool calls a model was told no to, each feature's failures and the
// errors nothing else catches.
//
//   npm run problems                     everything in the record
//   npm run problems -- 2026-12-13       from that day on (a date or a time, in UTC)
//
// It only reads, so the app may be open. The study folder is OTTO_STUDY_DIR, or the app's own folder in the home
// folder, as in the app. All the work is in src/core/problem-report.ts.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { problemsIn, problemsText } from "../src/core/problem-report.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";

const since = process.argv[2] ?? "";
if (since === "--help" || (since !== "" && Number.isNaN(Date.parse(since)))) {
  console.log("Usage: npm run problems -- [from this date or time, for example 2026-12-13]");
  process.exit(since === "--help" ? 0 : 1);
}
const studyDir = studyDirPath();
console.log(`Study folder: ${studyDir} (${STUDY_DIR_ENV} moves it)\n`);
const db = new DatabaseSync(join(studyDir, "study.db"), { readOnly: true });
console.log(problemsText(problemsIn(db, since)));
db.close();
