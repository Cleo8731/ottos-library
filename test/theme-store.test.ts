import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { applyScheme, applyTheme, loadScheme, loadTheme, saveScheme, saveTheme } from "../src/renderer/theme-store.ts";

// The store only needs a window with a local storage, an event target, Windows' light or dark (matchMedia) and the bridge to the
// main process, and a document with a root element; these stand in for them.
interface Fakes {
  stored: Map<string, string>;
  events: string[];
  root: { dataset: Record<string, string> };
  windowsDark: boolean;
  /** What the main process was told, in order. */
  told: string[];
  /** Tells the page that Windows' setting changed, as Windows would. */
  windowsChanged: () => void;
}
let fakes: Fakes;
const g = globalThis as unknown as { window?: unknown; document?: unknown };

beforeEach(() => {
  fakes = { stored: new Map(), events: [], root: { dataset: {} }, windowsDark: false, told: [], windowsChanged: () => undefined };
  g.window = {
    localStorage: { getItem: (k: string) => fakes.stored.get(k) ?? null, setItem: (k: string, v: string) => void fakes.stored.set(k, v) },
    dispatchEvent: (e: Event) => void fakes.events.push(`${e.type}:${String((e as CustomEvent).detail)}`),
    matchMedia: (query: string) => ({
      get matches() {
        return query === "(prefers-color-scheme: dark)" && fakes.windowsDark;
      },
      addEventListener: (_type: string, listener: () => void) => {
        fakes.windowsChanged = listener;
      },
    }),
    otto: { windowScheme: (choice: string) => void fakes.told.push(choice) },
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

test("a chosen theme applies at once and tells the graph; Glass Workbench, set aside now, stays stored but the next start wears Reading Room", () => {
  saveTheme("workbench");
  assert.equal(fakes.root.dataset["theme"], "workbench");
  assert.deepEqual(fakes.events, ["otto-theme-changed:workbench"]);
  assert.equal(fakes.stored.get("otto.theme"), "workbench");
  assert.equal(loadTheme(), "reading-room");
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

test("with nothing stored the app follows Windows: dark when Windows is dark, and the main process is told to follow it too", () => {
  fakes.windowsDark = true;
  assert.equal(loadScheme(), "system");
  assert.equal(applyScheme(loadScheme()), "dark");
  assert.equal(fakes.root.dataset["scheme"], "dark");
  assert.deepEqual(fakes.told, ["system"]);
});

test("following Windows, the app changes when Windows does, and tells the graph and the figures to draw again", () => {
  applyTheme("workbench");
  applyScheme("system");
  assert.equal(fakes.root.dataset["scheme"], "light");
  fakes.events.length = 0;
  fakes.windowsDark = true;
  fakes.windowsChanged();
  assert.equal(fakes.root.dataset["scheme"], "dark");
  assert.deepEqual(fakes.events, ["otto-theme-changed:workbench"]);
});

test("choosing Dark draws dark at once, is remembered, and holds when Windows changes", () => {
  applyScheme("system");
  saveScheme("dark");
  assert.equal(fakes.root.dataset["scheme"], "dark");
  assert.equal(fakes.stored.get("otto.scheme"), "dark");
  assert.equal(loadScheme(), "dark");
  assert.deepEqual(fakes.told, ["system", "dark"]);
  fakes.windowsDark = true;
  fakes.windowsChanged();
  fakes.windowsDark = false;
  fakes.windowsChanged();
  assert.equal(fakes.root.dataset["scheme"], "dark");
});

test("a stored value that is not a choice falls back to Same as Windows", () => {
  fakes.stored.set("otto.scheme", "reading-room");
  assert.equal(loadScheme(), "system");
});
