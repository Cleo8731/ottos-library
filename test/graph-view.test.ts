import { test } from "node:test";
import assert from "node:assert/strict";
import { drawnGraphOf } from "../src/renderer/library/graph/derive.ts";
import { junctionId, layOut, seedPlaces } from "../src/renderer/library/graph/layout.ts";
import { arrowGeometry, atSize, fitTransform, keepInView, labelOf, pickNearest, wrapLabel } from "../src/renderer/library/graph/graph-canvas.ts";
import { dotColor, mixHex, type GraphPalette } from "../src/renderer/library/graph/colors.ts";
import { labelsFor } from "../src/renderer/library/graph/graph-text.ts";
import type { NoteGraph } from "../src/shared/notes.ts";

const graph: NoteGraph = {
  notes: ["a", "b", "c", "d"].map((x) => ({ id: `cd-0${"abcd".indexOf(x) + 1}`, title: `Note ${x}`, subject: "Coding", term: x })),
  prerequisites: [{ from: "cd-01", to: "cd-02" }],
  arguments: [{ id: "cd-04#1", conclusion: "cd-04", premises: ["cd-01", "cd-02"], basis: "together" }],
  kindOf: [{ child: "cd-03", parent: "cd-01" }],
};

test("titles wrap on demand, sharing measurements across frames and words within the same font", () => {
  const measured: string[] = [];
  const width = (s: string) => s.length;
  const measure = (text: string) => {
    measured.push(text);
    return width(text);
  };
  const label = labelsFor(10, 2);
  const title = "Survey of shorelines and cliffs";
  assert.deepEqual(label(title, measure), labelOf(width, title, 10, 2));
  measured.length = 0;
  label(title, measure);
  assert.equal(measured.length, 0);
  assert.deepEqual(label("Survey of tides", measure), labelOf(width, "Survey of tides", 10, 2));
  assert.ok(!measured.includes("Survey of"));
  const wider = (s: string) => 2 * s.length;
  assert.deepEqual(labelsFor(10, 2)(title, wider), labelOf(wider, title, 10, 2));
});

test("each kind of link becomes its own kind of line, and an argument gets one junction dot", () => {
  const drawn = drawnGraphOf(graph);
  assert.equal(drawn.dots.filter((d) => d.kind === "note").length, 4);
  assert.deepEqual(drawn.dots.filter((d) => d.kind === "junction").map((d) => d.id), [junctionId("cd-04#1")]);
  const kinds = drawn.lines.map((l) => `${l.kind}:${l.from}>${l.to}`);
  assert.deepEqual(kinds, [
    "prerequisite:cd-01>cd-02",
    "kindOf:cd-03>cd-01",
    "premise:cd-01>arg:cd-04#1",
    "premise:cd-02>arg:cd-04#1",
    "conclusion:arg:cd-04#1>cd-04",
  ]);
});

test("the layout gives every dot a finite place, the same each time, and keeps remembered places", () => {
  const make = () => drawnGraphOf(graph).dots.map((d) => ({ ...d }));
  const lines = drawnGraphOf(graph).lines;
  const first = make();
  layOut(first, lines);
  const second = make();
  layOut(second, lines);
  for (const d of first) assert.ok(Number.isFinite(d.x) && Number.isFinite(d.y), `${d.id} has a place`);
  assert.deepEqual(first.map((d) => [d.x, d.y]), second.map((d) => [d.x, d.y]));
  // Dots joined by a link end up closer than the spring's rest length times a few, not flung apart.
  const at = (id: string) => first.find((d) => d.id === id)!;
  assert.ok(Math.hypot(at("cd-01").x! - at("cd-02").x!, at("cd-01").y! - at("cd-02").y!) < 120);

  // With every place remembered, nothing moves.
  const remembered = new Map(first.map((d) => [d.id, { x: d.x!, y: d.y! }]));
  const third = make();
  layOut(third, lines, remembered);
  assert.deepEqual(third.map((d) => [d.x, d.y]), first.map((d) => [d.x, d.y]));
  // A new note is placed near the note it links to.
  const places = seedPlaces([...first, { id: "cd-09" }], [...lines, { from: "cd-01", to: "cd-09" }], remembered);
  const near = places.get("cd-09")!;
  const origin = remembered.get("cd-01")!;
  assert.ok(Math.hypot(near.x - origin.x, near.y - origin.y) < 40);
});

test("a dot's colour follows how well the note is remembered", () => {
  const palette = { never: "#999999", due: "#ff9900", recallLow: "#000000", recallHigh: "#ffffff" } as GraphPalette;
  assert.equal(dotColor({ kind: "never" }, palette), "#999999");
  assert.equal(dotColor(undefined, palette), "#999999");
  assert.equal(dotColor({ kind: "studied", recall: 0.2, due: true }, palette), "#ff9900");
  assert.equal(dotColor({ kind: "studied", recall: 0, due: false }, palette), "#000000");
  assert.equal(dotColor({ kind: "studied", recall: 1, due: false }, palette), "#ffffff");
  assert.equal(mixHex("#000000", "#ffffff", 0.5), "#808080");
});

