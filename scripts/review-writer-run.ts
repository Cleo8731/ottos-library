// A test run of the Review question writer: for each concept and each model in an input file, it
// writes one question (the writer picks the format) and saves everything about it, so questions
// from different models can be compared.
//
//   npm run review:writer -- --study <study folder> --input <input.json> --out <output folder> [--keep-copy]
//
// Before anything else the script copies the study folder into a new temporary folder and works
// only on the copy. That step is not optional: the script never opens the folder named by --study,
// it refuses an output folder inside it, and it refuses to work on the real study folder
// (%USERPROFILE%\Otto's Library) itself. Nothing is written to --study. The copy is deleted at the end
// (--keep-copy keeps it). The calls are real: they use the models named in the file, on the
// user's own Claude subscription or Codex sign-in, one after another.
//
// The input file is JSON (see scripts/review-writer-run.example.json):
//
//   {
//     "models": [                          // each is run on every concept, in this order
//       { "id": "claude-opus-5-5", "effort": "high" },   // ids as in src/core/calls/models.ts,
//       { "id": "gpt-6.2-sol", "effort": "high" }        // for example claude-sonnet-5-5
//     ],
//     "concepts": [
//       {
//         "note": "cd-05",                 // the note's id in the study folder; it must have a claims file
//         "history": [                     // optional, made up: the user's last Review questions, latest first.
//           {                              // When it is left out, the concept has no Review history, and if
//             "day": "2026-11-20",         // the copy holds its finished lesson, the lesson's practice
//             "format": "pick",            // questions and "taught" line are given instead.
//             "kind": "say what it is",    // the question's kind label, or null
//             "grade": "wrong",            // right, wrong, or idk (the user pressed "I don't know")
//             "stem": "...",
//             "key": "the key, in words",
//             "options": [                 // pick only; [] for the other formats
//               { "text": "...", "right": true },
//               { "text": "...", "right": false, "lure": "misconception", "error": "..." }
//             ],                           // lure is one of wrong_procedure, misconception, look_alike,
//             "given": "what the user gave on a miss, in words, or null"   // own_earlier_wrong, dropped_condition, other
//           }
//         ],
//         "justTaught": {                  // optional, made up: replaces the copy's own lesson practice;
//           "taught": "how the lesson taught it",   // used only when "history" is empty or left out
//           "practice": [ /* the same shape as history items */ ]
//         },
//         "assessment": { "date": "2026-11-21", "text": "what the last conversation found" }   // optional, made up
//       }
//     ]
//   }
//
// For each concept and model it writes `<out>/<note id>__<model id>.json` holding: the question as it
// would be stored, the code checks' result ("passed_first_time", "passed_after_retry" or "failed")
// with the problems of each refused answer, the call's start, end, seconds, token counts, attempts and
// outcome, the model and effort, and the whole input the writer was given. It also writes
// `<out>/summary.json` and `<out>/summary.md`, one row for each question.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseRunFile, runReviewWriterTest } from "../src/core/review/writer-run.ts";

const { values } = parseArgs({ options: { study: { type: "string" }, input: { type: "string" }, out: { type: "string" }, "keep-copy": { type: "boolean" } } });
if (values.study === undefined || values.input === undefined || values.out === undefined) {
  console.error("Usage: npm run review:writer -- --study <study folder> --input <input.json> --out <output folder> [--keep-copy]");
  process.exit(1);
}

try {
  const input = parseRunFile(JSON.parse(readFileSync(resolve(values.input), "utf8")));
  const summary = await runReviewWriterTest({ study: values.study, input, out: values.out, keepCopy: values["keep-copy"] === true, log: (line) => console.log(line) });
  const failed = summary.rows.filter((r) => r.result === "failed").length;
  console.log(`\nDone: ${summary.rows.length} question${summary.rows.length === 1 ? "" : "s"} (${failed} failed). Files are in ${resolve(values.out)}.`);
  process.exitCode = failed === 0 ? 0 : 1;
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
