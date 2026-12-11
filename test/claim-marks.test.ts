import { test } from "node:test";
import assert from "node:assert/strict";
import { RUN_END, RUN_ID_END, RUN_START, claimMarks, withClaimRuns } from "../src/shared/claim-marks.ts";
import { claimDetail, noteClaimsView, readClaimsFile } from "../src/core/librarian/claim-view.ts";
import type { Claim, ClaimsFile } from "../src/shared/claims.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { claimsPath } from "../src/core/notes/paths.ts";
import { fixture, firstRun } from "./helpers/librarian-fixture.ts";

const quote = (id: string, status: Claim["status"], source = "web-01"): Claim => ({ id, basis: { kind: "quote", source, quote: "q" }, status });
const SOURCES = { "web-01": { short: "Python docs", kind: "web" as const }, "yours-01": { short: "ILA 2.5", kind: "yours" as const } };

test("each claim's mark is worked out from its basis and whether it is disputed", () => {
  const file: ClaimsFile = {
    claims: [
      quote("c1", "cited"),
      quote("c2", "cited", "yours-01"),
      quote("c3", "disputed"),
      { id: "c4", basis: { kind: "computed", detail: "2^3 = 8" }, status: "cited" },
      { id: "c5", basis: { kind: "reasoned", from: ["c1", "c4"] }, status: "cited" },
      { id: "c6", basis: { kind: "reasoned", from: ["c1", "c3"] }, status: "cited" },
      { id: "c7", basis: { kind: "quote", source: "web-01", quote: "q", page: 4 }, status: "cited" },
      { id: "c8", basis: { kind: "quote", source: "web-99", quote: "q" }, status: "cited" },
    ],
  };
  const all = claimMarks(file, SOURCES);
  const marks = Object.fromEntries(all.map((m) => [m.id, [m.text, m.tone]]));
  assert.deepEqual(all.map((m) => m.source), ["web-01", "yours-01", null, null, null, null, "web-01", "web-99"], "a quote claim names its source; the others have none");
  assert.deepEqual(marks["c1"], ["(web: Python docs)", "source"]);
  assert.deepEqual(marks["c2"], ["(ILA 2.5)", "source"]);
  assert.deepEqual(marks["c3"], ["(disputed)", "doubt"]);
  assert.deepEqual(marks["c4"], ["(computed)", "computed"]);
  assert.deepEqual(marks["c5"], ["(beyond the source, from c1, c4)", "reasoned"]);
  assert.deepEqual(marks["c6"], ["(disputed)", "doubt"], "a claim that rests on a disputed claim is as doubtful as it");
  assert.deepEqual(marks["c7"], ["(web: Python docs, p. 4)", "source"]);
  assert.deepEqual(marks["c8"], ["(web-99)", "source"], "a source the app no longer has is named by its id");
});

test("each claim's sentence is fenced and its anchor becomes a link that the reader draws as the mark", () => {
  const body = "The writer's own line. Binary search needs a sorted list.⟦c1⟧ Each step halves the range.⟦c2⟧\n- A list item.⟦c3⟧";
  const mark = (id: string, text: string, tone: "source" | "doubt") => ({ id, text, tone, source: null });
  const marks = [mark("c1", "(web: Python docs)", "source"), mark("c2", "(disputed)", "doubt"), mark("c3", "(computed)", "source")];
  const start = (id: string) => `${RUN_START}${id}${RUN_ID_END}`;
  assert.equal(
    withClaimRuns(body, marks),
    `The writer's own line. ${start("c1")}Binary search needs a sorted list.${RUN_END}[(web: Python docs)](#claim-c1) ${start("c2")}Each step halves the range.${RUN_END}[(disputed)](#claim-c2)\n- ${start("c3")}A list item.${RUN_END}[(computed)](#claim-c3)`,
    "the fence of a list item's sentence starts after the list marker, so the list stays a list",
  );
  assert.equal(withClaimRuns("No claims here.", []), "No claims here.");
  assert.equal(withClaimRuns("Fact.⟦c1⟧", [mark("c1", "(web: a [b] c)", "source")]), `${start("c1")}Fact.${RUN_END}[(web: a \[b\] c)](#claim-c1)`);
  assert.equal(withClaimRuns("Fact.⟦c1⟧ More.", []), "Fact. More.", "an anchor with no mark is dropped and its sentence is not fenced");
});

test("the reader gets a note's marks, and a click shows the quote in its saved source", async () => {
  const f = await fixture();
  try {
    firstRun(f);
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.setDropped("cd", "hash-map", true);
    f.librarian.setDropped("cd", "two-pointers", true);
    f.librarian.approve("cd");
    await f.librarian.idle();

    assert.ok(readClaimsFile(f.study.dir, "cd-01"));
    assert.equal(readClaimsFile(f.study.dir, "cd-99"), null);
    assert.equal(readClaimsFile(f.study.dir, "../x"), null);
    const view = noteClaimsView(f.study.dir, f.sources, f.notes, "cd-01");
    assert.ok(view);
    assert.deepEqual(view.marks.map((m) => m.text), ["(web: Search docs)", "(web: Search docs)", "(web: Search docs)", "(computed)"]);

    assert.deepEqual(view.sources.map((s) => [s.id, s.name]), [["web-01", "Search docs"]], "the note's sources by name, in the note's order");

    const detail = claimDetail(f.study.dir, f.sources, f.notes, "cd-01", "c2");
    assert.ok(detail);
    assert.equal(detail.sentence, "It only works when the list is sorted.");
    assert.equal(detail.mark, "(web: Search docs)");
    assert.equal(detail.disputed, false);
    assert.ok(detail.basis.kind === "quote");
    assert.equal(detail.basis.quote, "It needs the list to be sorted.");
    assert.match(detail.basis.before, /halving the range at each step\. $/);
    assert.match(detail.basis.after, /^\s*Each step halves the range/);
    assert.equal(detail.basis.url, "https://docs.example/search");
    assert.equal(detail.basis.sourceName, "Search docs");
    const computed = claimDetail(f.study.dir, f.sources, f.notes, "cd-01", "c4");
    assert.deepEqual(computed?.basis, { kind: "computed", detail: "2^3 = 8" });
    assert.equal(claimDetail(f.study.dir, f.sources, f.notes, "cd-01", "c77"), null);

    // A quote the saved text does not hold (the app does not check quotes) shows as given, with its source's name.
    const path = claimsPath(f.study.dir, "cd-01");
    const file = JSON.parse(readFileSync(path, "utf8")) as ClaimsFile;
    for (const c of file.claims) if (c.id === "c2" && c.basis.kind === "quote") c.basis.quote = "A line the page never had.";
    writeFileSync(path, JSON.stringify(file), "utf8");
    const lost = claimDetail(f.study.dir, f.sources, f.notes, "cd-01", "c2");
    assert.ok(lost !== null && lost.basis.kind === "quote");
    assert.deepEqual([lost.basis.before, lost.basis.quote, lost.basis.after, lost.basis.sourceName], ["", "A line the page never had.", "", "Search docs"]);
  } finally {
    f.dispose();
  }
});
