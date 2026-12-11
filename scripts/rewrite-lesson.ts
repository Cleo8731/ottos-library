// Marks one written, unfinished lesson as replaced, so the app writes a fresh lesson for the
// same concept the next time that concept is opened (or the next time lessons are written
// ahead). It is for trying a new lesson design on a lesson that already exists. The study
// folder is the one in OTTO_STUDY_DIR, else the default one, as in the app itself. A finished
// lesson is refused: it is the record of what the user studied.
//
//   npm run rewrite:lesson -- <lesson id>
//   npm run rewrite:lesson -- --list
//
// The lesson id is the number in the `lessons` table. The Learn list does not show it, so
// `--list` prints the lessons that can be replaced. A running app needs no restart: it reads
// the table each time it builds the Learn list, so leave Learn and come back to see the
// concept as not written yet.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DB_FILE_NAME, openStudyDb } from "../src/core/db.ts";
import { studyDirPath } from "../src/core/study-folder.ts";
import { markLessonReplaced } from "../src/core/teach/lessons.ts";
import type { Lesson } from "../src/shared/lesson.ts";

const studyDir = studyDirPath();
if (!existsSync(join(studyDir, DB_FILE_NAME))) {
  console.error(`There is no ${DB_FILE_NAME} in ${studyDir}. Set OTTO_STUDY_DIR to a study folder.`);
  process.exit(1);
}
const db = openStudyDb();
try {
  const arg = process.argv[2];
  if (arg === "--list") {
    const rows = db.prepare("SELECT id, note_id, lesson, answers, opened_at FROM lessons WHERE state = 'written' ORDER BY id").all() as {
      id: number;
      note_id: string;
      lesson: string;
      answers: string;
      opened_at: string | null;
    }[];
    if (rows.length === 0) console.log("No written, unfinished lessons.");
    for (const row of rows) {
      const answered = Object.keys(JSON.parse(row.answers) as object).length;
      console.log(`${row.id}\t${row.note_id}\t${(JSON.parse(row.lesson) as Lesson).conceptTitle}\t${row.opened_at === null ? "not opened" : `opened, ${answered} answered`}`);
    }
  } else {
    const id = Number(arg);
    if (arg === undefined || !Number.isInteger(id) || id < 1) {
      console.error("Name the lesson: npm run rewrite:lesson -- <lesson id>   (or --list to see them)");
      process.exit(1);
    }
    const result = markLessonReplaced(db, id);
    if (!result.ok) {
      console.error(result.message);
      process.exit(1);
    }
    console.log(`Marked lesson ${result.lessonId} ("${result.title}", note ${result.noteId}) as replaced in ${studyDir}.`);
    if (result.answered > 0) console.log(`The ${result.answered} answer${result.answered === 1 ? "" : "s"} given in it are not carried over.`);
    console.log("Open the concept in Learn to have the app write a fresh lesson (leave Learn and come back if it is already open).");
  }
} finally {
  db.close();
}