test("the canvas helpers: picking, arrows, framing, labels", () => {
  const dots = [{ id: "a", x: 0, y: 0 }, { id: "b", x: 100, y: 0 }];
  assert.equal(pickNearest(dots, 90, 3, 20)?.id, "b");
  assert.equal(pickNearest(dots, 50, 50, 20), null);

  const arrow = arrowGeometry({ x: 0, y: 0 }, { x: 10, y: 0 }, 1, 1, 2);
  assert.deepEqual(arrow?.tip, { x: 9, y: 0 });
  assert.deepEqual(arrow?.shaftFrom, { x: 1, y: 0 });
  assert.equal(arrowGeometry({ x: 1, y: 1 }, { x: 1, y: 1 }, 1, 1, 2), null);

  const camera = fitTransform({ minX: 0, maxX: 100, minY: 0, maxY: 50 }, 600, 400, 50);
  assert.equal(camera.k, 5); // (600-100)/100, within the cap
  assert.equal(camera.x, 300 - 50 * 5);
  assert.equal(fitTransform({ minX: 3, maxX: 3, minY: 3, maxY: 3 }, 600, 400, 50).k, 5); // one dot does not zoom without end

  const width = (s: string) => s.length;
  assert.deepEqual(wrapLabel(width, "Binary search takes logarithmic time", 14), ["Binary search", "takes", "logarithmic", "time"]);
  assert.deepEqual(wrapLabel(width, "abcdefghij", 4), ["abcd", "efgh", "ij"]);

  // A title that needs too many lines ends in an ellipsis; the opening zoom can be capped.
  assert.deepEqual(labelOf(width, "Binary search takes logarithmic time", 14, 2).lines, ["Binary search", "takes…"]);
  assert.equal(labelOf(width, "Binary search", 14, 2).width, 13);
  assert.equal(fitTransform({ minX: 0, maxX: 100, minY: 0, maxY: 50 }, 600, 400, 50, 2.8).k, 2.8);

  // More room at the top, for the buttons over the graph: a tall graph starts under it and still ends at the padding.
  const tall = fitTransform({ minX: 0, maxX: 10, minY: 20, maxY: 120 }, 600, 400, 50, 5, 90);
  assert.equal(20 * tall.k + tall.y, 90);
  assert.equal(120 * tall.k + tall.y, 350);
});

test("a graph left under a card and shown again before the card is there keeps its middle in the middle", () => {
  const left = { k: 2, x: 130, y: 40, view: { width: 540, height: 550 } };
  // The view is 100 pixels taller until the card comes in, then as tall as before.
  const taller = atSize(left, 540, 650);
  assert.deepEqual(taller, { k: 2, x: 130, y: 90 });
  assert.deepEqual(atSize({ ...taller, view: { width: 540, height: 650 } }, 540, 550), { k: 2, x: 130, y: 40 });
  // A camera with no size, and a view that is not laid out yet, change nothing.
  assert.deepEqual(atSize({ k: 1, x: 5, y: 6 }, 900, 700), { k: 1, x: 5, y: 6 });
  assert.equal(atSize(left, 0, 0), left);
});

test("the graph cannot be panned or zoomed out of sight", () => {
  // A graph with a dot at each corner of 100 by 50 units; at zoom 2 it is 200 by 100 pixels on the screen, plus 24 pixels of room round
  // it. The view is 1,000 by 600 pixels, and its middle half runs from 250 to 750 across and from 150 to 450 down.
  const corners = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 0, y: 50 },
    { x: 100, y: 50 },
  ];
  const view = (x: number, y: number) => keepInView({ k: 2, x, y }, corners, 1000, 600);

  // Where it is in view, the camera is not moved (the same object comes back).
  const still = { k: 2, x: 300, y: 200 };
  assert.equal(keepInView(still, corners, 1000, 600), still);

  // Dragged far right and down, or far left and up, a small graph stops with its nearest dot at the edge of the view's middle half.
  assert.deepEqual(view(5000, 5000), { k: 2, x: 750, y: 450 });
  assert.deepEqual(view(-5000, -5000), { k: 2, x: 250 - 200, y: 150 - 100 });

  // Zoomed in until the graph is larger than the view (2,000 by 1,000 pixels at zoom 20), its edge comes in no further than the middle.
  assert.deepEqual(keepInView({ k: 20, x: 5000, y: -9000 }, corners, 1000, 600), { k: 20, x: 500 + 24, y: 300 - 24 - 1000 });

  // An L of three dots leaves the box's fourth corner empty. A view zoomed in there moves to the nearest dot, (0, 100), so it is not blank.
  const ell = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 0, y: 100 },
  ];
  assert.deepEqual(keepInView({ k: 20, x: 500 - 90 * 20, y: 300 - 90 * 20 }, ell, 1000, 600), { k: 20, x: 250, y: 300 + 150 - 100 * 20 });

  // No dots: nothing to keep in view.
  assert.deepEqual(keepInView({ k: 1, x: -9999, y: 9999 }, [], 1000, 600), { k: 1, x: -9999, y: 9999 });
});
