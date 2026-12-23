import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DEFAULT_SCHEME, DEFAULT_THEME, OFFERED_THEMES, SCHEMES, SCHEME_ORDER, THEMES, THEME_ORDER, parseScheme, parseTheme, schemeFor } from "../src/renderer/theme-prefs.ts";

test("there are two themes, named as the user knows them; Reading Room is the default and the only one offered now", () => {
  assert.deepEqual(THEME_ORDER.map((t) => THEMES[t].label), ["Reading Room", "Glass Workbench"]);
  assert.equal(DEFAULT_THEME, "reading-room");
  assert.deepEqual(OFFERED_THEMES, ["reading-room"]);
});

test("an offered theme reads back as itself; anything else, Glass Workbench included while it is set aside, is Reading Room", () => {
  for (const t of OFFERED_THEMES) assert.equal(parseTheme(t), t);
  for (const stored of [null, undefined, "", "workbench", "dark", "Glass Workbench", "reading room", "constructor"]) assert.equal(parseTheme(stored), "reading-room");
});

test("the stylesheet has a block of values for each theme, Glass Workbench also being the one with no attribute", async () => {
  const css = await readFile(new URL("../src/renderer/styles.css", import.meta.url), "utf8");
  assert.ok(css.includes(':root[data-theme="workbench"]'));
  assert.ok(css.includes(':root[data-theme="reading-room"]'));
  assert.ok(/:root,\s*:root\[data-theme="workbench"\]/.test(css));
});

test("each theme has a dark block, and no stylesheet asks Windows by a media rule: the page decides, so the user's choice wins", async () => {
  const { readdir } = await import("node:fs/promises");
  const root = new URL("../src/renderer/", import.meta.url);
  const files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith(".css"));
  assert.ok(files.length > 10);
  for (const f of files) assert.ok(!(await readFile(new URL(f, root), "utf8")).includes("prefers-color-scheme"), f);
  const css = await readFile(new URL("styles.css", root), "utf8");
  assert.ok(css.includes("color-scheme: light;"));
  for (const theme of THEME_ORDER) {
    const at = css.indexOf(`:root[data-theme="${theme}"][data-scheme="dark"] {`);
    assert.notEqual(at, -1, theme);
    assert.ok(css.slice(at, css.indexOf("\n}", at)).includes("color-scheme: dark;"), theme);
  }
});

test("light or dark: Same as Windows, Light and Dark, in that order, with Same as Windows the default", () => {
  assert.deepEqual(SCHEME_ORDER.map((s) => SCHEMES[s].label), ["Same as Windows", "Light", "Dark"]);
  assert.equal(DEFAULT_SCHEME, "system");
  for (const s of SCHEME_ORDER) assert.equal(parseScheme(s), s);
  for (const stored of [null, undefined, "", "workbench", "Dark", "auto"]) assert.equal(parseScheme(stored), "system");
});

test("Same as Windows draws what Windows is set to; Light and Dark draw themselves whatever Windows is set to", () => {
  assert.equal(schemeFor("system", true), "dark");
  assert.equal(schemeFor("system", false), "light");
  for (const windowsDark of [true, false]) {
    assert.equal(schemeFor("light", windowsDark), "light");
    assert.equal(schemeFor("dark", windowsDark), "dark");
  }
});
