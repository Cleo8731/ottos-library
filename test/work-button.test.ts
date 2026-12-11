// The button that starts a model's work (milestone 4, M3), rendered with no model: at rest it reads like any button, while it works it
// shows the spinner and what is happening and cannot be pressed, each face takes its own width, and a failure stands directly under its
// button with Try again. The tick (600 ms after the work ends) is checked in the window itself, from the screenshots; this checks the
// markup the window is given.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { createElement, type ReactElement } from "react";
import { startRenderer, type Renderer } from "./helpers/render.ts";

type Component<P> = (props: P) => ReactElement;

let r: Renderer;
let WorkButton: Component<{ working: boolean; workingLabel: string; doneLabel?: string; className?: string; children: string }>;
let WorkError: Component<{ children: string; onRetry?: () => void }>;

before(async () => {
  r = await startRenderer();
  const mod = await r.load<{ WorkButton: typeof WorkButton; WorkError: typeof WorkError }>("src/renderer/WorkButton.tsx");
  WorkButton = mod.WorkButton;
  WorkError = mod.WorkError;
});
after(async () => {
  await r.close();
});

test("at rest the button is its label and can be pressed", () => {
  const html = r.html(createElement(WorkButton, { working: false, workingLabel: "Writing a hint…", className: "primary", children: "Ask for a hint" }));
  assert.match(html, /<button type="button" class="work-button primary" data-state="rest"/);
  assert.match(html, />Ask for a hint<\/button>/);
  assert.doesNotMatch(html, /disabled|work-spinner/);
});

test("while it works it shows the spinner and what is happening, is switched off, and says it is busy", () => {
  const html = r.html(createElement(WorkButton, { working: true, workingLabel: "Writing a hint…", className: "primary", children: "Ask for a hint" }));
  assert.match(html, /data-state="working"/);
  assert.match(html, /disabled=""/, "it cannot be pressed twice");
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /<span class="work-spinner" aria-hidden="true"><\/span>Writing a hint…/);
  assert.doesNotMatch(html, />Ask for a hint</, "only the face that shows is in the page");
});

test("at rest the button holds only its own label, so a long working label never widens it", () => {
  const html = r.html(createElement(WorkButton, { working: false, workingLabel: "Opening the conversation…", doneLabel: "Opened", children: "Find what went wrong" }));
  assert.doesNotMatch(html, /data-working|data-done|Opening the conversation|Opened/);
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.doesNotMatch(css, /\.work-button::(before|after)/);
});

test("under reduced motion the spinner does not turn", () => {
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.work-spinner\s*\{\s*animation: none;/);
});

test("a failure stands in one line with its Try again, and without one when nothing can be retried", () => {
  const withRetry = r.html(createElement(WorkError, { onRetry: () => undefined, children: "The judge could not be reached." }));
  assert.match(withRetry, /<span class="work-error" role="alert"><span>The judge could not be reached\.<\/span><button type="button" class="quiet small">Try again<\/button><\/span>/);
  const without = r.html(createElement(WorkError, { children: "The judge could not be reached." }));
  assert.doesNotMatch(without, /<button/);
});
