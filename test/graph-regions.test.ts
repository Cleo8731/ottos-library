// The Library graph's regions (M36.2): which notes belong where (a shared note, a general note), the pull that gathers them, the
// colours, the names that give way to titles, the shading, and the layout of the large dummy library held to a measure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { notePlacements } from "../src/core/librarian/placements.ts";
import { DEFAULT_SETTINGS, forcesOf } from "../src/renderer/library/graph/graph-settings.ts";
import { fade, nameAlphas, typicalSpacing } from "../src/renderer/library/graph/label-fade.ts";
import { createSimulation, layOut, seedPlaces, settle, type GraphDot } from "../src/renderer/library/graph/layout.ts";
import { colorRegions, hexOfHsl, hslOf } from "../src/renderer/library/graph/region-colors.ts";
import { RegionLayer, placeCourseName } from "../src/renderer/library/graph/region-layer.ts";
import type { RegionMix } from "../src/renderer/library/graph/region-mix.ts";
import { MIXES } from "../src/renderer/library/graph/region-mixes/index.ts";
import { shadeRegions, type ShadeImage } from "../src/renderer/library/graph/region-shading.ts";
import { OTHER_NOTES, buildRegions, coreMembers, courseColourSlots, courseRegions, packCircles, regionSeeds, sectionAnchors, sharedNotes, type RegionModel } from "../src/renderer/library/graph/regions.ts";
import { drawnGraphOf, graphOfNotes } from "../src/renderer/library/graph/derive.ts";
import { readFileSync } from "node:fs";
import type { NoteGraph, NotePlacement } from "../src/shared/notes.ts";
import { BEFORE_SETTINGS, areasOf, grouping, scoreLayout } from "../scripts/graph-tuning.ts";
import { largeLibrary, largeLibraryGraph } from "../scripts/design-graph-large.ts";
import { addSubject } from "./helpers/review-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

/** The order the test's courses were made in. */
const MADE = ["cd", "sd", "ds", "a", "b"];
const place = (course: string, section: string | null): NotePlacement => ({ course, courseName: course.toUpperCase(), courseOrder: MADE.indexOf(course), section });

// ---- Who belongs where ----

test("a note belongs to the section and course its plan places it in; a shared note belongs to both; a general note to none", () => {
  const model = buildRegions(
    [
      { id: "cd-01", subject: "CD" },
      { id: "cd-02", subject: "CD" },
      { id: "sd-01", subject: "SD" },
      { id: "lib-01", subject: "General" },
      { id: "cd-09", subject: "Old course" },
      { id: "cd-10", subject: "CD" },
    ],
    {
      "cd-01": [place("cd", "Arrays")],
      "cd-02": [place("cd", "Hashing"), place("sd", "Caching")], // held by two courses
      "sd-01": [place("sd", "Caching")],
      "cd-10": [place("cd", null)], // a plan that lists no section for it
    },
  );
  assert.deepEqual(model.sectionsOf.get("cd-02"), ["cd/Hashing", "sd/Caching"]);
  assert.deepEqual(model.coursesOf.get("cd-02"), ["cd", "sd"]);
  assert.deepEqual(model.sectionsOf.get("cd-10"), [`cd/${OTHER_NOTES}`]);
  assert.deepEqual(model.sections.find((s) => s.key === "sd/Caching")?.members, ["cd-02", "sd-01"]);
  assert.deepEqual(model.courses.find((c) => c.key === "cd")?.sectionKeys, ["cd/Arrays", "cd/Hashing", `cd/${OTHER_NOTES}`]);
  // A note no plan places goes to the course its note names (the dev seeds have no plans) ...
  assert.deepEqual(model.sectionsOf.get("cd-09"), [`name:Old course/${OTHER_NOTES}`]);
  // ... but a general note (lib-) names no course, so with no place it is in no region, and sits where its links pull it.
  assert.equal(model.sectionsOf.has("lib-01"), false);
  assert.equal(model.coursesOf.has("lib-01"), false);
});

test("the plans' places come from the course rows: dropped concepts are left out, a course holds a note once, a shared note has a place in each course", () => {
  const study = tempStudy();
  try {
    addSubject(study.db, "cd");
    addSubject(study.db, "sd");
    const concept = (key: string) => ({ key, title: key, idea: "", terms: [], kind: "idea", depth: "Understand", depthReason: "", prerequisites: [], kindOf: null, existingNote: null, passages: [] });
    const plan = (title: string, keys: string[]) => JSON.stringify({ summary: "", references: [], sections: [{ title, concepts: keys.map(concept) }], forwardLinks: [] });
    const addPlan = (code: string, title: string, keys: string[]) => study.db.prepare("INSERT INTO course_plans (subject_code, status, plan, edits, planned_at, approved_at) VALUES (?, 'approved', ?, '{}', 'x', 'x')").run(code, plan(title, keys));
    const addRow = (code: string, key: string, noteId: string, status: string, position: number) =>
      study.db
        .prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, ?, ?, ?, ?, 'Understand', '', '{}', ?, 'x')")
        .run(code, key, noteId, position, key, status);
    addPlan("cd", "Hashing", ["hash-map", "dropped-one"]);
    addPlan("sd", "Caching", ["hash-map-again"]);
    addRow("cd", "hash-map", "cd-01", "done", 1);
    addRow("cd", "dropped-one", "cd-02", "dropped", 2);
    addRow("sd", "hash-map-again", "cd-01", "existing", 1);
    addRow("sd", "unlisted", "sd-05", "shell", 2); // a concept no plan section lists
    const placed = notePlacements(study.db);
    assert.deepEqual(placed["cd-01"]?.map((p) => `${p.course}:${p.courseName}:${p.courseOrder}:${p.section}`), ["cd:CD:0:Hashing", "sd:SD:1:Caching"], "a course's order is the order it was made in");
    assert.equal(placed["cd-02"], undefined, "a dropped concept has no place");
    assert.deepEqual(placed["sd-05"], [{ course: "sd", courseName: "SD", courseOrder: 1, section: null }]);
  } finally {
    study.dispose();
  }
});

