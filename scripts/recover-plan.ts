// Takes the plan a model call gave but the app refused, from the study record, repairs it as the
// app repairs a refused plan, and saves it as the subject's plan for the yes:
//
//   npm run recover:plan -- <subject code> <model call id>
//   for example: npm run recover:plan -- ssd 2
//
// Close the app first. The study folder is OTTO_STUDY_DIR, or "Otto's Library" in the home folder, as
// in the app. A plan that is already approved (its notes are being written) or being made now is
// never replaced. All the work is in src/core/librarian/recover.ts; this file reads the command
// line and prints.
import { openStudyDb } from "../src/core/db.ts";
import { recoverPlan } from "../src/core/librarian/recover.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";

const args = process.argv.slice(2);
const code = args[0];
const callId = Number(args[1]);
if (args.includes("--help") || args.length !== 2 || code === undefined || !Number.isInteger(callId) || callId < 1) {
  console.log("Usage: npm run recover:plan -- <subject code> <model call id>\nExample: npm run recover:plan -- ssd 2\nClose the app first.");
  process.exit(args.includes("--help") ? 0 : 1);
}

const studyDir = studyDirPath();
console.log(`Study folder: ${studyDir} (${STUDY_DIR_ENV} moves it)`);
const db = openStudyDb();
const notes = await NoteStore.open(studyDir, db);
const sources = new SourceStore(studyDir);
const result = recoverPlan({ db, notes, sources }, code, callId);
db.close();
if (!result.ok) {
  console.error(`Nothing was saved. ${result.reason}`);
  process.exit(1);
}
console.log(`Saved the plan for "${code}" from model call ${result.callId}: ${result.concepts} concepts in ${result.sections} sections, and ${result.additions} recommended additions. It now waits for your yes.`);
if (result.problems.length === 0) console.log("The app found no problem to fix in it.");
else {
  console.log(`The app fixed ${result.problems.length} ${result.problems.length === 1 ? "problem" : "problems"}; the yes page lists them:`);
  for (const line of result.problems) console.log(`  - ${line}`);
}
