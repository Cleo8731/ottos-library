// The graph's settings (M36.2): every stored value is read through the sanitizer, the sliders' defaults sit on their own steps, and
// Reset puts the defaults back and keeps them.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, DISPLAY_FIELDS, FORCE_FIELDS, forcesOf, parseSettings, sameForces, sanitizeSettings, type GraphSettings } from "../src/renderer/library/graph/graph-settings.ts";
import { GRAPH_SETTINGS_CHANGED, loadGraphSettings, resetGraphSettings, saveGraphSettings } from "../src/renderer/library/graph/graph-settings-store.ts";

const FIELDS = [...FORCE_FIELDS, ...DISPLAY_FIELDS];

test("every slider's default is on one of its steps, inside its range, and every slider has words for the user", () => {
  for (const f of FIELDS) {
    const value = DEFAULT_SETTINGS[f.key];
    assert.ok(value >= f.min && value <= f.max, `${f.key} is in range`);
    assert.ok(Math.abs((value - f.min) / f.step - Math.round((value - f.min) / f.step)) < 1e-9, `${f.key} sits on a step`);
    assert.ok(f.label.length > 0 && f.hint.length > 20, `${f.key} has a label and a hint`);
  }
  assert.deepEqual(sanitizeSettings(DEFAULT_SETTINGS), DEFAULT_SETTINGS);
  // The force ranges are the swept ones of an earlier study app: nothing past them explodes or never settles.
  const range = (key: string) => FORCE_FIELDS.find((f) => f.key === key)!;
  assert.deepEqual([range("repulsion").min, range("repulsion").max], [120, 480]);
  assert.equal(range("linkStrength").max, 4);
  assert.ok(range("friction").min >= 0.1);
});

test("the sanitizer holds numbers to their range and steps and replaces anything unusable with the default", () => {
  const messy = sanitizeSettings({ repulsion: 10_000, linkDistance: -5, linkStrength: "strong", sectionPull: 0.3333, coursePull: NaN, friction: 0, shading: "yes", names: false, titleSpacing: 47 });
  assert.equal(messy.repulsion, 480, "too high: the top of the slider");
  assert.equal(messy.linkDistance, 10, "too low: the bottom of the slider");
  assert.equal(messy.linkStrength, DEFAULT_SETTINGS.linkStrength, "text: the default");
  assert.equal(messy.sectionPull, 0.33, "snapped to a step of 0.01, with no 0.33000000000000002");
  assert.equal(messy.coursePull, DEFAULT_SETTINGS.coursePull, "not a number: the default");
  assert.equal(messy.friction, 0.1, "no friction never settles, so the floor holds");
  assert.equal(messy.shading, DEFAULT_SETTINGS.shading, "not a boolean: the default");
  assert.equal(messy.names, false, "a real boolean is kept");
  assert.equal(messy.titleSpacing, 45, "47 snaps to the step of 5");
  for (const raw of [null, undefined, 7, "text", [], {}]) assert.deepEqual(sanitizeSettings(raw), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings("{not json"), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
});

test("forces are told apart from display settings, so a display change does not move the layout", () => {
  const changedDisplay = { ...DEFAULT_SETTINGS, shading: false, shadingStrength: 0.8, titleSpacing: 90 };
  assert.ok(sameForces(forcesOf(changedDisplay), forcesOf(DEFAULT_SETTINGS)));
  assert.ok(!sameForces(forcesOf({ ...DEFAULT_SETTINGS, repulsion: 300 }), forcesOf(DEFAULT_SETTINGS)));
});

// The store only needs a window with a local storage and events; this stands in for it, and keeps what each change sent.
let stored: Map<string, string>;
let sent: GraphSettings[];
const g = globalThis as unknown as { window?: unknown };
const dispatchEvent = (e: Event): boolean => {
  if (e.type === GRAPH_SETTINGS_CHANGED) sent.push((e as CustomEvent<GraphSettings>).detail);
  return true;
};
beforeEach(() => {
  stored = new Map();
  sent = [];
  g.window = { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) }, dispatchEvent };
});
afterEach(() => {
  delete g.window;
});

test("settings are kept for the next start, and Reset puts the defaults back and keeps them", () => {
  assert.deepEqual(loadGraphSettings(), DEFAULT_SETTINGS, "nothing stored: the defaults");
  const kept = saveGraphSettings({ ...DEFAULT_SETTINGS, repulsion: 300, sectionPull: 0.7, shading: false });
  assert.equal(kept.repulsion, 300);
  assert.deepEqual(loadGraphSettings(), kept);
  assert.equal(loadGraphSettings().shading, false);
  assert.deepEqual(sent, [kept], "an open graph is told of the change");
  assert.deepEqual(resetGraphSettings(), DEFAULT_SETTINGS);
  assert.deepEqual(loadGraphSettings(), DEFAULT_SETTINGS, "the reset is what the next start reads");
});

test("what is stored is read through the sanitizer, and a storage that refuses does not stop the graph", () => {
  stored.set("otto.graph-settings", JSON.stringify({ repulsion: 99999, friction: "fast" }));
  const loaded = loadGraphSettings();
  assert.equal(loaded.repulsion, 480);
  assert.equal(loaded.friction, DEFAULT_SETTINGS.friction);
  g.window = {
    localStorage: {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    },
    dispatchEvent,
  };
  assert.deepEqual(loadGraphSettings(), DEFAULT_SETTINGS);
  assert.equal(saveGraphSettings({ ...DEFAULT_SETTINGS, repulsion: 200 }).repulsion, 200, "the choice still holds for this window");
});
