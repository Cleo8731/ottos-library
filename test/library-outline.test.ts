// The Library's outline (the courses' side of the split page): each course's sections in the plan's order, each note with how it
// stands, the place of a note for a search result or a press in the graph; and the page's layout as it is kept on this computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writingCounts, type CoursesView, type QueueItemView, type QueueStatus, type StudiedSectionView, type SubjectCourse } from "../src/shared/courses.ts";
import type { LibraryGraph, NotePlacement, RecallState } from "../src/shared/notes.ts";
import { DEFAULT_LAYOUT, LEFT_MIN, sanitizeLayout } from "../src/renderer/library/layout-store.ts";
import { buildOutline, chapterFoldOf, isUnwritten, placeOf, placesOf, rowId, STATE_WORDS } from "../src/renderer/library/outline.ts";

const item = (key: string, noteId: string, status: QueueStatus): QueueItemView => ({ key, noteId, title: `Note ${key}`, status, problem: null, waitingFor: [], after: [], asked: false, urgent: false });
const section = (title: string, keys: string[], chapter: string | null = null): StudiedSectionView => ({ title, chapter, concepts: keys.length, keys, studied: false, some: false, items: keys.map((key) => ({ key, title: `Note ${key}`, idea: "", depth: "Understand" as const, studied: false })) });
const course = (code: string, order: number, sections: StudiedSectionView[], queue: QueueItemView[]): SubjectCourse =>
  ({ code, name: code.toUpperCase(), order, stage: "writing", sections: [], studiedSections: sections, queue, more: null }) as unknown as SubjectCourse;
const placed = (code: string, order: number, title: string | null): NotePlacement => ({ course: code, courseName: code.toUpperCase(), courseOrder: order, section: title });
const note = (id: string, shell = false) => ({ id, title: `Title ${id}`, subject: "x", term: id, ...(shell ? { shell: true as const } : {}) });

const courses: CoursesView = {
  pause: null,
  atOnce: 4,
  subjects: [
    course(
      "cd",
      0,
      [section("Arrays", ["a", "b", "c", "gone"]), section("Graphs", ["d", "e", "f"]), section("Other concepts", ["g"]), section("Empty", ["gone"])],
      [item("b", "cd-02", "done"), item("a", "cd-01", "done"), item("c", "cd-03", "existing"), item("gone", "cd-09", "dropped"), item("d", "cd-04", "writing"), item("e", "cd-05", "queued"), item("f", "cd-06", "shell"), item("g", "cd-07", "failed")],
    ),
    course("sd", 1, [section("Caching", ["x", "y"])], [item("x", "sd-01", "done"), item("y", "cd-03", "existing")]),
    course("ml", 2, [], []),
  ],
};
const recall: Record<string, RecallState> = { "cd-01": { kind: "studied", recall: 0.9, due: false }, "cd-02": { kind: "studied", recall: 0.4, due: true }, "sd-01": { kind: "never" } };
const library: LibraryGraph = {
  graph: { notes: [note("cd-01"), note("cd-02"), note("cd-03"), note("cd-04", true), note("cd-05", true), note("cd-06", true), note("cd-07", true), note("sd-01"), note("zz-02"), note("aa-01", true)], prerequisites: [], arguments: [], kindOf: [] },
  recall,
  placements: {
    "cd-01": [placed("cd", 0, "Arrays")],
    "cd-04": [placed("cd", 0, "Graphs")],
    "cd-07": [placed("cd", 0, null)],
    "cd-03": [placed("cd", 0, "Arrays"), placed("sd", 1, "Caching")],
    "sd-01": [placed("sd", 1, "Caching")],
  },
  unreadable: [],
};

test("the outline lists each course's sections in the plan's order, each note in teaching order with how it stands", () => {
  const outline = buildOutline(courses, library);
  assert.deepEqual(outline.courses.map((c) => c.code), ["cd", "sd", "ml"]);
  const [cd, sd, ml] = outline.courses;
  // A dropped concept is left out, and a section left with no note is not listed.
  assert.deepEqual(cd!.sections.map((s) => [s.title, s.notes.map((n) => `${n.id}:${n.state}`)]), [
    ["Arrays", ["cd-01:studied", "cd-02:due", "cd-03:never"]],
    ["Graphs", ["cd-04:writing", "cd-05:waiting", "cd-06:unwritten"]],
    ["Other concepts", ["cd-07:failed"]],
  ]);
  assert.deepEqual(cd!.sections.map((s) => `${s.written} of ${s.notes.length}`), ["3 of 3", "0 of 3", "0 of 1"]);
  // A course's count is of the notes that have their text, so its sections' counts add up to it; the rest are not written yet
  // or could not be written.
  assert.deepEqual(courses.subjects.map(writingCounts), [
    { total: 7, written: 3, writing: 1, failed: 1, notWritten: 2 },
    { total: 2, written: 2, writing: 0, failed: 0, notWritten: 0 },
    { total: 0, written: 0, writing: 0, failed: 0, notWritten: 0 },
  ]);
  assert.equal(cd!.sections[0]!.notes[0]!.title, "Note a");
  // A section's key is its area's in the graph: the plan's own title, and "Other notes" for notes the plan's sections do not list.
  assert.deepEqual(cd!.sections.map((s) => s.region), ["cd/Arrays", "cd/Graphs", "cd/Other notes"]);
  assert.deepEqual(sd!.sections.map((s) => [s.region, s.notes.map((n) => n.id)]), [["sd/Caching", ["sd-01", "cd-03"]]]);
  assert.deepEqual(ml!.sections, []);
  // Notes no course holds come last, by title.
  assert.deepEqual(outline.loose.map((n) => `${n.id}:${n.state}`), ["aa-01:unwritten", "zz-02:never"]);
});

