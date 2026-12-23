// Gives a seeded sample study (npm run seed:design) a file of extra reading and what it adds to the course's written notes, one in each
// state, so the "Added to notes" list of Materials can be photographed. No model is called: the additions are written here by hand and put
// into the notes as the app puts them in. The folder must be named in OTTO_STUDY_DIR, so this never touches the default study folder.
//
//   OTTO_NO_CALLS=1 OTTO_STUDY_DIR=C:\temp\otto-full node scripts/seed-additions.ts [all]
//
// With "all", every addition is in its note, which is how the list looks on most days.
import { NO_CALLS_ENV } from "../src/core/calls/no-calls.ts";
import { openStudyDb } from "../src/core/db.ts";
import { improvedNote, nextClaim, type AdditionToNote } from "../src/core/librarian/improve-note.ts";
import { additionRows, insertAddition, setAddition, takeOut } from "../src/core/librarian/note-additions.ts";
import { markGapFiles } from "../src/core/librarian/state.ts";
import { modelWriter, NoteStore } from "../src/core/notes/store.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";

if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "" || process.env[NO_CALLS_ENV] !== "1") {
  console.error(`Set ${STUDY_DIR_ENV} to a sample study folder and ${NO_CALLS_ENV}=1. This script never uses the default study folder.`);
  process.exit(1);
}

const READING = `# Notes on proofs and common slips

Binary search always ends, because each step leaves a strictly shorter range and a range cannot have fewer than zero items.

When two keys land on the same position, the usual repair is to keep a short list there and to grow the table once it is three quarters full.

A heap of n items has about log n levels, because each level holds twice as many items as the one above it.

In the sliding window each end only ever moves to the right, so the whole scan takes at most 2n steps.

Two pointers never miss a pair: the pair that is thrown away with an end cannot reach the sum with any item that is left.`;

/** For each note: what was found, the words the passage starts with, where the addition stands, and what the writer adds when it has. */
const ADDITIONS: { note: string; adds: string; starts: string; state: "added" | "coming" | "failed" | "struck"; text?: string; said?: string }[] = [
  {
    note: "cd-05",
    state: "added",
    starts: "Binary search always ends",
    adds: "It proves why the search always ends, which your note only assumes.",
    text: "**Why it ends.** Each step leaves a strictly shorter range, and a range cannot have fewer than zero items, so the loop has to stop.",
    said: "It now shows why the search always ends, and why `lo = mid` would never stop.",
  },
  {
    note: "cd-02",
    state: "added",
    starts: "When two keys land on the same position",
    adds: "It says how a hash map repairs two keys at one position, which your note only says it does.",
    text: "The usual repair keeps a short list at that position, and the table grows once it is about three quarters full, so the lists stay short.",
    said: "It now says how a hash map handles two keys that land on the same position, and when it grows.",
  },
  { note: "cd-08", state: "coming", starts: "A heap of n items", adds: "It shows where the log n comes from: each level of a heap holds twice as many items as the one above it." },
  { note: "cd-04", state: "failed", starts: "In the sliding window each end", adds: "It counts the steps of the whole scan: at most 2n, because each end only moves to the right." },
  {
    note: "cd-03",
    state: "struck",
    starts: "Two pointers never miss a pair",
    adds: "It shows why two pointers never miss a pair.",
    text: "**Why no pair is missed.** The pair that is thrown away with an end cannot reach the sum with any item that is left.",
    said: "It now shows why two pointers never miss a pair.",
  },
];

const everyOne = process.argv[2] === "all";
const db = openStudyDb();
const notes = await NoteStore.open(studyDirPath(), db);
const sources = new SourceStore(studyDirPath());
const { record } = await takeFile(sources, "cd", "Proofs and common slips.md", new TextEncoder().encode(READING));
markGapFiles(db, "cd", [record.id]);

const now = new Date();
for (const a of ADDITIONS) {
  if (everyOne && a.text === undefined) continue;
  insertAddition(db, "cd", a.note, { adds: a.adds, passages: [{ source: record.id, startsWith: a.starts, about: "what it adds" }] }, now);
  const id = additionRows(db, "cd").at(-1)!.id;
  if (a.state === "failed") setAddition(db, id, { status: "failed", problem: "It took too long and was stopped." }, now);
  if (a.text === undefined || a.said === undefined) continue;
  const note = notes.read(a.note)!;
  const claims = notes.claimsOf(a.note);
  const claim = `c${nextClaim(claims, note.body)}`;
  // After the note's first paragraph.
  const out: AdditionToNote = {
    pieces: [{ after: note.body.trim().slice(0, 40), text: `${a.text}⟦${claim}⟧` }],
    claims: [{ id: claim, basis: { kind: "quote", source: record.id, quote: a.starts } }],
    said: a.said,
  };
  const made = improvedNote(out, note, claims, sources);
  await notes.write({
    draft: made.draft,
    by: modelWriter({ model: "claude-opus-5-6", effort: "xhigh" }),
    what: `Add to the note on ${note.title} from extra reading`,
    why: a.said,
    meaningChanged: false,
    claims: made.claims,
  });
  const struck = a.state === "struck" && !everyOne;
  if (struck) await takeOut(notes, a.note, made.change);
  setAddition(db, id, { status: struck ? "struck" : "done", change: made.change }, now);
}
console.log(additionRows(db, "cd").map((a) => `${a.noteId} ${a.status}`).join("\n"));
db.close();
