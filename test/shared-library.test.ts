import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, type ComponentType } from "react";
import { migrate, openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { completeFirstRun } from "../src/core/learner.ts";
import { mergedHits, searchShells } from "../src/core/librarian/shells.ts";
import { insertConcept, setConceptState, updatePlan } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { indexNote, rebuildIndex, searchNotes } from "../src/core/notes/search.ts";
import { writingCounts, type PlanConcept } from "../src/shared/courses.ts";
import type { LibraryGraph, Note } from "../src/shared/notes.ts";
import { buildOutline, placeOf } from "../src/renderer/library/outline.ts";
import { startRenderer } from "./helpers/render.ts";

const now = new Date("2026-01-01T12:00:00Z");
const note: Note = {
  id: "or-01", title: "Root spread", subject: "Orchards", terms: ["lateral roots"], body: "Roots take up water.",
  author: { by: "the user", at: now.toISOString() }, revised: [], sources: [], prerequisites: [], followsFrom: [], kindOf: null,
};
const graph: LibraryGraph = { graph: { notes: [], prerequisites: [], arguments: [], kindOf: [] }, recall: {}, placements: {}, unreadable: [] };

function garden(db = openDbFile(":memory:")) {
  completeFirstRun(db, {
    background: { known: "", style: "", toward: "" }, goals: [{ name: "Grow fruit", dueDate: "" }],
    subjects: [{ code: "or", name: "Orchards", mode: "taught" }, { code: "pl", name: "Planting", mode: "taught" }],
  });
  for (const subject of ["or", "pl"]) updatePlan(db, subject, { status: "approved" });
  function add(subject: string, n: number, title: string, terms: string[]) {
    const noteId = `or-0${n}`;
    const entry: PlanConcept = {
      key: `tree-${n}`, title, terms, idea: "How trees grow.", kind: "idea", depth: "Understand", depthReason: "For planting.",
      prerequisites: [], kindOf: null, existingNote: subject === "or" ? null : noteId, passages: [],
    };
    insertConcept(db, {
      subject, key: entry.key, noteId, section: subject === "or" ? "Trees" : "Space", position: n,
      title, depth: entry.depth, depthReason: entry.depthReason, entry, status: subject === "or" ? "shell" : "existing",
    }, now);
  }
  add("or", 1, note.title, note.terms);
  add("pl", 1, "Root radius", ["drip line", "root radius"]);
  return { db, add };
}

test("migration 65 indexes existing course names and keeps the note's searchable text", () => {
  // Today's code fills the old database, so the database has the newer columns that code saves until it is updated.
  const old = openDbFile(":memory:", MIGRATIONS.filter((m) => m.version < 65));
  old.exec("ALTER TABLE subjects ADD COLUMN purpose TEXT NOT NULL DEFAULT ''; ALTER TABLE learner ADD COLUMN style TEXT NOT NULL DEFAULT ''; ALTER TABLE learner ADD COLUMN toward TEXT NOT NULL DEFAULT ''");
  const { db } = garden(old);
  try {
    db.exec(`
      ALTER TABLE subjects DROP COLUMN purpose;
      ALTER TABLE learner DROP COLUMN style;
      ALTER TABLE learner DROP COLUMN toward;
      UPDATE plan_concepts SET status = 'done' WHERE subject_code = 'or';
      INSERT INTO note_search (id, subject, title, terms, body) VALUES ('or-01', 'Orchards', 'Root spread', 'roots', 'Roots take up water.');
    `);
    migrate(db, MIGRATIONS);
    assert.deepEqual(searchNotes(db, "drip").map((h) => [h.id, h.matchedName]), [[note.id, "drip line"]]);
    assert.equal(searchNotes(db, "water")[0]?.id, note.id);
    assert.equal(searchNotes(db, "radius water")[0]?.matchedName, "Root radius");
  } finally {
    db.close();
  }
});

test("a shared shell and its written note have one search hit by either course's title or term, in the picked course", () => {
  const { db, add } = garden();
  try {
    const written = new Set<string>();
    const search = (q: string) => mergedHits(q, searchNotes(db, q), searchShells(db, q, written));
    for (const shell of [true, false]) {
      if (!shell) {
        setConceptState(db, "or", "tree-1", { status: "done" }, now);
        indexNote(db, note);
        written.add(note.id);
      }
      const outline = buildOutline(coursesView(db), graph);
      for (const [query, expected] of [["root rad", "Root radius"], ["drip l", "drip line"], ["root", undefined]] as const) {
        const hits = search(query);
        assert.deepEqual(hits.map((h) => [h.id, h.title, h.matchedName, !!h.notWritten]), [[note.id, note.title, expected, shell]]);
        assert.deepEqual(placeOf(outline, hits[0]!.id, "pl"), { course: "pl", section: "Space" });
        assert.deepEqual(placeOf(outline, hits[0]!.id), { course: "or", section: "Trees" });
      }
    }
    assert.equal(search("water radius")[0]?.matchedName, "Root radius");
    assert.equal(search("root drip")[0]?.matchedName, "drip line");
    rebuildIndex(db, [note]);
    assert.equal(search("drip")[0]?.matchedName, "drip line");
    setConceptState(db, "pl", "tree-1", { status: "dropped" }, now);
    assert.deepEqual(search("radius"), []);
    assert.deepEqual(search("drip"), []);
    indexNote(db, { ...note, id: "or-02", title: "Canopy" });
    add("pl", 2, "Tree crown", ["branches"]);
    assert.equal(search("crown")[0]?.id, "or-02", "a new placement of a note already indexed");
  } finally {
    db.close();
  }
});

test("writing progress and the Library follow the writer in every course until the last shared note is ready", async () => {
  const { db, add } = garden();
  const renderer = await startRenderer();
  try {
    const { Progress } = await renderer.load<{ Progress: ComponentType<Record<string, unknown>> }>("src/renderer/courses/Progress.tsx");
    const view = () => coursesView(db).subjects[1]!;
    const progress = () => renderer.html(createElement(Progress, { course: view(), pause: null, atOnce: 2 }));
    assert.equal(view().stage, "ahead");
    for (let n = 2; n <= 5; n++) for (const subject of ["or", "pl"]) add(subject, n, `Tree ${n}`, []);
    const statuses = ["done", "writing", "failed", "shell", "queued"] as const;
    statuses.forEach((status, i) => setConceptState(db, "or", `tree-${i + 1}`, { status }, now));
    const courses = coursesView(db);
    const counts = { total: 5, written: 1, writing: 1, notWritten: 2, failed: 1 };
    assert.deepEqual(courses.subjects.map(writingCounts), [counts, counts]);
    assert.deepEqual(buildOutline(courses, graph).courses.map((c) => c.sections[0]?.written), [1, 1]);
    assert.deepEqual([view().stage, view().writtenUnstarted, view().ahead], ["writing", 1, 3]);
    assert.match(progress(), /Notes written \(1 of 5\).*Being written \(1\).*Not written yet \(2\).*Failed \(1\)/);
    assert.match(progress(), /aria-valuenow="20"/);
    for (const n of [2, 3, 5]) setConceptState(db, "or", `tree-${n}`, { status: "done" }, now);
    assert.equal(view().stage, "ahead");
    assert.match(progress(), /Notes written \(4 of 5\)/);
    setConceptState(db, "or", "tree-4", { status: "done" }, now);
    assert.equal(view().stage, "done");
    assert.match(progress(), /Notes written \(5 of 5\)/);
  } finally {
    db.close();
    await renderer.close();
  }
});
