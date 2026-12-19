// The pad's drawing tools (stage 5 of the answer-input plan): how shapes are read back, where a joined arrow's ends sit, what moving,
// reshaping and taking away a shape does to the lines joined to it, what a press takes hold of, how words wrap in a box, and the words that
// go to the judge beside the pictures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeDrawing, readInk, type InkBox, type InkDoc, type InkLabel, type InkLine, type InkMark } from "../src/shared/ink.ts";
import { dragged, endsOf, idsOf, joinAt, markAt, moveMarks, settled, wrapWords, type Measure } from "../src/shared/ink-shapes.ts";

/** Every letter half as wide as the text is tall, so widths are easy to work out by hand. */
const measure: Measure = (text, size) => text.length * size * 0.5;

const box = (id: string, x: number, y: number, text = "", width = 200, height = 100): InkBox => ({ kind: "box", id, x, y, width, height, text, w: 3.4 });
const arrow = (id: string, a: InkLine["a"], b: InkLine["b"]): InkLine => ({ kind: "line", id, a, b, head: "end", w: 3.4 });
const near = (got: readonly number[], want: readonly number[], what: string): void => {
  got.forEach((v, i) => assert.ok(Math.abs(v - (want[i] as number)) < 0.01, `${what}: ${got.join(", ")} is not ${want.join(", ")}`));
};

test("readInk keeps each kind of shape whole and refuses one that is not, so a bad saved value never breaks the item screen", () => {
  const page: InkMark[] = [
    { points: [1, 2, 0.5] },
    box("b1", 10, 20, "Client"),
    { kind: "oval", id: "o1", x: 0, y: 0, width: 50, height: 30, text: "", w: 2 },
    { kind: "label", id: "l1", x: 5, y: 6, text: "two\nlines" },
    { kind: "axes", id: "x1", x: 100, y: 100, width: 300, height: 200, w: 6 },
    { ...arrow("a1", { x: 0, y: 0, to: "b1" }, { x: 9, y: 9 }), bend: { x: 4, y: 1 } },
  ];
  const doc: InkDoc = { version: 2, pages: [page] };
  assert.deepEqual(readInk(JSON.parse(JSON.stringify(doc))), doc);
  const one = (mark: unknown) => readInk({ version: 2, pages: [[mark]] });
  assert.deepEqual(one({ ...box("b", 0, 0), extra: 1 }), { version: 2, pages: [[box("b", 0, 0)]] }, "a field it does not know is dropped");
  assert.deepEqual(one(arrow("a", { x: 1, y: 2, to: "" }, { x: 3, y: 4 })), { version: 2, pages: [[arrow("a", { x: 1, y: 2 }, { x: 3, y: 4 })]] }, "an empty join is no join");
  assert.equal(one({ ...box("b", 0, 0), width: 0 }), null, "a box with no width");
  assert.equal(one({ ...box("b", 0, 0), id: "" }), null, "a shape with no id");
  assert.equal(one({ ...arrow("a", { x: 0, y: 0 }, { x: 1, y: 1 }), head: "both" }), null, "an arrowhead it does not know");
  assert.equal(one(arrow("a", { x: 0, y: 0 }, { x: 1 } as InkLine["b"])), null, "an end with no y");
  assert.equal(one({ kind: "label", id: "l", x: 0, y: 0, text: 5 }), null, "words that are not text");
  assert.equal(one({ kind: "star", id: "s", x: 0, y: 0 }), null, "a kind of shape it does not know");
});

test("an arrow joined to two boxes runs between their facing edges, a little outside each, and a free end stays where it was put", () => {
  const left = box("L", 0, 0);
  const right = box("R", 400, 0);
  const line = arrow("a", { x: 0, y: 0, to: "L" }, { x: 0, y: 0, to: "R" });
  const page = [left, right, line];
  const [a, b] = endsOf(line, idsOf(page), measure);
  near(a, [205, 50], "the start, on the left box's right edge");
  near(b, [395, 50], "the end, on the right box's left edge");
  const free = arrow("f", { x: 0, y: 0, to: "L" }, { x: 100, y: 400 });
  const [fa, fb] = endsOf(free, idsOf([left, free]), measure);
  near(fb, [100, 400], "the free end");
  assert.ok(Math.abs(fa[1] - 105) < 0.01, "the joined end leaves the box's bottom edge, toward the free end below it");
  const oval: InkMark = { kind: "oval", id: "O", x: 400, y: 0, width: 200, height: 100, text: "", w: 2 };
  const [, ob] = endsOf(arrow("o", { x: 0, y: 0, to: "L" }, { x: 0, y: 0, to: "O" }), idsOf([left, oval]), measure);
  near(ob, [395, 50], "an oval's edge, straight across from the box");
});