// ---- Where regions start ----

test("circles are packed without overlap, the same each time; regions start apart, each note near its own section", () => {
  const radii = [60, 40, 40, 25, 80, 10];
  const spots = packCircles(radii, 5);
  assert.deepEqual(spots, packCircles(radii, 5));
  for (let i = 0; i < radii.length; i++) {
    for (let j = i + 1; j < radii.length; j++) {
      const gap = Math.hypot((spots[i]?.x ?? 0) - (spots[j]?.x ?? 0), (spots[i]?.y ?? 0) - (spots[j]?.y ?? 0)) - (radii[i] ?? 0) - (radii[j] ?? 0);
      assert.ok(gap >= 5 - 1e-9, `circles ${i} and ${j} keep their gap`);
    }
  }
  const library = largeLibraryGraph();
  const model = buildRegions(library.graph.notes, library.placements);
  const anchors = sectionAnchors(model, 40);
  assert.equal(anchors.size, model.sections.length);
  const seeds = regionSeeds(model, library.graph.notes, 40);
  const own = library.graph.notes.filter((n) => model.sectionsOf.has(n.id) && (model.sectionsOf.get(n.id) ?? []).length === 1);
  const nearest = own.filter((n) => {
    const at = seeds.get(n.id) as { x: number; y: number };
    const best = [...anchors].reduce((b, a) => (Math.hypot(a[1].x - at.x, a[1].y - at.y) < Math.hypot(b[1].x - at.x, b[1].y - at.y) ? a : b));
    return best[0] === (model.sectionsOf.get(n.id) ?? [])[0];
  });
  assert.ok(nearest.length / own.length > 0.9, `${nearest.length} of ${own.length} notes start nearest their own section`);
  // A general note has no seed here: the layout places it by its links.
  assert.equal(seeds.has("lib-01"), false);
  const placesOfAll = seedPlaces(library.graph.notes, [], new Map(), { regions: model });
  assert.ok(placesOfAll.has("lib-01"), "the other seeding still gives it a place");
});

// ---- The pull ----

/** Two courses of ten notes each with no links, scattered over one patch, and one note in both. */
function twoGroups(): { dots: GraphDot[]; model: RegionModel } {
  const notes = Array.from({ length: 21 }, (_, i) => ({ id: i < 10 ? `a-${i}` : i < 20 ? `b-${i}` : "both", subject: "x" }));
  const placements: Record<string, NotePlacement[]> = {};
  for (const n of notes) placements[n.id] = n.id.startsWith("a") ? [place("a", "A1")] : n.id.startsWith("b") ? [place("b", "B1")] : [place("a", "A1"), place("b", "B1")];
  const dots: GraphDot[] = notes.map((n, i) => ({ id: n.id, kind: "note", label: n.id, x: Math.cos(i * 2.4) * 30, y: Math.sin(i * 2.4) * 30 }));
  return { dots, model: buildRegions(notes, placements) };
}

test("the pull gathers each section's notes, and a note in two sections settles between them", () => {
  const { dots, model } = twoGroups();
  const mean = (ids: string[]) => ({ x: ids.reduce((s, id) => s + (dots.find((d) => d.id === id)?.x ?? 0), 0) / ids.length, y: ids.reduce((s, id) => s + (dots.find((d) => d.id === id)?.y ?? 0), 0) / ids.length });
  // The shared note is linked to one note of each section, as a note two courses hold would be.
  const links = [{ from: "both", to: "a-0" }, { from: "both", to: "b-10" }];
  const sim = createSimulation(dots, links, { forces: forcesOf(DEFAULT_SETTINGS), regions: model });
  settle(sim);
  const a = mean(dots.filter((d) => d.id.startsWith("a")).map((d) => d.id));
  const b = mean(dots.filter((d) => d.id.startsWith("b")).map((d) => d.id));
  const both = dots.find((d) => d.id === "both") as GraphDot;
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 60, "the two sections are apart");
  const midway = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  assert.ok(Math.hypot((both.x ?? 0) - midway.x, (both.y ?? 0) - midway.y) < Math.hypot(a.x - b.x, a.y - b.y) / 3, "the shared note is between them");
  const farFromOwn = dots.filter((d) => d.id.startsWith("a")).filter((d) => Math.hypot((d.x ?? 0) - a.x, (d.y ?? 0) - a.y) > Math.hypot((d.x ?? 0) - b.x, (d.y ?? 0) - b.y));
  assert.equal(farFromOwn.length, 0, "every note of A is nearer A's middle than B's");
});

test("with the pull off, nothing keeps the sections apart: the pull is what makes them regions", () => {
  const { dots, model } = twoGroups();
  const off = { ...forcesOf(DEFAULT_SETTINGS), sectionPull: 0, coursePull: 0, sectionSpacing: 0 };
  settle(createSimulation(dots, [], { forces: off, regions: model }));
  const aDots = dots.filter((d) => d.id.startsWith("a"));
  const bDots = dots.filter((d) => d.id.startsWith("b"));
  const middle = (list: GraphDot[]) => ({ x: list.reduce((s, d) => s + (d.x ?? 0), 0) / list.length, y: list.reduce((s, d) => s + (d.y ?? 0), 0) / list.length });
  const a = middle(aDots);
  const b = middle(bDots);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 40, "the groups lie on one another");
});