test("a note a course reuses from another stands as the writing course's row until that course has written it", () => {
  // sd reuses cd-06, which cd has not written yet, and cd-04, which cd is writing.
  const reusing: CoursesView = {
    ...courses,
    subjects: [courses.subjects[0]!, course("sd", 1, [section("Caching", ["x", "y", "z"])], [
      item("x", "sd-01", "done"),
      { ...item("y", "cd-06", "existing"), sharedStatus: "shell" },
      { ...item("z", "cd-04", "existing"), sharedStatus: "writing" },
    ])],
  };
  const sd = buildOutline(reusing, library).courses[1]!;
  assert.deepEqual(sd.sections[0]!.notes.map((n) => `${n.id}:${n.state}`), ["sd-01:never", "cd-06:unwritten", "cd-04:writing"]);
  assert.equal(sd.sections[0]?.written, 1);
  assert.deepEqual(writingCounts(reusing.subjects[1]!), { total: 3, written: 1, writing: 1, failed: 0, notWritten: 1 });
});

test("a section carries its chapter, and a note's chapter is the one to show when the note is chosen", () => {
  const chaptered: CoursesView = {
    pause: null,
    atOnce: 4,
    subjects: [
      course(
        "cd",
        0,
        [section("Searching", ["a"], "Arrays"), section("Hashing", ["b"], "Arrays"), section("Wrap-up", ["c"]), section("Sorting", ["d"], "Arrays")],
        [item("a", "cd-01", "done"), item("b", "cd-02", "done"), item("c", "cd-03", "done"), item("d", "cd-04", "done")],
      ),
    ],
  };
  const outline = buildOutline(chaptered, library);
  assert.deepEqual(outline.courses[0]?.sections.map((s) => s.chapter), ["Arrays", "Arrays", null, "Arrays"]);
  // The chapter's fold is one id for the sections that follow one another in it, and another where the chapter comes back.
  const first = chapterFoldOf(outline, "cd", "Searching");
  assert.ok(first !== null);
  assert.equal(chapterFoldOf(outline, "cd", "Hashing"), first);
  assert.equal(chapterFoldOf(outline, "cd", "Wrap-up"), null, "a section outside a chapter has no chapter to show");
  const again = chapterFoldOf(outline, "cd", "Sorting");
  assert.ok(again !== null && again !== first);
  assert.equal(chapterFoldOf(outline, "cd", "No such section"), null);
  assert.equal(chapterFoldOf(outline, "zz", "Searching"), null);
});

test("each state has its words, and a note with no text yet is told apart", () => {
  assert.deepEqual([STATE_WORDS.failed, STATE_WORDS.writing, STATE_WORDS.waiting, STATE_WORDS.unwritten], ["Could not be written", "Being written", "Waiting to be written", "Not written yet"]);
  assert.deepEqual([STATE_WORDS.never, STATE_WORDS.due, STATE_WORDS.studied], ["Not studied yet", "Due", ""]);
  assert.deepEqual((["failed", "writing", "waiting", "unwritten", "never", "due", "studied"] as const).map(isUnwritten), [true, true, true, true, false, false, false]);
});

test("a note's place is its course and section; a note two courses hold has a place in each, and the course the user is in wins", () => {
  const outline = buildOutline(courses, library);
  assert.deepEqual(placeOf(outline, "cd-05"), { course: "cd", section: "Graphs" });
  assert.deepEqual(placesOf(outline, "cd-03"), [
    { course: "cd", section: "Arrays" },
    { course: "sd", section: "Caching" },
  ]);
  assert.deepEqual(placeOf(outline, "cd-03"), { course: "cd", section: "Arrays" });
  assert.deepEqual(placeOf(outline, "cd-03", "sd"), { course: "sd", section: "Caching" });
  assert.deepEqual(placeOf(outline, "cd-01", "sd"), { course: "cd", section: "Arrays" });
  assert.equal(placeOf(outline, "zz-02"), null);
  assert.equal(rowId.section("cd", "Arrays"), "library/section/cd/Arrays");
});

test("the kept layout always shows one side, and holds the courses' width to what a row needs", () => {
  // Until the user moves the line between the sides, each side has half of the page.
  assert.deepEqual(DEFAULT_LAYOUT, { courses: true, graph: true, left: null });
  assert.equal(sanitizeLayout({ courses: true, graph: true, left: 420 }).left, null, "the width the side once started at reads as never moved");
  assert.deepEqual(sanitizeLayout(null), DEFAULT_LAYOUT);
  assert.deepEqual(sanitizeLayout({ courses: false, graph: true, left: 512.4 }), { courses: false, graph: true, left: 512 });
  assert.deepEqual(sanitizeLayout({ courses: false, graph: false, left: 500 }), { courses: true, graph: true, left: 500 });
  assert.equal(sanitizeLayout({ left: 20 }).left, LEFT_MIN);
  assert.equal(sanitizeLayout({ left: "wide" }).left, DEFAULT_LAYOUT.left);
  assert.equal(sanitizeLayout({ left: Number.NaN }).left, DEFAULT_LAYOUT.left);
});