test("moving a box takes its joined arrows with it; moving an arrow alone pulls it off its boxes; moving both keeps the joins", () => {
  const page: InkMark[] = [box("L", 0, 0), box("R", 400, 0), arrow("a", { x: 0, y: 0, to: "L" }, { x: 0, y: 0, to: "R" })];
  const boxMoved = moveMarks(page, new Set([1]), 0, 300, measure);
  const [, b] = endsOf(boxMoved[2] as InkLine, idsOf(boxMoved), measure);
  assert.ok(b[1] > 250 && b[0] > 400, `the arrow's end follows the box down: ${b.join(", ")}`);
  assert.deepEqual(boxMoved[2], page[2], "the arrow itself is unchanged: its end is worked out from the box");

  const lineMoved = moveMarks(page, new Set([2]), 0, 50, measure)[2] as InkLine;
  assert.equal(lineMoved.a.to, undefined, "both ends let go");
  assert.equal(lineMoved.b.to, undefined);
  near([lineMoved.a.x, lineMoved.a.y, lineMoved.b.x, lineMoved.b.y], [205, 100, 395, 100], "where they were drawn, moved down");

  const allMoved = moveMarks(page, new Set([0, 1, 2]), 10, 10, measure)[2] as InkLine;
  assert.equal(allMoved.a.to, "L");
  assert.equal(allMoved.b.to, "R");
});

test("taking a box away leaves its arrows where they were last drawn, joined to nothing", () => {
  const page: InkMark[] = [box("L", 0, 0), box("R", 400, 0), arrow("a", { x: 0, y: 0, to: "L" }, { x: 0, y: 0, to: "R" })];
  const kept = settled(page, measure)[2] as InkLine;
  assert.deepEqual(kept.a, { x: 205, y: 50, to: "L" }, "a saved end says where it is drawn");
  // The pad settles the page after every change, so the box is taken from a settled page.
  const after = settled(settled(page, measure).filter((_, i) => i !== 1), measure)[1] as InkLine;
  assert.deepEqual(after.b, { x: 395, y: 50 });
  assert.equal(after.a.to, "L", "the other end stays joined");
});

test("a press takes the newest mark it touches, then the smallest box it is inside, so a box around others never hides them", () => {
  const big = box("big", 0, 0, "", 600, 600);
  const small = box("small", 100, 100, "Cache", 120, 60);
  const stroke: InkMark = { points: [300, 300, 0.5, 340, 300, 0.5] };
  const page: InkMark[] = [small, stroke, big];
  assert.equal(markAt(page, 320, 301, 4, measure), 1, "the stroke, though the big box is newer");
  assert.equal(markAt(page, 150, 130, 4, measure), 0, "inside the small box, which is inside the big one");
  assert.equal(markAt(page, 400, 450, 4, measure), 2, "inside the big box only");
  assert.equal(markAt(page, 600, 300, 4, measure), 2, "on the big box's edge");
  assert.equal(markAt(page, 800, 800, 4, measure), -1);
  const words: InkLabel = { kind: "label", id: "w", x: 700, y: 700, text: "reads" };
  assert.equal(markAt([...page, words], 720, 710, 4, measure), 3, "anywhere on typed words");
});

test("a line's end joins the smallest shape it is dropped in, but never the shape its other end is joined to", () => {
  const big = box("big", 0, 0, "", 600, 600);
  const small = box("small", 100, 100, "", 120, 60);
  const page = [small, big];
  assert.equal(joinAt(page, 150, 130, 4, measure)?.to, "small");
  assert.equal(joinAt(page, 150, 130, 4, measure, { to: "small" })?.to, "big");
  assert.equal(joinAt(page, 900, 900, 4, measure), null);
});

test("dragging a handle: a box's corner never turns it inside out, a line's end comes free, and its middle bends it or makes it straight", () => {
  const b = box("b", 100, 100);
  assert.deepEqual(dragged(b, "se", 400, 300), { ...b, width: 300, height: 200 });
  assert.deepEqual(dragged(b, "se", 0, 0), { ...b, width: 12, height: 12 }, "dragged past the far corner, it stops at its smallest");
  assert.deepEqual(dragged(b, "nw", 50, 60), { ...b, x: 50, y: 60, width: 250, height: 140 });
  const line = arrow("a", { x: 0, y: 0, to: "b" }, { x: 10, y: 10 });
  assert.deepEqual((dragged(line, "a", 5, 6) as InkLine).a, { x: 5, y: 6 });
  const bent = dragged(line, "bend", 3, 9) as InkLine;
  assert.deepEqual(bent.bend, { x: 3, y: 9 });
  assert.equal("bend" in dragged(bent, "bend", 5, 5, true), false);
});

