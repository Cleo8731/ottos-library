import { test } from "node:test";
import assert from "node:assert/strict";
import { claimSpans, isReady, teacherText, usableClaimIds, type Claim } from "../src/shared/claims.ts";

const quote = (id: string, status: Claim["status"]): Claim => ({
  id,
  status,
  basis: { kind: "quote", source: "web-01", quote: "a sorted range" },
});

test("a claim runs back to the end of the previous sentence", () => {
  const body = "Binary search needs a sorted range.⟦c1⟧ Each step halves the range.⟦c2⟧\n- It runs in log n steps.⟦c3⟧";
  const spans = claimSpans(body);
  assert.deepEqual(
    spans.map((s) => [s.id, body.slice(s.start, s.anchorStart)]),
    [
      ["c1", "Binary search needs a sorted range."],
      ["c2", "Each step halves the range."],
      ["c3", "- It runs in log n steps."],
    ],
  );
});

test("the Teacher's text leaves out unusable claims and every anchor", () => {
  const body = "# Binary search\n\nIt needs a sorted range.⟦c1⟧ It is always fastest.⟦c2⟧\n\n- Each step halves it.⟦c3⟧\n";
  const claims = [quote("c1", "cited"), quote("c2", "disputed"), quote("c3", "disputed")];
  assert.equal(teacherText(body, claims), "# Binary search\n\nIt needs a sorted range.\n\n\n");
});

test("the writer's own sentences, which have no anchor, stay in the Teacher's text", () => {
  const body = "Think of a phone book.⟦c1⟧ You open it near the middle. That is the whole trick.⟦c2⟧ It is why the book is sorted.";
  const claims = [quote("c1", "cited"), quote("c2", "disputed")];
  assert.equal(teacherText(body, claims), "Think of a phone book. You open it near the middle. It is why the book is sorted.");
  assert.equal(teacherText(body, [quote("c1", "cited"), quote("c2", "cited")], true), "Think of a phone book.⟦c1⟧ You open it near the middle. That is the whole trick.⟦c2⟧ It is why the book is sorted.");
});

test("a reasoned claim is usable only when everything it rests on is", () => {
  const claims: Claim[] = [
    quote("c1", "cited"),
    quote("c2", "disputed"),
    { id: "c3", status: "cited", basis: { kind: "reasoned", from: ["c1"] } },
    { id: "c4", status: "cited", basis: { kind: "reasoned", from: ["c1", "c2"] } },
    { id: "c5", status: "cited", basis: { kind: "computed", detail: "2^10 = 1024" } },
    { id: "c6", status: "cited", basis: { kind: "reasoned", from: ["c7"] } },
    { id: "c7", status: "cited", basis: { kind: "reasoned", from: ["c6"] } },
  ];
  assert.deepEqual([...usableClaimIds(claims)].sort(), ["c1", "c3", "c5"]);
});

test("a note is ready once it has a claims file", () => {
  assert.equal(isReady(null), false);
  assert.equal(isReady({ claims: [quote("c1", "cited"), quote("c2", "disputed")] }), true);
});
