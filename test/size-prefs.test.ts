import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DEFAULT_SIZE, SIZES, SIZE_ORDER, measureCss, parseSize } from "../src/renderer/size-prefs.ts";
import { applySize, loadSize, saveSize } from "../src/renderer/size-store.ts";

test("there are three sizes, Small, Default and Large, and Default is the default", () => {
  assert.deepEqual([...SIZE_ORDER], ["small", "default", "large"]);
  assert.deepEqual(SIZE_ORDER.map((s) => SIZES[s].label), ["Small", "Default", "Large"]);
  assert.equal(DEFAULT_SIZE, "default");
});

test("Default is the theme's own size, and Small and Large zoom the whole page down and up with a line width each", () => {
  assert.equal(SIZES.default.zoom, 1);
  assert.ok(SIZES.small.zoom < 1 && SIZES.large.zoom > 1);
  // Every zoom is one Electron accepts (above zero) and every width is a number of characters to build a column from.
  for (const s of SIZE_ORDER) {
    assert.ok(SIZES[s].zoom > 0, s);
    assert.ok(Number.isInteger(SIZES[s].measure) && SIZES[s].measure > 0, s);
  }
  assert.deepEqual(SIZE_ORDER.map((s) => measureCss(s)), SIZE_ORDER.map((s) => `${SIZES[s].measure}ch`));
});

test("every size reads back as itself and anything else is Default", () => {
  for (const s of SIZE_ORDER) assert.equal(parseSize(s), s);
  for (const stored of [null, undefined, "", " ", "Small", "huge", "1.15", "constructor", "0"]) assert.equal(parseSize(stored), "default", String(stored));
});

/** Runs `fn` with a stand-in page: local storage, the root element's style and the preload's zoom call. */
function withPage(fn: (page: { items: Map<string, string>; vars: Map<string, string>; zooms: number[] }) => void, stored?: string): void {
  const items = new Map<string, string>(stored === undefined ? [] : [["otto.size", stored]]);
  const vars = new Map<string, string>();
  const zooms: number[] = [];
  const host = globalThis as unknown as { window?: unknown; document?: unknown };
  const before = { window: host.window, document: host.document };
  host.window = {
    localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) },
    otto: { setPageZoom: (z: number) => void zooms.push(z) },
  };
  host.document = { documentElement: { style: { setProperty: (k: string, v: string) => void vars.set(k, v) } } };
  try {
    fn({ items, vars, zooms });
  } finally {
    host.window = before.window;
    host.document = before.document;
  }
}

test("with nothing stored the size loads as Default; a stored size loads back; an unknown one is Default", () => {
  withPage(() => assert.equal(loadSize(), "default"));
  withPage(() => assert.equal(loadSize(), "large"), "large");
  withPage(() => assert.equal(loadSize(), "default"), "gigantic");
});

test("applying a size zooms the page and sets the reading column's width", () => {
  withPage(({ vars, zooms }) => {
    applySize("small");
    applySize("large");
    assert.deepEqual(zooms, [SIZES.small.zoom, SIZES.large.zoom]);
    assert.equal(vars.get("--read-measure"), `${SIZES.large.measure}ch`);
  });
});

test("saving a size stores it under otto.size and applies it at once", () => {
  withPage(({ items, vars, zooms }) => {
    saveSize("large");
    assert.equal(items.get("otto.size"), "large");
    assert.deepEqual(zooms, [SIZES.large.zoom]);
    assert.equal(vars.get("--read-measure"), `${SIZES.large.measure}ch`);
  });
});

test("a page without the preload (no window.otto) still takes the width and does not fail", () => {
  const host = globalThis as unknown as { window?: unknown; document?: unknown };
  const before = { window: host.window, document: host.document };
  const vars = new Map<string, string>();
  host.window = {};
  host.document = { documentElement: { style: { setProperty: (k: string, v: string) => void vars.set(k, v) } } };
  try {
    applySize("default");
    assert.equal(vars.get("--read-measure"), "70ch");
  } finally {
    host.window = before.window;
    host.document = before.document;
  }
});

test("the stylesheet reads the reading font and size from the theme alone, and each theme names them", async () => {
  const css = await readFile(new URL("../src/renderer/styles.css", import.meta.url), "utf8");
  assert.ok(css.includes("--read-font: var(--theme-read-font);"));
  assert.ok(css.includes("--read-size: var(--theme-read-size);"));
  assert.equal(css.match(/--theme-read-font:/g)?.length, 2);
  assert.equal(css.match(/--theme-read-size:/g)?.length, 2);
});
