import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import type { UpdateView } from "../src/shared/updates.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let renderer: Renderer;
let updateStatus: (view: UpdateView) => string | null;
let UpdateWindow: ComponentType<{ view: UpdateView; onClose: () => void }>;
let UpdateStartScreen: ComponentType<{ view: UpdateView }>;

before(async () => {
  renderer = await startRenderer();
  ({ updateStatus } = await renderer.load<{ updateStatus: typeof updateStatus }>("src/renderer/settings/InstallationSection.tsx"));
  ({ UpdateWindow, UpdateStartScreen } = await renderer.load<{ UpdateWindow: typeof UpdateWindow; UpdateStartScreen: typeof UpdateStartScreen }>("src/renderer/updates/Updates.tsx"));
});
after(async () => renderer.close());

const available: UpdateView = {
  supported: true, current: "1.0", phase: "available", offered: true, version: "1.1", notes: null,
  percent: null, problem: null, checkedAt: "2026-11-01T12:00:00Z", atStart: false, auto: true,
};

function dialog(changes: Partial<UpdateView>): string {
  return renderer.html(createElement(UpdateWindow, { view: { ...available, ...changes }, onClose: () => undefined }));
}

test("a failed check cannot establish that this is the newest version", () => {
  const idle: UpdateView = { ...available, phase: "idle", version: null, offered: false };
  assert.match(updateStatus(idle) ?? "", /newest/);
  assert.equal(updateStatus({ ...idle, problem: "No connection." }), null);
});

test("an update can be deferred before it starts and hidden during the download", () => {
  assert.match(dialog({}), />Not now</);
  assert.match(dialog({ phase: "ready" }), /ready to install/);
  const progress = dialog({ phase: "downloading", percent: 40 });
  assert.match(progress, />Hide progress</);
  assert.match(progress, /40%/);
  assert.doesNotMatch(progress, /Not now|Update now/);
  const installing = dialog({ phase: "installing" });
  assert.doesNotMatch(installing, /ready to install|Not now|Update now|Hide progress/);
  assert.match(installing, /settings-window-close"[^>]+disabled=""/);
  assert.match(installing, /Backing up/);
});

test("a failed backup is visible before the notes, with retry and a way out", () => {
  const failure: UpdateView = { ...available, phase: "ready", notes: "New release.", problem: "Backup failed." };
  const start = renderer.html(createElement(UpdateStartScreen, { view: { ...failure, atStart: true } }));
  for (const html of [dialog(failure), start]) {
    assert.match(html, /role="alert">Backup failed\./);
    assert.ok(html.indexOf("Backup failed.") < html.indexOf("New release."));
    assert.match(html, /Try again/);
    assert.doesNotMatch(html, /installs the next time|ready to install/);
  }
  assert.match(start, /Open without updating/);
});