test("a force changed while the layout runs takes effect: the same simulation gathers tighter with a stronger pull", () => {
  const { dots, model } = twoGroups();
  const sim = createSimulation(dots, [], { forces: { ...forcesOf(DEFAULT_SETTINGS), sectionPull: 0.05 }, regions: model });
  settle(sim);
  // How far the notes of section A lie from their own middle, on average.
  const spread = (): number => {
    const own = dots.filter((d) => d.id.startsWith("a"));
    const cx = own.reduce((s, d) => s + (d.x ?? 0), 0) / own.length;
    const cy = own.reduce((s, d) => s + (d.y ?? 0), 0) / own.length;
    return own.reduce((s, d) => s + Math.hypot((d.x ?? 0) - cx, (d.y ?? 0) - cy), 0) / own.length;
  };
  const loose = spread();
  sim.setForces({ ...forcesOf(DEFAULT_SETTINGS), sectionPull: 1 });
  settle(sim, 0.8);
  assert.ok(spread() < loose * 0.8, `the section's notes are ${spread().toFixed(0)} from its middle, against ${loose.toFixed(0)} before`);
});

// ---- Colours, names and shading ----

test("a course keeps its colour when other courses come, its sections are shades of it, and two courses do not share one", () => {
  const library = largeLibraryGraph();
  const model = buildRegions(library.graph.notes, library.placements);
  const palette = ["#4f7fd8", "#2f9e8f", "#d9822b", "#b455c9", "#d4506b", "#6aa84f", "#8a6ad8", "#c9a227", "#3d9ac2", "#d46a3a", "#7a8f3a", "#a0508a"];
  const colors = colorRegions(model, palette);
  const fills = [...colors.courses.values()].map((c) => c.fill);
  assert.equal(new Set(fills).size, fills.length, "each course has its own colour");
  for (const course of model.courses) {
    const base = hslOf(colors.courses.get(course.key)!.fill)[0];
    for (const key of course.sectionKeys) {
      const hue = hslOf(colors.sections.get(key)!.fill)[0];
      const apart = Math.min(Math.abs(hue - base), 360 - Math.abs(hue - base));
      assert.ok(apart <= 12, `${key} is a shade of its course (${apart.toFixed(0)} degrees from it)`);
    }
  }
  // A course's colour comes from the order the courses were made in: adding a course changes no other course's colour.
  const course = (key: string, order: number | null) => ({ key, order });
  const three = courseColourSlots([course("cd", 0), course("sd", 1), course("ds", 2)], 12);
  assert.deepEqual([...three].sort(), [["cd", 0], ["ds", 2], ["sd", 1]]);
  const four = courseColourSlots([course("ds", 2), course("hi", 3), course("sd", 1), course("cd", 0)], 12);
  for (const [key, slot] of three) assert.equal(four.get(key), slot, `${key} keeps its colour when a course is added`);
  assert.equal(four.get("hi"), 3);
  // Wrapping after the last colour, and no two of the first twelve courses sharing one.
  assert.equal(courseColourSlots([course("x", 12)], 12).get("x"), 0);
  assert.equal(new Set(courseColourSlots(Array.from({ length: 12 }, (_, i) => course(`c${i}`, i)), 12).values()).size, 12);
  // A course with no order (no plans) takes the colours after the last ordered one, and does not move an ordered course.
  const mixed = courseColourSlots([course("name:Old", null), course("cd", 0)], 12);
  assert.equal(mixed.get("cd"), 0);
  assert.equal(mixed.get("name:Old"), 1);
  // A name's ink is darker than its fill on a light page, and lighter on a dark one.
  for (const c of colors.sections.values()) assert.ok(hslOf(c.ink)[2] < hslOf(c.fill)[2]);
  for (const c of colorRegions(model, palette, "#13181f").sections.values()) assert.ok(hslOf(c.ink)[2] > hslOf(c.fill)[2]);
  assert.equal(hexOfHsl(...hslOf("#4f7fd8")).length, 7);
});

