import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { applyTheme, loadTheme, saveTheme } from "../src/renderer/theme-store.ts";

// The store only needs a window with a local storage and an event target, and a document with a root element; these stand in for them.
interface Fakes {
  stored: Map<string, string>;
  events: string[];
  root: { dataset: Record<string, string> };
}
let fakes: Fakes;
const g = globalThis as unknown as { window?: unknown; document?: unknown };

beforeEach(() => {
  fakes = { stored: new Map(), events: [], root: { dataset: {} } };
  g.window = {
    localStorage: { getItem: (k: string) => fakes.stored.get(k) ?? null, setItem: (k: string, v: string) => void fakes.stored.set(k, v) },
    dispatchEvent: (e: Event) => void fakes.events.push(`${e.type}:${String((e as CustomEvent).detail)}`),
  };
  g.document = { documentElement: fakes.root };
});
afterEach(() => {
  delete g.window;
  delete g.document;
});

test("a study folder with nothing stored wears Reading Room", () => {
  assert.equal(loadTheme(), "reading-room");
  applyTheme(loadTheme());
  assert.equal(fakes.root.dataset["theme"], "reading-room");
});

test("choosing Glass Workbench applies it at once, tells the graph, and is remembered for the next start", () => {
  saveTheme("workbench");
  assert.equal(fakes.root.dataset["theme"], "workbench");
  assert.deepEqual(fakes.events, ["otto-theme-changed:workbench"]);
  assert.equal(fakes.stored.get("otto.theme"), "workbench");
  assert.equal(loadTheme(), "workbench");
});

test("a stored value that is not a theme falls back to Reading Room", () => {
  fakes.stored.set("otto.theme", "dark");
  assert.equal(loadTheme(), "reading-room");
});

test("a storage that refuses to read or write does not stop the switch: it applies for this window only", () => {
  g.window = {
    localStorage: {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    },
    dispatchEvent: () => true,
  };
  assert.equal(loadTheme(), "reading-room");
  saveTheme("workbench");
  assert.equal(fakes.root.dataset["theme"], "workbench");
});
