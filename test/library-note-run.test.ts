// A note page's way through its course (src/renderer/library/note-run.ts): the order the links follow, where a note stands in its
// section, and which course a note several courses hold follows.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { QueueItemView, QueueStatus, StudiedSectionView, SubjectCourse } from "../src/shared/courses.ts";
import { libraryPlace, readLibraryPlace } from "../src/renderer/library/library-state.ts";
import { lasting } from "../src/renderer/lasting.ts";
import { courseOrder, otherTerms, pickCourse, placeInRun } from "../src/renderer/library/note-run.ts";
import { retryTick, saveTick, settleTicks, tickClock, type FailedTick } from "../src/renderer/library/note-tick.ts";

const item = (key: string, noteId: string, status: QueueStatus): QueueItemView => ({ key, noteId, title: `Note ${key}`, status, problem: null, waitingFor: [], after: [], asked: false, urgent: false });
const section = (title: string, keys: string[], studied: string[] = []): StudiedSectionView => ({
  title,
  chapter: null,
  concepts: keys.length,
  keys,
  studied: false,
  some: false,
  items: keys.map((key) => ({ key, title: `Concept ${key}`, idea: "", depth: "Understand" as const, studied: studied.includes(key) })),
});
const course = (code: string, sections: StudiedSectionView[], queue: QueueItemView[]): SubjectCourse => ({ code, studiedSections: sections, queue }) as unknown as SubjectCourse;

const coding = course(
  "cd",
  [section("Arrays", ["a", "b", "gone"], ["b"]), section("Trees", ["c", "d", "e"])],
  [item("a", "cd-01", "done"), item("b", "cd-02", "existing"), item("gone", "cd-09", "dropped"), item("c", "cd-03", "done"), item("d", "cd-04", "queued"), item("e", "cd-05", "failed")],
);

test("a course's order runs across its sections in teaching order, written or not, without dropped concepts", () => {
  const order = courseOrder(coding);
  assert.deepEqual(
    order.map((n) => [n.id, n.key, n.title, n.section, n.written, n.studied]),
    [
      ["cd-01", "a", "Note a", "Arrays", true, false],
      ["cd-02", "b", "Note b", "Arrays", true, true],
      ["cd-03", "c", "Note c", "Trees", true, false],
      ["cd-04", "d", "Note d", "Trees", false, false],
      ["cd-05", "e", "Note e", "Trees", false, false],
    ],
  );
});

test("a note the Library holds takes its title and whether it is written from the Library, as a course reusing a note still being written needs", () => {
  const order = courseOrder(coding, { titles: new Map([["cd-02", "Array"], ["cd-04", "Heap"]]), unwritten: new Set(["cd-02"]) });
  assert.deepEqual(
    order.filter((n) => n.id === "cd-02" || n.id === "cd-04").map((n) => [n.id, n.title, n.written]),
    [
      ["cd-02", "Array", false],
      ["cd-04", "Heap", true],
    ],
  );
});

test("a note's place gives its neighbours across a section's edge, its place in the section, and no neighbour past the course's ends", () => {
  const order = courseOrder(coding);
  const second = placeInRun(order, "cd-02");
  assert.equal(second?.previous?.id, "cd-01");
  assert.equal(second?.next?.id, "cd-03", "Next crosses into the next section");
  assert.deepEqual([second?.inSection, second?.ofSection], [2, 2]);
  const first = placeInRun(order, "cd-01");
  assert.equal(first?.previous, null);
  const last = placeInRun(order, "cd-05");
  assert.equal(last?.next, null);
  assert.deepEqual([last?.inSection, last?.ofSection], [3, 3], "a section counts its notes not written yet");
  assert.equal(placeInRun(order, "sd-01"), null, "a note the course does not hold has no place");
});

test("a note page follows the course the user came from when it holds the note, else the note's first course", () => {
  const holders = ["cd", "sd"];
  assert.equal(pickCourse(holders, "sd", "cd"), "sd");
  assert.equal(pickCourse(holders, null, "ml", "cd"), "cd", "a course that does not hold the note is passed over");
  assert.equal(pickCourse(holders), "cd");
  assert.equal(pickCourse([], "cd"), null, "a note no course holds follows none");
});

