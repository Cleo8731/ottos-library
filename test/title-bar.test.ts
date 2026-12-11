import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement, type ComponentType } from "react";
import { TITLE_BAR_HEIGHT, isWindowAction } from "../src/shared/title-bar.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let WindowButtons: ComponentType;
const g = globalThis as unknown as { window?: unknown };

before(async () => {
  r = await startRenderer();
  WindowButtons = (await r.load<{ WindowButtons: ComponentType }>("src/renderer/WindowButtons.tsx")).WindowButtons;
});
// The buttons are for Windows, where the window has no title bar of its own; the test page says it is Windows.
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
after(async () => {
  delete g.window;
  if (realNavigator !== undefined) Object.defineProperty(globalThis, "navigator", realNavigator);
  await r.close();
});

test("the main process takes only the three window actions from the page's buttons", () => {
  assert.ok(isWindowAction("minimise") && isWindowAction("maximise") && isWindowAction("close"));
  assert.ok(!isWindowAction("quit") && !isWindowAction(null) && !isWindowAction({ action: "close" }));
});

test("the window hides its own title bar, and the page has the strip that drags it and its own three buttons", () => {
  const main = readFileSync("src/main/index.ts", "utf8");
  assert.match(main, /titleBarStyle: "hidden"/);
  // Windows' own buttons over the page cannot be styled by it and showed no shade under the mouse.
  assert.doesNotMatch(main, /titleBarOverlay:/);
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.match(css, /\.title-strip \{[^}]*app-region: drag/);
  assert.match(css, /\.window-buttons \{[^}]*app-region: no-drag/);
  assert.match(css, /\.window-button:hover \{\s*background:/);
  // The page starts under the strip; the side bar and the strip's own left buttons do not, and neither does a window over the
  // app, which stands in the middle of the whole window.
  assert.match(css, /\.app > :not\(\.sidebar, \.frame-buttons, dialog\) \{\s*margin-top: var\(--title-bar-h\)/);
  assert.match(css, /\.frame-buttons \{[^}]*position: fixed;[^}]*top: 0;[^}]*app-region: no-drag/);
  // Chromium ignores the ::-webkit-scrollbar rules (and draws arrows past the panel's corners) once either standard property is set.
  assert.doesNotMatch(css, /scrollbar-(width|color):/);
  const page = readFileSync("src/renderer/index.html", "utf8");
  assert.ok(page.includes('class="title-strip"') && page.includes('id="window-buttons"'));
  assert.equal(TITLE_BAR_HEIGHT, 36);
});

test("the three buttons are Minimise, Maximise and Close; a page without the app's bridge draws none", () => {
  assert.equal(r.html(createElement(WindowButtons)), "");
  g.window = { otto: { windowAction: () => undefined, onWindowMaximised: () => () => undefined } };
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }, configurable: true });
  const html = r.html(createElement(WindowButtons));
  assert.deepEqual([...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]), ["Minimise", "Maximise", "Close"]);
  assert.match(html, /class="window-button is-close"/);
});
