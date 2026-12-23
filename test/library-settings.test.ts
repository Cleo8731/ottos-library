// The Library's settings window scrolls as one: its tabs and the course's name go up with the settings, so in a small window their height
// is the settings' (the user, 2026-12-22). Each course and the Graph tab still open where they were left (SettingsWindow.tsx).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ComponentType } from "react";
import { startRenderer, type Renderer } from "./helpers/render.ts";

const css = (file: string): string => readFileSync(join(import.meta.dirname, "../src/renderer", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

let r: Renderer;
let LibrarySettings: ComponentType;
let lasting: { setLasting: <T>(key: string, next: T, initial: T) => void };

before(async () => {
  r = await startRenderer();
  LibrarySettings = (await r.load<{ LibrarySettings: ComponentType }>("src/renderer/library/LibrarySettings.tsx")).LibrarySettings;
  lasting = await r.load<typeof lasting>("src/renderer/lasting.ts");
});
after(async () => {
  await r.close();
});

test("nothing inside the Library's settings scrolls by itself, on either tab", () => {
  const sheets = css("courses/courses.css") + css("library/library.css") + css("settings/settings.css");
  const scrolls = [...sheets.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /overflow(-y)?: [^;]*(auto|scroll)/.test(m[2] ?? "")).map((m) => (m[1] ?? "").trim());
  for (const tab of ["graph", "courses"] as const) {
    lasting.setLasting("library/settings-at", { tab, course: null }, { tab: "courses", course: null });
    const html = r.html(createElement(LibrarySettings));
    assert.match(html, /^<div class="settings-tabs"/, "the tabs are the first thing of what scrolls");
    for (const [, names] of html.matchAll(/class="([^"]+)"/g)) {
      for (const name of (names ?? "").split(" ")) assert.ok(!scrolls.some((s) => new RegExp(`\\.${name}(?![\\w-])[^ ]*$`).test(s)), `${tab}: .${name}`);
    }
  }
  assert.ok(!scrolls.some((s) => /course-settings|library-settings/.test(s)));
});

test("the table's head stays at the window's edge, up in the margin the settings scroll through", () => {
  assert.match(css("courses/courses.css"), /\.studied-box \{\s*--plan-bar-h: calc\(-1 \* var\(--s4\)\);/);
  assert.match(css("settings-window.css"), /\.settings-window-body \{[^}]*padding: var\(--s4\);[^}]*overflow-y: auto;/);
});
