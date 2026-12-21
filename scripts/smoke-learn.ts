// Opt-in check: one real lesson, written by the real Teacher on the user's Claude sign-in,
// from a seeded note. It prints the time, the tokens from model_calls, and the lesson's
// blocks, so its teaching can be judged. The study folder must be named in OTTO_STUDY_DIR
// (seed it first with `npm run seed:dev`), so this never touches the real study folder.
//
//   OTTO_STUDY_DIR=C:\temp\otto-dev npm run seed:dev
//   OTTO_STUDY_DIR=C:\temp\otto-dev node scripts/smoke-learn.ts cd-05
import { openStudyDb } from "../src/core/db.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { exampleSections, stepNumbers, type LessonSource } from "../src/shared/lesson.ts";

if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "") {
  console.error(`Set ${STUDY_DIR_ENV} to a seeded study folder. This script never uses the default study folder.`);
  process.exit(1);
}
const noteId = process.argv[2] ?? "cd-05";
const studyDir = studyDirPath();
const db = openStudyDb();
const notes = await NoteStore.open(studyDir, db);
const service = new LessonService({ db, studyDir, notes, onEvent: (e) => e.kind === "stage" && console.log(`  [${e.stage}]`) });

const source = (s: LessonSource): string => (s.type === "note" ? s.refs.map((r) => `${r.note}#${r.claim}`).join(" ") : s.type === "note-text" ? `note text: ${s.note}` : s.type === "computed" ? `computed: ${s.how}` : "beyond the notes");

console.log(`Writing a lesson on ${noteId}...`);
const started = Date.now();
const result = await service.open(noteId);
const seconds = ((Date.now() - started) / 1000).toFixed(1);
let exitCode = 0;
if (!result.ok) {
  exitCode = 1;
  console.log(`FAILED after ${seconds} s: ${result.message}`);
} else {
  const lesson = result.view.lesson;
  console.log(`Written in ${seconds} s.\n`);
  console.log(`# ${lesson.conceptTitle}\nWIN: ${lesson.win}\nGOAL LINE: ${lesson.goalLine ?? "(none)"}\nTAUGHT: ${lesson.taught}\n`);
  lesson.blocks.forEach((b, i) => {
    const head = `[${i}] ${b.kind.toUpperCase()}`;
    if (b.kind === "heading") console.log(`${head}: ${b.text}\n`);
    else if (b.kind === "text") console.log(`${head}${b.role === undefined ? "" : ` (${b.role})`}  <${source(b.source)}>\n${b.text}\n`);
    else if (b.kind === "example") {
      console.log(`${head}: ${b.title}`);
      for (const { name, lines } of exampleSections(b)) {
        if (name !== undefined) console.log(`  ${name}`);
        const numbers = stepNumbers(lines);
        lines.forEach((s, n) => {
          const number = numbers[n] === null ? "" : `${numbers[n]}. `;
          console.log(`  ${number}${s.title === undefined ? "" : `${s.title}: `}${s.text}  <${source(s.source)}>`);
        });
      }
      console.log();
    } else if (b.kind === "reveal") console.log(`${head}\n  PROMPT: ${b.prompt}\n  ANSWER: ${b.answer.text}  <${source(b.answer.source)}>\n`);
    else if (b.kind === "excerpt") console.log(`${head}  ${b.ref.note}#${b.ref.claim}\n`);
    else {
      const q = b.question;
      console.log(`${head} (${q.body.format})  key <${source(q.source)}>\n  STEM: ${q.stem}`);
      if (q.body.format === "pick") for (const o of q.body.options) console.log(`   ${o.right ? "*" : "-"} ${o.text}\n       feedback: ${o.feedback}`);
      else if (q.body.format === "select_all") for (const o of q.body.items) console.log(`   ${o.in ? "[x]" : "[ ]"} ${o.text}\n       why: ${o.why}`);
      else if (q.body.format === "match") {
        console.log(`   left: ${q.body.left.map((l) => `${l.id}=${l.text}`).join(" | ")}
   right: ${q.body.right.map((r) => `${r.id}=${r.text}`).join(" | ")}`);
      } else {
        console.log(`   shown: ${q.body.pieces.map((p) => `${p.id}=${p.text}`).join(" | ")}\n   key: ${q.body.key.join(" ")}\n   right: ${q.body.feedback.right}\n   wrong: ${q.body.feedback.wrong}`);
      }
      console.log(`  EXPLANATION: ${q.explanation}\n`);
    }
  });
}
const rows = db.prepare("SELECT id, job, model, effort, started_at, ended_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, attempts, outcome, error FROM model_calls").all();
console.log("model_calls:", JSON.stringify(rows.map((r) => ({ ...r })), null, 2));
db.close();
process.exit(exitCode);