test("a note's terms leave out the ones that only repeat its title", () => {
  assert.deepEqual(otherTerms(["binary search tree"], "Binary search tree"), []);
  assert.deepEqual(otherTerms([], "Heap"), []);
  assert.deepEqual(otherTerms(["binary search tree", "BST"], "Binary search tree"), ["BST"]);
  assert.deepEqual(otherTerms(["hash map"], "Hash maps and sets"), ["hash map"]);
  assert.deepEqual(otherTerms(["Binary Search Tree"], "Binary search tree"), [], "case means nothing in an ordinary name");
  assert.deepEqual(otherTerms(["Mb", "CO"], "MB"), ["Mb", "CO"], "case counts in a short term");
  assert.deepEqual(otherTerms(["LRU cache"], "LRU Cache"), ["LRU cache"], "case counts where capitals run together");
});

/** A stand-in for the app's save of a tick: each call waits until the test answers it. */
function fakeSaves(): { calls: { course: string; key: string; studied: boolean; answer: (ok: boolean) => void }[] } {
  const calls: { course: string; key: string; studied: boolean; answer: (ok: boolean) => void }[] = [];
  (globalThis as { window?: unknown }).window = {
    otto: {
      setConceptStudiedBefore: (course: string, key: string, studied: boolean) =>
        new Promise((resolve) => calls.push({ course, key, studied, answer: (ok) => resolve(ok ? { ok: true } : { ok: false, reason: "The disk is full." }) })),
    },
  };
  return { calls };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const asked = (): Record<string, { studied: boolean; waiting: number }> => lasting("note-tick/asked", {});
const failures = (): Record<string, FailedTick> => lasting("note-tick/failed", {});

test("ticks are saved one after another; a failure a later press on the same tick follows is dropped, and Try again saves the failed value", async () => {
  const saves = fakeSaves();
  saveTick("cd", "array", true, "Array in Coding");
  saveTick("cd", "array", false, "Array in Coding");
  await settle();
  assert.equal(saves.calls.length, 1, "the second save waits for the first");
  saves.calls[0]?.answer(false);
  await settle();
  assert.deepEqual(failures(), {}, "the untick asked after it stands over the failed tick");
  saves.calls[1]?.answer(true);
  await settle();
  assert.deepEqual(failures(), {});
  assert.equal(asked()["cd/array"]?.studied, false);

  // The last press failing is kept for its tick, and Try again saves that value.
  saveTick("cd", "heap", true, "Heap in Coding");
  await settle();
  saves.calls[2]?.answer(false);
  await settle();
  const failed = failures()["cd/heap"];
  assert.deepEqual([failed?.studied, failed?.problem], [true, "The disk is full."]);
  assert.equal(asked()["cd/heap"], undefined, "the box goes back to what is saved");
  if (failed !== undefined) retryTick(failed);
  await settle();
  assert.deepEqual([saves.calls[3]?.key, saves.calls[3]?.studied], ["heap", true]);
  saves.calls[3]?.answer(true);
  await settle();
  assert.deepEqual(failures(), {});
});

test("a refresh of the courses asked for after a tick was saved settles it, even for a note no page shows", async () => {
  const saves = fakeSaves();
  saveTick("cd", "trie", true, "Trie in Coding");
  await settle();
  const before = tickClock();
  saves.calls[0]?.answer(true);
  await settle();
  settleTicks(before);
  assert.equal(asked()["cd/trie"]?.studied, true, "a refresh asked for before the save finished does not hold it");
  settleTicks(tickClock());
  assert.equal(asked()["cd/trie"], undefined, "a refresh asked for after it holds it, so the course's view says what the tick is");
});

test("a note page's place in the Back list keeps the course it follows, so Back and Forward return to the same run", () => {
  const at = libraryPlace({ kind: "note", id: "cd-02", course: "sd" }, { kind: "course", code: "cd" });
  assert.deepEqual(readLibraryPlace(at).page, { kind: "note", id: "cd-02", course: "sd" });
  assert.notEqual(at, libraryPlace({ kind: "note", id: "cd-02", course: "cd" }, { kind: "course", code: "cd" }), "the same note in another course is another place");
  assert.deepEqual(readLibraryPlace(libraryPlace({ kind: "note", id: "cd-02" }, { kind: "list" })).page, { kind: "note", id: "cd-02" });
});
