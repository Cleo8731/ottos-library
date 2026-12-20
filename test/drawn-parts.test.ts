// Parts on the drawing pad (stage E of "Answers that fit the problem", docs/later.md): a set's parts put on a page, lines joined to their
// named points that stay joined when a part moves or turns, junctions apart from lines that only cross, parts that sit on a board's places,
// what the judge is told of all of it, and the sets the app keeps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeDrawing, GROUND_ID, joinsOf, readInk, squaredPaper, type InkDoc, type InkDot, type InkLine, type InkMark, type InkPart } from "../src/shared/ink.ts";
import { endsOf, flippedPart, followed, idsOf, isGround, joinAt, joinedAtDot, markAt, moveMarks, partArea, placedPart, pointOf, settled, snapped, turnedPart, type Measure } from "../src/shared/ink-shapes.ts";
import { inkedSvg, partSetProblems, readPartSet, type PartDef, type PartSet } from "../src/shared/part-sets.ts";
import { migrate, openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { keepGrowth, keepPartSet, keptPartSet, partSetList, partSetNamed, partSetSource } from "../src/core/parts/store.ts";

const measure: Measure = (text, size) => text.length * size * 0.5;
const SVG = "<svg version='1.1' xmlns='http://www.w3.org/2000/svg' width='30pt' height='10pt' viewBox='0 0 30 10'><path d='M0 5H30' stroke='#000'/></svg>";

const RESISTOR: PartDef = { id: "resistor", name: "Resistor", svg: SVG, width: 120, height: 40, points: [{ id: "a", x: 0, y: 20 }, { id: "b", x: 120, y: 20 }], places: [] };
const CELL: PartDef = { id: "cell", name: "Cell", svg: SVG, width: 60, height: 60, points: [{ id: "+", x: 30, y: 0 }, { id: "-", x: 30, y: 60 }], places: [] };
const BOARD: PartDef = {
  id: "board",
  name: "Board",
  svg: SVG,
  width: 400,
  height: 400,
  points: [],
  places: [{ id: "a2", x: 100, y: 100 }, { id: "b2", x: 300, y: 100 }, { id: "a1", x: 100, y: 300 }, { id: "b1", x: 300, y: 300 }],
};
const KING: PartDef = { id: "king", name: "White king", svg: SVG, width: 80, height: 80, points: [], places: [] };

const line = (id: string, a: InkLine["a"], b: InkLine["b"]): InkLine => ({ kind: "line", id, a, b, head: "none", w: 3.4 });
let ids = 0;
const nextId = (): string => `n${++ids}`;

test("a part's points turn and mirror with it about its middle", () => {
  const r = placedPart(RESISTOR, "circuit", 500, 500, "r1");
  assert.deepEqual(pointOf(r, "a"), [440, 500]);
  assert.deepEqual(pointOf(r, "b"), [560, 500]);
  const turned = turnedPart(r);
  assert.equal(turned.turn, 90);
  assert.deepEqual(pointOf(turned, "a"), [500, 440], "a quarter clockwise takes the left end to the top");
  assert.deepEqual(partArea(turned), { x: 480, y: 440, w: 40, h: 120 });
  assert.deepEqual(pointOf(flippedPart(r), "a"), [560, 500], "mirrored, the left end is on the right");
  assert.equal(flippedPart(flippedPart(r)).flip, undefined);
  assert.equal(turnedPart(turnedPart(turnedPart(turned))).turn, 0);
  // A part put near the page's edge is kept on the page.
  const edge = placedPart(RESISTOR, "circuit", 5, 5, "r2");
  assert.deepEqual([edge.x, edge.y], [60, 20]);
});

test("a line's end joins a part's nearest point, stays on it when the part turns, and never joins the point its other end is on", () => {
  const r = placedPart(RESISTOR, "circuit", 500, 500, "r1");
  const page: InkMark[] = [r];
  assert.deepEqual(joinAt(page, 445, 503, 4, measure), { to: "r1", point: "a" }, "near a point");
  assert.deepEqual(joinAt(page, 540, 510, 4, measure), { to: "r1", point: "b" }, "anywhere on the part: its nearest point");
  assert.deepEqual(joinAt(page, 445, 503, 4, measure, { to: "r1", point: "a" }), { to: "r1", point: "b" }, "a wire across the part joins its other point");
  assert.equal(joinAt(page, 800, 800, 4, measure), null);
  const wire = line("w1", { x: 445, y: 500, to: "r1", point: "a" }, { x: 300, y: 300 });
  const turned = [turnedPart(r), wire];
  assert.deepEqual(endsOf(wire, idsOf(turned), measure)[0], [500, 440]);
  // Saved, the end keeps its join and is written where it is drawn.
  const saved = settled(turned, measure)[1] as InkLine;
  assert.deepEqual(saved.a, { x: 500, y: 440, to: "r1", point: "a" });
  // A point that is gone (the part taken away) lets the end go where it was.
  const gone = settled([wire], measure)[0] as InkLine;
  assert.deepEqual(gone.a, { x: 445, y: 500 });
});

test("a board is not joined to as a whole, so an arrow across it stays put; a piece with no points is joined at its edge", () => {
  const board = placedPart(BOARD, "chess", 300, 300, "board");
  const king = placedPart(KING, "chess", 200, 200, "k");
  const page: InkMark[] = [board, king];
  assert.equal(joinAt(page, 400, 400, 4, measure), null, "an empty square of the board");
  assert.deepEqual(joinAt(page, 210, 205, 4, measure), { to: "k" });
  assert.equal(markAt(page, 210, 205, 4, measure), 1, "the piece is taken hold of before the board under it");
});

test("a part dropped over a board sits on its nearest place, moves and turns with the board, and leaves it when moved off", () => {
  const board = placedPart(BOARD, "chess", 300, 300, "board");
  const king = placedPart(KING, "chess", 420, 380, "k");
  let page: InkMark[] = snapped([board, king], new Set([1]));
  assert.deepEqual([(page[1] as InkPart).x, (page[1] as InkPart).y, (page[1] as InkPart).on], [400, 400, { part: "board", place: "b1" }]);
  page = moveMarks(page, new Set([0]), 50, 0, measure);
  assert.deepEqual([(page[1] as InkPart).x, (page[1] as InkPart).on?.place], [450, "b1"], "the piece moves with its board");
  page = followed(page.map((m, i) => (i === 0 ? turnedPart(m as InkPart) : m)));
  // The board's b1 (300, 300 in its own units) after a quarter turn about its middle (350, 300): 100 to the right and down becomes 100 down and to the left.
  assert.deepEqual([(page[1] as InkPart).x, (page[1] as InkPart).y], [250, 400]);
  page = moveMarks(page, new Set([1]), 600, 600, measure);
  assert.equal((page[1] as InkPart).on, undefined, "moved off its board, the piece lets go of it");
  assert.equal((snapped(page, new Set([1]))[1] as InkPart).on, undefined, "and it is over no board");
});

test("a board added after its pieces is still under them: a press takes the piece, and a piece put on a taken place replaces the one like it", () => {
  const king = { ...placedPart(KING, "chess", 400, 400, "k"), on: { part: "board", place: "b1" } };
  const board = placedPart(BOARD, "chess", 300, 300, "board");
  const page: InkMark[] = [king, board];
  assert.equal(markAt(page, 405, 402, 4, measure), 0, "the piece, though the board is newer");
  assert.equal(markAt(page, 120, 120, 4, measure), 1, "an empty square: the board");
  // A second piece dropped on the king's square takes it, and the king leaves the page, as on a board editor; never two pieces on one square.
  const queen = placedPart({ ...KING, id: "queen", name: "White queen" }, "chess", 395, 395, "q");
  const taken = snapped([...page, queen], new Set([2]));
  assert.deepEqual(taken.map((m) => (m as InkPart).id), ["board", "q"]);
  assert.equal((taken[1] as InkPart).on?.place, "b1");
  // Two pieces moved together onto one square: the later stays.
  const two = snapped([board, { ...queen, id: "q1" }, { ...queen, id: "q2" }], new Set([1, 2]));
  assert.deepEqual(two.map((m) => (m as InkPart).id), ["board", "q2"]);
  // A part of another size shares the place, as a sharp drawn to sit beside its note on the note's own place.
  const sharp = placedPart({ ...KING, id: "sharp", name: "Sharp", width: 100, height: 60 }, "chess", 395, 395, "s");
  const beside = snapped([...page, sharp], new Set([2]));
  assert.equal(beside.length, 3);
  assert.equal((beside[2] as InkPart).on?.place, "b1");
});

test("the board a page starts with is never taken hold of: a press on an empty square of it chooses nothing", () => {
  const ground = placedPart(BOARD, "chess", 300, 300, GROUND_ID);
  const king = { ...placedPart(KING, "chess", 400, 400, "k"), on: { part: GROUND_ID, place: "b1" } };
  const page: InkMark[] = [ground, king];
  assert.equal(markAt(page, 120, 120, 4, measure), -1);
  assert.equal(markAt(page, 405, 402, 4, measure), 1, "a piece on it still is");
  assert.equal(isGround(ground), true);
  assert.equal(isGround(king), false);
});

test("a page has squared paper only when it is over no figure and holds no board", () => {
  const board = placedPart(BOARD, "chess", 300, 300, "board");
  const r = placedPart(RESISTOR, "circuit", 500, 500, "r1");
  assert.equal(squaredPaper(null, []), true, "a blank page");
  assert.equal(squaredPaper(null, [r]), true, "a circuit on squared paper");
  assert.equal(squaredPaper("f1", []), false, "over a figure, even before its picture loads");
  assert.equal(squaredPaper(null, [r, board]), false, "a board is the page's guide");
});

test("a junction put on lines splits each line it is on and joins free ends near it; lines that only cross stay apart", () => {
  const across = line("h", { x: 100, y: 500 }, { x: 900, y: 500 });
  const down = line("v", { x: 500, y: 100 }, { x: 500, y: 900 });
  const loose = line("l", { x: 300, y: 200 }, { x: 498, y: 300 });
  const dot: InkDot = { kind: "dot", id: "j", x: 503, y: 498 };
  assert.deepEqual(joinsOf([across, down]).groups, [], "crossing lines are not joined");
  const page = joinedAtDot([across, down, loose, dot], 3, 4, measure, nextId);
  const lines = page.filter((m): m is InkLine => "kind" in m && m.kind === "line");
  assert.equal(lines.length, 5, "two lines split in two, and the loose one");
  const moved = page.find((m): m is InkDot => "kind" in m && m.kind === "dot");
  assert.deepEqual([moved?.x, moved?.y], [503, 500], "the junction moves onto the first line it splits");
  assert.equal(lines.filter((l) => l.a.to === "j" || l.b.to === "j").length, 4, "four halves meet at the junction");
  assert.equal(lines.find((l) => l.id === "l")?.b.to, undefined, "a line whose end is not near the junction is left");
  const near = joinedAtDot([line("m", { x: 300, y: 200 }, { x: 500, y: 492 }), { ...dot, x: 500, y: 500 }], 1, 4, measure, nextId);
  assert.deepEqual((near[0] as InkLine).b, { x: 500, y: 500, to: "j" }, "a free end near it is joined to it");
});

test("the judge is told each part, the point each line joins, what is joined together, and the points no line reaches", () => {
  const cell = placedPart(CELL, "circuit", 200, 500, "c");
  const r1 = { ...placedPart(RESISTOR, "circuit", 500, 300, "r1"), text: "R1 = 10 Ω" };
  const r2 = turnedPart({ ...placedPart(RESISTOR, "circuit", 800, 500, "r2"), text: "R2" });
  const dot: InkDot = { kind: "dot", id: "j", x: 200, y: 300 };
  const page: InkMark[] = [
    cell,
    r1,
    r2,
    dot,
    line("w1", { x: 0, y: 0, to: "c", point: "+" }, { x: 0, y: 0, to: "j" }),
    line("w2", { x: 0, y: 0, to: "j" }, { x: 0, y: 0, to: "r1", point: "a" }),
    line("w3", { x: 0, y: 0, to: "r1", point: "b" }, { x: 0, y: 0, to: "r2", point: "a" }),
    line("w4", { x: 0, y: 0, to: "c", point: "-" }, { x: 900, y: 900 }),
  ];
  const doc: InkDoc = { version: 2, pages: [page] };
  const words = describeDrawing(doc) ?? "";
  assert.match(words, /part 2, "Resistor" labelled "R1 = 10 Ω"/);
  assert.match(words, /part 3, "Resistor" labelled "R2", turned 90° clockwise/);
  assert.match(words, /a line from part 1's point "\+" to junction 1/);
  assert.match(words, /a line from part 2's point "b" to part 3's point "a"/);
  assert.match(words, /a line from part 1's point "-" to a free point/);
  assert.match(words, /joined to each other by lines and junctions: \(1\) part 1's point "\+", part 2's point "a", junction 1; \(2\) part 2's point "b", part 3's point "a"\./);
  assert.match(words, /No line reaches part 3's point "b"\./);
  // The page is kept and read again with all of it.
  assert.deepEqual(readInk(JSON.parse(JSON.stringify(doc))), doc);
});

test("a part on a board is named with its place", () => {
  const board = placedPart(BOARD, "chess", 300, 300, "board");
  const king = { ...placedPart(KING, "chess", 400, 400, "k"), on: { part: "board", place: "b1" } };
  assert.match(describeDrawing({ version: 2, pages: [[board, king]] }) ?? "", /part 2, "White king", on the place "b1" of part 1/);
});

test("a set is checked before it is kept, read back whole, and its black drawn in another ink", () => {
  const set: PartSet = { id: "circuit-symbols", name: "Circuit symbols", parts: [RESISTOR, CELL] };
  assert.deepEqual(partSetProblems(set), []);
  assert.deepEqual(readPartSet(JSON.parse(JSON.stringify(set))), set);
  const bad: PartSet = { ...set, parts: [{ ...RESISTOR, id: "Resistor 1", points: [{ id: "a", x: -5, y: 20 }, { id: "a", x: 10, y: 20 }] }, { ...CELL, name: "resistor" }] };
  const problems = partSetProblems(bad).join("\n");
  assert.match(problems, /has the id "Resistor 1"/);
  assert.match(problems, /point "a" is outside the part/);
  assert.match(problems, /two points named "a"/);
  assert.match(problems, /Two parts are named "resistor"/);
  const blue = inkedSvg(SVG, "#1f5ccc");
  assert.match(blue, /stroke='#1f5ccc'/);
  assert.match(blue, /^<svg fill='#1f5ccc'/);
  assert.doesNotMatch(blue, /#000/);
});

test("the app keeps one set for each kind of drawing, found by its name in any case and spacing", () => {
  const db = openDbFile(":memory:");
  try {
    const kept = keepPartSet(db, { name: "Circuit symbols", kind: "circuit diagram", parts: [RESISTOR, CELL] }, { by: "claude-opus-5-5", effort: "high" });
    assert.equal(kept.id, "circuit-symbols");
    assert.deepEqual(keptPartSet(db, "circuit-symbols"), kept);
    assert.equal(partSetNamed(db, { name: "  circuit   SYMBOLS ", kind: "Circuit diagram" })?.id, "circuit-symbols");
    const again = keepPartSet(db, { name: "circuit symbols", kind: "circuit diagram", parts: [RESISTOR] }, null);
    assert.equal(again.parts.length, 2, "a second set of the same name is not kept; the first is used");
    assert.equal(keepPartSet(db, { name: "Circuit symbols!", kind: "circuit diagram", parts: [CELL] }, null).id, "circuit-symbols-2", "another name with the same id gets one of its own");
    assert.deepEqual(partSetList(db).map((s) => s.name), ["Circuit symbols", "Circuit symbols!"]);
  } finally {
    db.close();
  }
});

test("existing sets keep their id, source and look, take their name as their kind, and another kind gets a separate name", () => {
  const db = openDbFile(":memory:", MIGRATIONS.filter((m) => m.version < 66));
  try {
    const vertex = { ...RESISTOR, id: "vertex", name: "Vertex" };
    const edge = { ...CELL, id: "edge", name: "Edge" };
    const source = { loading: [], tikz: { vertex: "circle", edge: "line" } };
    const insert = db.prepare("INSERT INTO part_sets (id, name, name_key, parts, made_at, source) VALUES (?, ?, ?, ?, 'x', ?)");
    insert.run("graph", "Graph", "graph", JSON.stringify([vertex, edge]), JSON.stringify(source));
    insert.run("curve", "Curve", "curve", JSON.stringify([{ ...CELL, name: "X-axis" }]), null);
    insert.run("bars", "Bars", "bars", JSON.stringify([{ ...CELL, name: "Vertical bar" }]), null);
    migrate(db, MIGRATIONS);
    assert.deepEqual(partSetList(db).map((s) => [s.name, s.kind]), [["Bars", "bars"], ["Curve", "curve"], ["Graph", "graph"]]);
    const old = { id: "graph", name: "Graph", parts: [vertex, edge] };
    assert.deepEqual(partSetNamed(db, { name: "Graph", kind: "graph" }), old);
    assert.equal(partSetNamed(db, { name: "Graph", kind: "plot" }), null);
    const other = keepPartSet(db, { name: "Graph", kind: "plot", parts: [{ ...CELL, name: "Axis" }] }, null);
    assert.equal(other.name, "Graph (plot)");
    assert.notEqual(other.id, old.id);
    assert.deepEqual(partSetNamed(db, { name: " GRAPH ", kind: "Plot" }), other);
    assert.deepEqual(partSetNamed(db, { name: other.name, kind: "plot" }), other);
    assert.deepEqual(keptPartSet(db, old.id), old);
    assert.deepEqual(partSetSource(db, old.id), source);
  } finally {
    db.close();
  }
});

test("a kept set grows: parts are added and the order may change, and every kept part stays exactly as it was", () => {
  const db = openDbFile(":memory:");
  try {
    const kept = keepPartSet(db, { name: "Circuit symbols", kind: "circuit diagram", parts: [RESISTOR, CELL] }, null, undefined, { loading: [], tikz: { resistor: "R", cell: "C" } });
    const LAMP: PartDef = { ...RESISTOR, id: "lamp", name: "Lamp" };
    const grown = keepGrowth(db, kept.id, [LAMP], ["cell", "lamp", "resistor"], { loading: ["\\usepackage{x}"], tikz: { lamp: "L" } });
    assert.deepEqual(grown?.parts.map((p) => p.id), ["cell", "lamp", "resistor"]);
    assert.deepEqual(keptPartSet(db, kept.id)?.parts.find((p) => p.id === "resistor"), RESISTOR, "a kept part is kept byte for byte");
    assert.deepEqual(partSetSource(db, kept.id), { loading: ["\\usepackage{x}"], tikz: { resistor: "R", cell: "C", lamp: "L" } });
    assert.deepEqual(partSetList(db), [{ name: "Circuit symbols", kind: "circuit diagram", parts: ["Cell", "Lamp", "Resistor"] }]);

    // A new part that takes a kept id, or an order that leaves a part out, changes nothing: a kept part is never replaced or taken away.
    const source = { loading: [], tikz: {} };
    assert.equal(keepGrowth(db, kept.id, [{ ...CELL, name: "Other cell" }], ["cell", "lamp", "resistor"], source), null);
    assert.equal(keepGrowth(db, kept.id, [{ ...RESISTOR, id: "switch", name: "Switch" }], ["cell", "lamp", "switch"], source), null);
    assert.equal(keepGrowth(db, "no-such-set", [], [], source), null);
    assert.deepEqual(keptPartSet(db, kept.id)?.parts.map((p) => p.id), ["cell", "lamp", "resistor"]);
    // A set kept before sources were has none, and grows all the same.
    const old = keepPartSet(db, { name: "Chess", kind: "chess position", parts: [CELL] }, null);
    assert.equal(partSetSource(db, old.id), null);
    assert.equal(keepGrowth(db, old.id, [LAMP], ["lamp", "cell"], { loading: [], tikz: { lamp: "L" } })?.parts.length, 2);
    assert.deepEqual(partSetSource(db, old.id), { loading: [], tikz: { lamp: "L" } });
  } finally {
    db.close();
  }
});

test("a drawing whose set holds its ground starts on that board, and an empty ground's figure is swapped for it, never laid under it", async () => {
  const { groundedEditor, drawn } = await import("../src/shared/answer-record.ts");
  const { groundOf } = await import("../src/shared/part-sets.ts");
  const staff = (id: string, name: string): PartDef => ({ ...BOARD, id, name });
  const music: PartSet = { id: "staff", name: "Staff notation symbols", parts: [staff("treble-staff", "Treble staff"), staff("bass-staff", "Bass staff"), staff("staff", "Staff without clef"), { ...KING, id: "quarter", name: "Quarter note" }] };
  const chess: PartSet = { id: "chess", name: "Chess", parts: [BOARD, KING] };
  // Several boards: the one whose name the problem's words hold most of.
  assert.equal(groundOf(music, ["An empty treble staff with a 4/4 time signature"])?.id, "treble-staff");
  assert.equal(groundOf(music, ["", "Write the bar on a bass staff."])?.id, "bass-staff", "the form says nothing, so the statement decides");
  assert.equal(groundOf(music, ["Write the bar."]), null, "nothing tells them apart");
  assert.equal(groundOf(chess, ["anything"])?.id, "board", "one board is the ground");
  assert.equal(groundOf({ id: "c", name: "Circuit symbols", parts: [RESISTOR] }, ["a circuit"]), null, "a set with no board");
  // An empty ground's figure gives way to the set's board; a figure with something on it stays under the page.
  const statement = "The bar.\n\n![A treble staff with E4, F4, G4](figure:f1)\n\nWrite it higher.\n\n![An empty treble staff in 4/4](figure:f2)";
  assert.deepEqual(groundedEditor({ kind: "drawing", on: "f2", notation: "abc" }, statement, null, music), { kind: "drawing", on: null, notation: "abc", ground: "treble-staff" });
  assert.deepEqual(groundedEditor({ kind: "drawing", on: "f1", notation: null }, statement, null, music), { kind: "drawing", on: "f1", notation: null }, "a figure to mark up");
  assert.deepEqual(groundedEditor({ kind: "drawing", on: null, notation: "fen" }, "Draw the position.", null, chess), { kind: "drawing", on: null, notation: "fen", ground: "board" });
  assert.deepEqual(groundedEditor({ kind: "drawing", on: null, notation: null }, "Draw it.", null, null), { kind: "drawing", on: null, notation: null }, "no set");
  // A page that holds only its ground holds no answer yet.
  const ground = placedPart(BOARD, "chess", 500, 300, "ground");
  const answer = (page: InkMark[]) => drawn({ v: 1, kind: "drawing", ink: { version: 2, pages: [page] }, upload: null });
  assert.equal(answer([ground]), false);
  assert.equal(answer([ground, { ...placedPart(KING, "chess", 500, 300, "k"), on: { part: "ground", place: "e1" } }]), true);
});
