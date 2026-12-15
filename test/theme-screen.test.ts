import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let ThemeScreen: ComponentType<Record<string, unknown>>;

before(async () => {
  r = await startRenderer();
  ThemeScreen = (await r.load<{ ThemeScreen: typeof ThemeScreen }>("src/renderer/theme/ThemeScreen.tsx")).ThemeScreen;
});
after(async () => {
  await r.close();
});

const radios = (html: string, name: string): string[] =>
  [...html.matchAll(new RegExp(`<input type="radio" name="${name}"([^>]*)/>`, "g"))].map((m) => `${/value="([^"]*)"/.exec(m[1] ?? "")?.[1]}${m[1]?.includes("checked") === true ? ":checked" : ""}`);

test("the Theme page has the title Theme, with the page's mark, over the themes, and two more sections, Light or dark and Size", () => {
  const html = r.html(createElement(ThemeScreen));
  assert.match(html, /<h1 class="mode-title"><span class="mode-tile large" data-mode="theme" aria-hidden="true"><svg[^>]*>.*?<\/svg><\/span><span class="mode-title-words">Theme<\/span><\/h1>/);
  const headings = [...html.matchAll(/<h2 class="tray-head">([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(headings, ["Light or dark", "Size"]);
});

test("the Light or dark section offers Same as Windows, Light and Dark with Same as Windows chosen when nothing is stored, and no line under any", () => {
  const html = r.html(createElement(ThemeScreen));
  assert.deepEqual(radios(html, "scheme"), ["system:checked", "light", "dark"]);
  const section = /<section class="tray-section" aria-label="Light or dark">([\s\S]*?)<\/section>/.exec(html)?.[1] ?? "";
  assert.deepEqual([...section.matchAll(/class="theme-choice-name">([^<]*)</g)].map((m) => m[1]), ["Same as Windows", "Light", "Dark"]);
  assert.ok(!section.includes("theme-choice-blurb"));
});

test("the Theme section offers the two themes with Reading Room chosen when nothing is stored", () => {
  const html = r.html(createElement(ThemeScreen));
  assert.deepEqual(radios(html, "theme"), ["reading-room:checked", "workbench"]);
  assert.match(html, /Glass Workbench/);
  assert.match(html, /Reading Room/);
});

test("the Size section offers Small, Default and Large with Default chosen when nothing is stored", () => {
  const html = r.html(createElement(ThemeScreen));
  assert.deepEqual(radios(html, "size"), ["small", "default:checked", "large"]);
  for (const text of ["Small", "Default", "Large", "Smaller text and spacing", "The theme&#x27;s own sizes", "easier to read from further away"]) assert.ok(html.includes(text), text);
});

test("the Theme page has no menus: every choice is a round button", () => {
  assert.ok(!r.html(createElement(ThemeScreen)).includes("<select"));
});