test("words in a box wrap between words, and a word too long for the box is broken where it reaches the edge", () => {
  // 10 units a letter at size 20: six letters to a width of 60.
  assert.deepEqual(wrapWords("load balancer", 60, 20, measure), ["load", "balanc", "er"]);
  assert.deepEqual(wrapWords("a b c", 60, 20, measure), ["a b c"]);
  assert.deepEqual(wrapWords("one\ntwo", 200, 20, measure), ["one", "two"]);
});

test("the drawing in words: each box's, oval's and label's words, what each arrow joins, pen strokes counted, pages numbered as the pictures are", () => {
  const diagram: InkMark[] = [
    box("c", 0, 0, "Client"),
    box("s", 400, 0, "Service"),
    { kind: "oval", id: "k", x: 400, y: 300, width: 200, height: 100, text: "Cache", w: 2 },
    arrow("a1", { x: 0, y: 0, to: "c" }, { x: 0, y: 0, to: "s" }),
    { ...arrow("a2", { x: 0, y: 0, to: "s" }, { x: 0, y: 0, to: "k" }), bend: { x: 520, y: 200 } },
    { kind: "line", id: "l", a: { x: 0, y: 500 }, b: { x: 300, y: 500 }, head: "none", w: 2 },
    { kind: "label", id: "t", x: 10, y: 600, text: " reads first \n then writes" },
    { kind: "axes", id: "x", x: 0, y: 700, width: 300, height: 200, w: 2 },
    box("e", 0, 1000),
    { points: [1, 1, 0.5] },
  ];
  const doc: InkDoc = { version: 2, pages: [[{ points: [1, 1, 0.5] }], [], diagram] };
  assert.equal(
    describeDrawing(doc),
    'Page 2: the box "Client"; the box "Service"; the oval "Cache"; an arrow from the box "Client" to the box "Service"; an arrow, bent, from the box "Service" to the oval "Cache"; a line joined to nothing; the words "reads first / then writes"; a pair of axes; a box with no words; and 1 stroke written with the pen.',
  );
  assert.equal(describeDrawing({ version: 2, pages: [[{ points: [1, 1, 0.5] }]] }), null, "pen strokes alone need no list");
});

test("lines that join the same two shapes are drawn side by side, as a double bond or arrows both ways, and a lone one runs between their middles", () => {
  // Two boxes side by side: their middles are at (100, 50) and (500, 50).
  const a = box("A", 0, 0);
  const b = box("B", 400, 0);
  const line = (id: string, from: string, to: string): InkLine => ({ kind: "line", id, a: { x: 0, y: 0, to: from }, b: { x: 0, y: 0, to: to }, head: "none", w: 3.4 });
  const lone = settled([a, b, line("l1", "A", "B")], measure)[2] as InkLine;
  assert.equal(lone.side, undefined);
  near([lone.a.x, lone.a.y, lone.b.x, lone.b.y], [205, 50, 395, 50], "a lone line");
  // A second line, drawn from B to A: the two are spread 14 units apart, each on the edge of its boxes.
  const two = settled([a, b, line("l1", "A", "B"), line("l2", "B", "A")], measure);
  const [first, second] = [two[2] as InkLine, two[3] as InkLine];
  near([first.a.y, first.b.y, second.a.y, second.b.y], [57, 57, 43, 43], "two lines");
  near([first.a.x, second.b.x], [205, 205], "both on A's edge");
  // A side is to the left of a line's own way, so the line drawn from B to A has the same side and lies on the other side.
  assert.equal(first.side, -7);
  assert.equal(second.side, -7);
  // A third is spread with them; erasing one of two puts the other back between the middles.
  const three = settled([a, b, line("l1", "A", "B"), line("l2", "A", "B"), line("l3", "A", "B")], measure);
  assert.deepEqual(three.slice(2).map((m) => (m as InkLine).side), [-14, 0, 14]);
  const back = settled([a, b, { ...first }], measure)[2] as InkLine;
  assert.equal(back.side, undefined);
  near([back.a.y, back.b.y], [50, 50], "one left");
  // The side is kept when the page is saved and read again.
  assert.deepEqual(readInk(JSON.parse(JSON.stringify({ version: 2, pages: [two] }))), { version: 2, pages: [two] });
});
