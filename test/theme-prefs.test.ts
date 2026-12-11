import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DEFAULT_THEME, THEMES, THEME_ORDER, parseTheme } from "../src/renderer/theme-prefs.ts";

test("there are two themes, named as the user knows them, and Reading Room is the default and the first offered", () => {
  assert.deepEqual(THEME_ORDER.map((t) => THEMES[t].label), ["Reading Room", "Glass Workbench"]);
  assert.equal(DEFAULT_THEME, "reading-room");
});

test("every theme reads back as itself and anything else is Reading Room", () => {
  for (const t of THEME_ORDER) assert.equal(parseTheme(t), t);
  for (const stored of [null, undefined, "", "dark", "Glass Workbench", "reading room", "constructor"]) assert.equal(parseTheme(stored), "reading-room");
});

test("the stylesheet has a block of values for each theme, Glass Workbench also being the one with no attribute", async () => {
  const css = await readFile(new URL("../src/renderer/styles.css", import.meta.url), "utf8");
  assert.ok(css.includes(':root[data-theme="workbench"]'));
  assert.ok(css.includes(':root[data-theme="reading-room"]'));
  assert.ok(/:root,\s*:root\[data-theme="workbench"\]/.test(css));
});

test("both themes are light: no stylesheet reads Windows' dark setting for colour", async () => {
  const { readdir } = await import("node:fs/promises");
  const root = new URL("../src/renderer/", import.meta.url);
  const files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith(".css"));
  assert.ok(files.length > 10);
  for (const f of files) assert.ok(!(await readFile(new URL(f, root), "utf8")).includes("prefers-color-scheme"), f);
  assert.ok((await readFile(new URL("styles.css", root), "utf8")).includes("color-scheme: light;"));
});