test("each theme's twelve region colours put unlike hues side by side, and a section's shade stays well inside its course's hue", () => {
  const css = readFileSync(new URL("../src/renderer/styles.css", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const themes = [...css.matchAll(/(?:  --graph-region-\d+: #[0-9a-f]{6};\n){12}/g)].map((m) => [...m[0].matchAll(/#[0-9a-f]{6}/g)].map((c) => c[0]));
  assert.equal(themes.length, 4, "one palette in each theme, light and dark");
  for (const palette of themes) {
    for (let i = 0; i < 12; i++) {
      const a = hslOf(palette[i] as string)[0];
      const b = hslOf(palette[(i + 1) % 12] as string)[0];
      const apart = Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
      assert.ok(apart >= 45, `colours ${i} and ${(i + 1) % 12} are ${apart.toFixed(0)} degrees apart in hue`);
    }
    // Any two of the first three courses (the usual number) are far apart.
    for (const [i, j] of [[0, 1], [1, 2], [0, 2]] as const) {
      const apart = Math.abs(hslOf(palette[i] as string)[0] - hslOf(palette[j] as string)[0]);
      assert.ok(Math.min(apart, 360 - apart) >= 60);
    }
  }
});

test("names give way to titles by how far apart the dots are on the screen: courses far out, sections nearer, titles close", () => {
  assert.equal(nameAlphas(6, 40).section, 0, "zoomed out until the course names have taken over, no section name is drawn");
  const far = nameAlphas(2, 40);
  const middle = nameAlphas(15, 40);
  const close = nameAlphas(60, 40);
  assert.ok(far.course > 0.9 && far.section === 0 && far.title === 0, "far out: course names only");
  assert.ok(middle.section > 0.9 && middle.title === 0, "nearer: section names, no titles yet");
  assert.ok(close.title === 1 && close.section === 0 && close.course > 0.4 && close.course < 0.5, "close: titles, no section names, and the course names faded back but still readable");
  const crossing = nameAlphas(32, 40);
  assert.ok(crossing.title > 0 && crossing.title < 1 && crossing.section > 0 && crossing.section < 1, "they cross-fade, so the two are never both gone");
  assert.equal(fade(5, 0, 10), 0.5);
  // A larger setting waits longer for titles.
  assert.ok(nameAlphas(40, 80).title < nameAlphas(40, 40).title);
  // The typical spacing of a grid is its step, and of one point there is none.
  const grid = Array.from({ length: 100 }, (_, i) => ({ x: (i % 10) * 7, y: Math.floor(i / 10) * 7 }));
  assert.equal(typicalSpacing(grid), 7);
  assert.equal(typicalSpacing([{ x: 1, y: 1 }]), 0);
});

test("the shading gives each region its own colour, leaves a seam where two meet, and is empty for nothing", () => {
  assert.equal(shadeRegions([], { reach: 20, blur: 20, maxSide: 128 }), null);
  const row = (x0: number) => Array.from({ length: 12 }, (_, i) => ({ x: x0 + (i % 4) * 16, y: Math.floor(i / 4) * 16 }));
  const image = shadeRegions(
    [
      { points: row(0), color: "#ff0000" },
      { points: row(120), color: "#0000ff" },
    ],
    { reach: 18, blur: 18, maxSide: 256 },
  );
  assert.ok(image !== null);
  const at = (x: number, y: number) => {
    const px = Math.floor((x - image.minX) / image.cell);
    const py = Math.floor((y - image.minY) / image.cell);
    const i = (py * image.width + px) * 4;
    return { r: image.pixels[i] as number, b: image.pixels[i + 2] as number, a: image.pixels[i + 3] as number };
  };
  const left = at(24, 16);
  const right = at(144, 16);
  const gap = at(84, 16);
  assert.ok(left.r > 200 && left.b < 60 && left.a > 200, "the left region is red and solid");
  assert.ok(right.b > 200 && right.r < 60 && right.a > 200, "the right region is blue and solid");
  assert.ok(gap.a < left.a * 0.6, "between them the shading thins out");
  assert.equal(image.pixels[3], 0, "the corner of the picture, far from any region, has no shading");
});

interface Pixel {
  red: number;
  blue: number;
  alpha: number;
}

function pixelAt(image: ShadeImage, x: number, y: number): Pixel {
  const column = Math.floor((x - image.minX) / image.cell);
  const row = Math.floor((y - image.minY) / image.cell);
  const i = (row * image.width + column) * 4;
  return { red: image.pixels[i] as number, blue: image.pixels[i + 2] as number, alpha: image.pixels[i + 3] as number };
}

test("a shared note is shaded in both its courses' colours, each on the side of its course, and names stay over a course's own notes", () => {
  const places = new Map([
    ["a1", { x: 60, y: 60 }], ["a2", { x: 60, y: 78 }], ["a3", { x: 60, y: 240 }],
    ["b1", { x: 540, y: 60 }], ["b2", { x: 540, y: 78 }], ["b3", { x: 540, y: 240 }],
    ["both", { x: 300, y: 60 }],
  ]);
  const notes = [...places.keys()].map((id) => ({ id, subject: "x" }));
  const own = {
    a1: [place("a", "Alpha")], a2: [place("a", "Alpha")], a3: [place("a", "Beta")],
    b1: [place("b", "Gamma")], b2: [place("b", "Gamma")], b3: [place("b", "Delta")],
  };
  const layerOf = (both: ReturnType<typeof place>[], mix?: RegionMix) => {
    const layer = new RegionLayer(mix);
    layer.setRegions(buildRegions(notes, { ...own, both }), ["#ff0000", "#0000ff"]);
    layer.setDisplay(DEFAULT_SETTINGS, 40);
    return layer;
  };
  const layer = layerOf([place("a", "Alpha"), place("b", "Gamma")]);
  const image = layer.shade(places)!;
  // The shared note lies far from both courses' notes, so only its own colour is here.
  const [left, middle, right] = [270, 300, 330].map((x) => pixelAt(image, x, 60)) as [Pixel, Pixel, Pixel];
  // The palette gives the left course blue and the right one red.
  assert.ok(left.blue > 200 && left.red < 60 && left.alpha > 100, "towards the blue course it is blue");
  assert.ok(right.red > 200 && right.blue < 60 && right.alpha > 100, "towards the red course it is red");
  assert.ok(middle.red > 90 && middle.blue > 90 && middle.alpha > 200, "at the note the two colours meet, at full strength");
  // A note one course holds keeps its section's colour, whether or not another note is shared.
  const alone = pixelAt(layerOf([place("a", "Alpha")]).shade(places)!, 60, 240);
  assert.deepEqual(pixelAt(image, 60, 240), alone);

  // Every way kept for later shades the shared note too.
  assert.equal(MIXES[0]!.name, "crossfade");
  assert.equal(new Set(MIXES.map((m) => m.name)).size, MIXES.length);
  for (const mix of MIXES) assert.ok(pixelAt(layerOf([place("a", "Alpha"), place("b", "Gamma")], mix).shade(places)!, 300, 60).alpha > 100, mix.name);

  const ctx = { save() {}, restore() {}, measureText: (t: string) => ({ width: t.length * 7 }), strokeText() {}, fillText() {} } as unknown as CanvasRenderingContext2D;
  layer.measure([...places.values()]);
  layer.drawNames(ctx, { x: 0, y: 0, k: 1 }, { width: 600, height: 300 }, "sans-serif", "#ffffff", places);
  const centres = new Map(layer.nameBoxes().map((box) => [box.key, (box.minX + box.maxX) / 2]));
  assert.deepEqual([centres.get("a/Alpha"), centres.get("a"), centres.get("b/Gamma"), centres.get("b")], [60, 60, 540, 540]);
});

test("in a course's own graph a note it shares has that course's colour alone, the same as in the whole Library's graph", () => {
  const places = new Map([["a1", { x: 60, y: 60 }], ["a2", { x: 60, y: 90 }], ["b1", { x: 540, y: 60 }], ["b2", { x: 540, y: 90 }], ["both", { x: 300, y: 60 }]]);
  const notes = [...places.keys()].map((id) => ({ id, subject: "x" }));
  const placements = { a1: [place("a", "Alpha")], a2: [place("a", "Alpha")], b1: [place("b", "Gamma")], b2: [place("b", "Gamma")], both: [place("a", "Alpha"), place("b", "Gamma")] };
  const pictureOf = (model: ReturnType<typeof buildRegions>) => {
    const layer = new RegionLayer();
    layer.setRegions(model, ["#ff0000", "#0000ff"]);
    layer.setDisplay(DEFAULT_SETTINGS, 40);
    return layer.shade(places)!;
  };
  const whole = pictureOf(buildRegions(notes, placements));
  for (const [course, ownX] of [["a", 60], ["b", 540]] as const) {
    const image = pictureOf(courseRegions(notes, placements, course));
    const own = pixelAt(whole, ownX, 60);
    for (const x of [270, 300, 330]) {
      const { red, blue, alpha } = pixelAt(image, x, 60);
      assert.ok(alpha > 0);
      assert.deepEqual([red, blue], [own.red, own.blue], `course ${course}, at ${x}`);
    }
  }
});

test("two courses side by side with wide names: one name moves a little to the side, and stays over its own notes", () => {
  // The right course's notes begin at 330, so its name, 252 wide, would reach into the left course's name if it stood over their middle.
  const column = (id: string, from: number, to: number): [string, { x: number; y: number }][] => Array.from({ length: 12 }, (_, i) => [`${id}${i}`, { x: from + ((to - from) * i) / 11, y: 150 + (i % 4) * 40 }]);
  const places = new Map([...column("a", 60, 300), ...column("b", 330, 510)]);
  const notes = [...places.keys()].map((id) => ({ id, subject: "x" }));
  const named = (code: string) => ({ ...place(code, "Alpha"), courseName: code.repeat(28) });
  const ctx = { save() {}, restore() {}, measureText: (t: string) => ({ width: t.length * 9 }), strokeText() {}, fillText() {} } as unknown as CanvasRenderingContext2D;
  const layer = new RegionLayer();
  layer.setRegions(buildRegions(notes, Object.fromEntries(notes.map((n) => [n.id, [named(n.id[0]!)]]))), ["#ff0000", "#0000ff"]);
  layer.setDisplay(DEFAULT_SETTINGS, 40);
  layer.measure([...places.values()]);
  layer.drawNames(ctx, { x: 0, y: 0, k: 1 }, { width: 640, height: 500 }, "sans-serif", "#ffffff", places);
  const [a, b] = ["a", "b"].map((key) => layer.nameBoxes().find((box) => box.kind === "course" && box.key === key)!) as [ReturnType<RegionLayer["nameBoxes"]>[number], ReturnType<RegionLayer["nameBoxes"]>[number]];
  assert.ok(a.maxX <= b.minX, "they do not touch");
  assert.equal(a.minY, b.minY, "and both still stand at the top of their notes");
  const middle = (b.minX + b.maxX) / 2;
  assert.ok(middle > 420 && middle <= 510 && b.maxX <= 640, "the moved one is over its own notes, whole in the pane");

  // The corner under the graph's buttons is taken too: the name that stood there goes elsewhere.
  const buttons = { minX: 500, maxX: 640, minY: 0, maxY: 140 };
  layer.drawNames(ctx, { x: 0, y: 0, k: 1 }, { width: 640, height: 500, buttons }, "sans-serif", "#ffffff", places);
  const moved = layer.nameBoxes().find((box) => box.kind === "course" && box.key === "b")!;
  assert.ok(moved.maxX <= buttons.minX || moved.minY >= buttons.maxY);
});

test("where no place is free, a course's name covers a section's name before it covers another course's", () => {
  const heights = [{ y: 20, cost: 0 }, { y: 100, cost: 60 }];
  const at = { x: 100, width: 80, half: 10 };
  const wall = (y: number) => ({ minX: 0, maxX: 200, minY: y - 10, maxY: y + 10 });
  assert.deepEqual(placeCourseName(at, heights, { left: 0, right: 0 }, [], []), { x: 100, y: 20 }, "with nothing in the way it stands in its first place");
  assert.deepEqual(placeCourseName(at, heights, { left: 24, right: 24 }, [wall(20)], [wall(100)]), { x: 100, y: 100 });
});

test("a long course name fits the narrow graph and every line belongs to the same click target", () => {
  const courseName = "A long course name with a second part and a third part";
  const drawn: { text: string; x: number; y: number }[] = [];
  const ctx = {
    save() {}, restore() {}, strokeText() {},
    measureText: (text: string) => ({ width: text.length * 9 }),
    fillText: (text: string, x: number, y: number) => drawn.push({ text, x, y }),
  } as unknown as CanvasRenderingContext2D;
  const layer = new RegionLayer();
  const model = buildRegions([{ id: "a-1", subject: "x" }], { "a-1": [{ ...place("a", "Alpha"), courseName }] });
  layer.setRegions(model, ["#4f7fd8"]);
  layer.setDisplay(DEFAULT_SETTINGS, 40);
  layer.drawNames(ctx, { x: 0, y: 0, k: 1 }, { width: 360, height: 500 }, "sans-serif", "#ffffff", new Map([["a-1", { x: 90, y: 250 }]]));
  assert.ok(drawn.length > 1);
  assert.equal(drawn.map((line) => line.text).join(" "), courseName.toUpperCase());
  for (const { text, x, y } of drawn) {
    const half = ctx.measureText(text).width / 2;
    assert.ok(x >= half && x + half <= 360);
    assert.equal(layer.nameAt(x, y)?.key, "a");
  }
});

test("the names are found where they were drawn, a click on one gives its region's box, and they follow the settings", () => {
  const drawn: string[] = [];
  // A drawing surface that records the text it is asked to write; every number it is asked for is a width of seven pixels a letter.
  const ctx = { font: "", save() {}, restore() {}, measureText: (t: string) => ({ width: t.length * 7 }), strokeText() {}, fillText: (t: string) => void drawn.push(t) } as unknown as CanvasRenderingContext2D;
  const notes = ["a-1", "a-2", "a-3", "b-1", "b-2", "b-3"].map((id) => ({ id, subject: "x" }));
  const model = buildRegions(notes, {
    "a-1": [place("a", "Alpha")], "a-2": [place("a", "Alpha")], "a-3": [place("a", "Beta")],
    "b-1": [place("b", "Gamma")], "b-2": [place("b", "Gamma")], "b-3": [place("b", "Delta")],
  });
  const places = new Map(notes.map((n, i) => [n.id, { x: (i % 3) * 15 + (n.id.startsWith("b") ? 0 : 0), y: n.id.startsWith("a") ? 0 : 200 }]));
  const layer = new RegionLayer();
  layer.setRegions(model, ["#4f7fd8", "#d9822b"]);
  layer.setDisplay(DEFAULT_SETTINGS, 40);
  layer.measure([...places.values()]); // the notes are 15 apart: at this zoom, section names are what shows
  const camera = { x: 100, y: 50, k: 1 };
  layer.drawNames(ctx, camera, { width: 1000, height: 800 }, "sans-serif", "#ffffff", places);
  assert.ok(drawn.includes("A") && drawn.includes("B"), "course names are drawn in capitals");
  assert.ok(drawn.includes("Alpha") && drawn.includes("Gamma"), "section names are drawn");
  // The screen point of a section's name is inside the box the layer kept for it; pressing there gives the section.
  const alphaSpot = { x: ((places.get("a-1")?.x ?? 0) + (places.get("a-2")?.x ?? 0)) / 2 + camera.x, y: 0 + camera.y };
  const hit = layer.nameAt(alphaSpot.x, alphaSpot.y);
  assert.deepEqual(hit === null ? null : [hit.kind, hit.key], ["section", "a/Alpha"]);
  const box = layer.boundsOf({ kind: "section", key: "a/Alpha" }, places);
  assert.deepEqual(box, { minX: 0, maxX: 15, minY: 0, maxY: 0 });
  assert.deepEqual(layer.boundsOf({ kind: "course", key: "b" }, places), { minX: 0, maxX: 30, minY: 200, maxY: 200 });
  assert.equal(layer.nameAt(900, 700), null, "empty space is not a name");
  // Names off: nothing is drawn and nothing can be pressed. Zoomed so close that titles show: the section names have given way.
  drawn.length = 0;
  layer.setDisplay({ ...DEFAULT_SETTINGS, names: false }, 40);
  layer.drawNames(ctx, camera, { width: 1000, height: 800 }, "sans-serif", "#ffffff", places);
  assert.equal(drawn.length, 0);
  assert.equal(layer.nameAt(alphaSpot.x, alphaSpot.y), null);
  layer.setDisplay(DEFAULT_SETTINGS, 40);
  layer.drawNames(ctx, { ...camera, k: 5 }, { width: 1000, height: 800 }, "sans-serif", "#ffffff", places);
  assert.ok(!drawn.includes("Alpha"), "close up, the section's name is gone and the titles take over");
});

// ---- The large library ----

test("the large dummy library is the size the tuning needs: about 300 notes in three courses, shared notes, general notes, shells", () => {
  const library = largeLibrary();
  const graph = largeLibraryGraph(library);
  assert.ok(graph.graph.notes.length >= 290 && graph.graph.notes.length <= 320, `${graph.graph.notes.length} notes`);
  assert.equal(library.courses.length, 3);
  assert.ok(library.courses.every((c) => c.sections.length >= 5));
  assert.ok(Object.values(graph.placements).some((p) => p.length > 1), "a note two courses share");
  assert.ok(graph.graph.notes.some((n) => n.id.startsWith("lib-") && graph.placements[n.id] === undefined), "a general note no course holds");
  const shells = graph.graph.notes.filter((n) => n.shell === true).length;
  assert.ok(shells > 50 && shells < graph.graph.notes.length / 2, `${shells} shells`);
  assert.ok(graph.graph.kindOf.length > 10 && graph.graph.arguments.length > 3 && graph.graph.prerequisites.length > 300);
  const ids = new Set(graph.graph.notes.map((n) => n.id));
  assert.ok(graph.graph.prerequisites.every((l) => ids.has(l.from) && ids.has(l.to) && l.from !== l.to), "every link joins two notes of the library");
  // Most links stay inside a section.
  const model = buildRegions(graph.graph.notes, graph.placements);
  const inside = graph.graph.prerequisites.filter((l) => (model.sectionsOf.get(l.from) ?? []).some((k) => (model.sectionsOf.get(l.to) ?? []).includes(k))).length;
  assert.ok(inside / graph.graph.prerequisites.length > 0.6, `${inside} of ${graph.graph.prerequisites.length} prerequisites stay inside a section`);
});

test("the default layout gathers the large library into regions: the numbers the defaults were tuned to", () => {
  const before = scoreLayout(BEFORE_SETTINGS, false);
  const after = scoreLayout(DEFAULT_SETTINGS, true);
  const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
  console.log(`  large library, before regions: nearest section ${pct(before.nearestSection)}, nearest course ${pct(before.nearestCourse)}, in a foreign section ${pct(before.intrudingSection)}, in a foreign course ${pct(before.intrudingCourse)}`);
  console.log(`  large library, defaults:       nearest section ${pct(after.nearestSection)}, nearest course ${pct(after.nearestCourse)}, in a foreign section ${pct(after.intrudingSection)}, in a foreign course ${pct(after.intrudingCourse)}, section overlap ${pct(after.sectionOverlap)}`);
  // Nearly every note is nearest the middle of its own section and course ...
  assert.ok(after.nearestSection >= 0.95, `nearest section ${pct(after.nearestSection)}`);
  assert.ok(after.nearestCourse >= 0.97, `nearest course ${pct(after.nearestCourse)}`);
  // ... few lie inside another section's area, and the sections' areas overlap little.
  assert.ok(after.intrudingSection <= 0.12, `in a foreign section ${pct(after.intrudingSection)}`);
  assert.ok(after.intrudingCourse <= 0.05, `in a foreign course ${pct(after.intrudingCourse)}`);
  assert.ok(after.sectionOverlap <= 0.12, `section overlap ${pct(after.sectionOverlap)}`);
  // Without regions the same measure is far worse.
  assert.ok(before.nearestSection < 0.7 && before.intrudingSection > 0.5);
  assert.ok(after.width < 2000 && after.height < 2000, "regions do not scatter the graph");
});

test("the opening layout is the same each time and settles with no remembered places", () => {
  const library = largeLibraryGraph();
  const model = buildRegions(library.graph.notes, library.placements);
  const run = () => {
    const dots: GraphDot[] = library.graph.notes.map((n) => ({ id: n.id, kind: "note", label: n.title }));
    layOut(dots, [], new Map(), { forces: forcesOf(DEFAULT_SETTINGS), regions: model });
    return dots.map((d) => [d.x, d.y]);
  };
  assert.deepEqual(run(), run());
});

test("the sliders do something: no pull leaves the regions mixed, and a stronger pull gathers them", () => {
  const weak = scoreLayout({ ...DEFAULT_SETTINGS, sectionPull: 0, coursePull: 0, sectionSpacing: 0 }, true);
  const strong = scoreLayout(DEFAULT_SETTINGS, true);
  assert.ok(strong.nearestSection > weak.nearestSection + 0.1, `${strong.nearestSection} against ${weak.nearestSection}`);
  assert.ok(strong.intrudingSection < weak.intrudingSection);
});

// ---- Two courses that share many notes ----

/**
 * Two courses of 72 notes each, as an algorithms course and a data structures course might be: six sections of twelve, where the second
 * course's Trees, Hashing and Graphs share eight notes each with the first's, and its Heaps share four with the first's Sorting. A
 * third of the second course's notes are shared. Each section's notes are a chain of prerequisites, with a few links across sections.
 */
function overlapping(): { graph: NoteGraph; placements: Record<string, NotePlacement[]> } {
  const at = (course: string, section: string): NotePlacement => ({ course, courseName: course === "alg" ? "Algorithms" : "Data structures", courseOrder: course === "alg" ? 0 : 1, section });
  const graph: NoteGraph = { notes: [], prerequisites: [], arguments: [], kindOf: [] };
  const placements: Record<string, NotePlacement[]> = {};
  const add = (id: string, course: string, section: string): void => {
    if (placements[id] === undefined) graph.notes.push({ id, title: id, subject: course, term: id });
    (placements[id] ??= []).push(at(course, section));
  };
  const sectionIds = new Map<string, string[]>();
  for (const section of ["Sorting", "Graphs", "Dynamic programming", "Greedy", "Trees", "Hashing"]) {
    const ids = Array.from({ length: 12 }, (_, i) => `alg-${section}-${i}`);
    ids.forEach((id) => add(id, "alg", section));
    sectionIds.set(`alg/${section}`, ids);
  }
  const sharedFrom: Record<string, [string, number]> = { Trees: ["Trees", 8], Hashing: ["Hashing", 8], Graphs: ["Graphs", 8], Heaps: ["Sorting", 4] };
  for (const section of ["Arrays", "Linked lists", "Trees", "Hashing", "Graphs", "Heaps"]) {
    const [from, count] = sharedFrom[section] ?? ["", 0];
    const reused = (sectionIds.get(`alg/${from}`) ?? []).slice(0, count);
    const ids = [...reused, ...Array.from({ length: 12 - count }, (_, i) => `dat-${section}-${i}`)];
    ids.forEach((id) => add(id, "dat", section));
    sectionIds.set(`dat/${section}`, ids);
  }
  for (const ids of sectionIds.values()) for (let i = 1; i < ids.length; i++) graph.prerequisites.push({ from: ids[i - 1] as string, to: ids[i] as string });
  graph.prerequisites.push({ from: "dat-Arrays-0", to: "alg-Sorting-5" }, { from: "alg-Trees-11", to: "alg-Dynamic programming-0" }, { from: "dat-Linked lists-3", to: "alg-Hashing-2" });
  graph.kindOf.push({ child: "dat-Heaps-0", parent: "alg-Trees-0" }, { child: "alg-Greedy-1", parent: "alg-Graphs-9" });
  graph.arguments.push({ id: "dat-Heaps-1#0", conclusion: "dat-Heaps-1", premises: ["alg-Sorting-0", "alg-Greedy-0"], basis: "" });
  return { graph, placements };
}

test("a course's own graph holds only its notes, each in its section of that course, and only the links between them", () => {
  const { graph, placements } = overlapping();
  const shared = sharedNotes(placements);
  assert.equal(shared.size, 28);
  const model = courseRegions(graph.notes, placements, "dat");
  assert.equal(model.courses.length, 1);
  assert.equal(model.sections.length, 6);
  const members = new Set(model.sections.flatMap((s) => s.members));
  assert.equal(members.size, 72);
  assert.ok([...members].every((id) => id.startsWith("dat-") || shared.has(id)), "no note of the other course alone");
  // A shared note sits in this course's section only, so nothing pulls it toward the other course.
  assert.deepEqual(model.sectionsOf.get("alg-Trees-0"), ["dat/Trees"]);
  assert.deepEqual(model.coursesOf.get("alg-Trees-0"), ["dat"]);

  const own = graphOfNotes(graph, members);
  assert.equal(own.notes.length, 72);
  assert.ok(own.prerequisites.every((l) => members.has(l.from) && members.has(l.to)));
  assert.ok(own.prerequisites.some((l) => l.from === "alg-Trees-0"), "a link between two shared notes stays");
  assert.ok(!own.prerequisites.some((l) => l.to === "alg-Sorting-5" && l.from === "dat-Arrays-0"), "a link to the other course's note goes");
  assert.deepEqual(own.kindOf, [{ child: "dat-Heaps-0", parent: "alg-Trees-0" }]);
  // An argument keeps the premises the course holds.
  assert.deepEqual(own.arguments.map((a) => a.premises), [["alg-Sorting-0"]]);
});

test("a course's own graph is laid out by its sections even when a third of its notes are shared with another course", () => {
  const { graph, placements } = overlapping();
  const model = courseRegions(graph.notes, placements, "dat");
  const members = new Set(model.sections.flatMap((s) => s.members));
  const drawn = drawnGraphOf(graphOfNotes(graph, members));
  const dots: GraphDot[] = drawn.dots.map((d) => ({ ...d }));
  layOut(dots, drawn.lines, new Map(), { forces: forcesOf(DEFAULT_SETTINGS), regions: model });
  const places = new Map(dots.filter((d) => d.kind === "note").map((d) => [d.id, { x: d.x as number, y: d.y as number }] as const));
  const sections = grouping(areasOf(model.sections, places), model.sectionsOf, places);
  assert.ok(sections.nearest >= 0.95, `${(sections.nearest * 100).toFixed(0)}% of notes nearest their own section`);

  // On every course, a shared note sits between its two sections; the course's own notes still gather by section.
  const whole = buildRegions(graph.notes, placements);
  const all = drawnGraphOf(graph);
  const wholeDots: GraphDot[] = all.dots.map((d) => ({ ...d }));
  layOut(wholeDots, all.lines, new Map(), { forces: forcesOf(DEFAULT_SETTINGS), regions: whole });
  const wholePlaces = new Map(wholeDots.filter((d) => d.kind === "note").map((d) => [d.id, { x: d.x as number, y: d.y as number }] as const));
  const lone = new Map([...whole.sectionsOf].filter(([id]) => !sharedNotes(placements).has(id)));
  const wholeScore = grouping(areasOf(whole.sections, wholePlaces), lone, wholePlaces);
  assert.ok(wholeScore.nearest >= 0.9, `${(wholeScore.nearest * 100).toFixed(0)}% of unshared notes nearest their own section on every course`);
});

test("a region is shaded and named by its own notes: shared notes are left out, unless the region has fewer than two of its own", () => {
  const { graph, placements } = overlapping();
  const model = buildRegions(graph.notes, placements);
  const core = coreMembers(model);
  assert.deepEqual(core.sections.get("dat/Trees"), ["dat-Trees-0", "dat-Trees-1", "dat-Trees-2", "dat-Trees-3"]);
  assert.equal(core.sections.get("alg/Trees")?.length, 4);
  assert.equal(core.sections.get("alg/Greedy")?.length, 12, "a section with no shared note keeps all of them");
  assert.equal(core.courses.get("dat")?.length, 44);
  // A section whose notes are all shared still has its notes to be shaded by.
  const allShared = buildRegions(
    [{ id: "x1", subject: "A" }, { id: "x2", subject: "A" }],
    { x1: [place("a", "One"), place("b", "Two")], x2: [place("a", "One"), place("b", "Two")] },
  );
  assert.deepEqual(coreMembers(allShared).sections.get("a/One"), ["x1", "x2"]);
});
