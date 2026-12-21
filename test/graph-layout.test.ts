import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import type { LibraryGraph, NotePlacement } from "../src/shared/notes.ts";
import { drawnGraphOf } from "../src/renderer/library/graph/derive.ts";
import { DEFAULT_SETTINGS, forcesOf } from "../src/renderer/library/graph/graph-settings.ts";
import { layOut, type GraphDot } from "../src/renderer/library/graph/layout.ts";
import { buildRegions } from "../src/renderer/library/graph/regions.ts";
import { layoutFor, ViewLayout, type LayoutRequest } from "../src/renderer/library/graph/view-layout.ts";
import { startRenderer } from "./helpers/render.ts";

const course = { code: "cm", name: "Coastal mapping" };
const place = (section: string): NotePlacement => ({ course: course.code, courseName: course.name, courseOrder: 0, section });
const library: LibraryGraph = {
  graph: {
    notes: ["Scale", "Bearing", "Survey"].map((title, i) => ({ id: `cm-0${i + 1}`, title, term: title, subject: course.name })),
    prerequisites: [{ from: "cm-01", to: "cm-02" }],
    arguments: [{ id: "cm-03#1", conclusion: "cm-03", premises: ["cm-01", "cm-02"], basis: "Measurements locate the point" }],
    kindOf: [],
  },
  placements: { "cm-01": [place("Maps")], "cm-02": [place("Maps")], "cm-03": [place("Fieldwork")] },
  recall: {},
  unreadable: [],
};
const drawn = drawnGraphOf(library.graph);
const regions = buildRegions(library.graph.notes, library.placements);
const forces = { ...forcesOf(DEFAULT_SETTINGS), repulsion: 300 };

// The worker receives a copy. The source dots stay untouched while the canvas awaits the answer.
function settle(request: LayoutRequest): GraphDot[] {
  const { drawn, places, forces, regions } = structuredClone(request);
  layOut(drawn.dots, drawn.lines, places, { forces, regions });
  return drawn.dots;
}

test("a return or refresh shares a pending layout, keeping the settled motion and the latest titles", async () => {
  const requests: LayoutRequest[] = [];
  const view = new ViewLayout(async (request) => {
    requests.push(request);
    return settle(request);
  });
  const waiting = view.place(drawn, regions, forces);
  assert.ok(waiting instanceof Promise);
  const updated = structuredClone(drawn);
  updated.dots[0]!.label = "Scale of a map";
  assert.equal(view.place(updated, regions, DEFAULT_SETTINGS), waiting);
  assert.equal(requests.length, 1);
  await waiting;

  const expected = settle({ drawn: updated, places: new Map(), forces, regions });
  const dots = view.place(updated, regions, DEFAULT_SETTINGS);
  assert.ok(Array.isArray(dots));
  assert.deepEqual(dots, expected.map(({ index, ...dot }) => dot));
  assert.equal(view.settledWith, forces);
  assert.equal(updated.dots[0]!.x, undefined);
  dots[0]!.x = 70;
  const places = new Map(dots.map((d) => [d.id, { x: d.x!, y: d.y! }]));
  view.remember(places);
  const back = view.place(updated, regions, forces);
  assert.ok(Array.isArray(back));
  assert.deepEqual(back, updated.dots.map((d) => ({ ...d, ...places.get(d.id) })));
  assert.equal(view.settledWith, null);
  assert.equal(requests.length, 1);
});

test("a moved note or a new dot settles from the other dots' places", async () => {
  const requests: LayoutRequest[] = [];
  const view = new ViewLayout(async (request) => {
    requests.push(request);
    return settle(request);
  });
  await view.place(drawn, regions, forces);
  const moved = buildRegions(library.graph.notes, { ...library.placements, "cm-01": [place("Fieldwork")] });
  const pending = view.place(drawn, moved, forces);
  assert.ok(pending instanceof Promise);
  assert.deepEqual([...requests[1]!.places.keys()], ["cm-02", "cm-03", "arg:cm-03#1"]);
  const more = structuredClone(drawn);
  more.dots.push({ id: "cm-04", label: "Tides", kind: "note", shell: true });
  more.lines.push({ from: "cm-01", to: "cm-04", kind: "prerequisite" });
  assert.equal(view.place(more, moved, forces), pending);
  await pending;
  await view.place(more, moved, forces);
  assert.equal(requests.length, 3);
  assert.equal(requests[2]!.places.size, drawn.dots.length);
  const final = view.place(more, moved, forces);
  assert.ok(Array.isArray(final));
  assert.deepEqual(final, settle(requests[2]!).map(({ index, ...dot }) => dot));
});

test("the whole graph and each course keep their own camera and layout between visits", () => {
  const whole = layoutFor("");
  const maps = layoutFor(course.code);
  maps.camera = { k: 2, x: 40, y: -12 };
  assert.equal(layoutFor(course.code), maps);
  assert.equal(whole.camera, null);
  assert.equal(layoutFor("sb").camera, null);
});

test("while the graph settles, its view switch and key stay available and its zoom waits", async () => {
  const r = await startRenderer();
  const host = globalThis as { document?: unknown; getComputedStyle?: unknown };
  host.document = { documentElement: {} };
  host.getComputedStyle = () => ({ getPropertyValue: () => "" });
  try {
    const { GraphView } = await r.load<typeof import("../src/renderer/library/GraphView.tsx")>("src/renderer/library/GraphView.tsx");
    const html = r.html(createElement(GraphView, { library, course, chosen: null, handle: null, whole: false, onWhole() {}, onPress() {}, onRegion() {} }));
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /class="work-spinner"/);
    assert.match(html, /aria-pressed="false">All courses/);
    assert.match(html, /class="graph-key-toggle"/);
    assert.equal(html.match(/disabled=""/g)?.length, 3);
  } finally {
    delete host.getComputedStyle;
    delete host.document;
    await r.close();
  }
});
