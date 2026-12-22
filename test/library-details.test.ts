import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import type { ShellView } from "../src/shared/courses.ts";
import type { FormulaPassView } from "../src/shared/formula-pass.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
before(async () => { r = await startRenderer(); });
after(async () => { await r.close(); });
const noop = (): void => undefined;

test("an unfinished Library search and its filter survive changing pages", async () => {
  const { SearchBox } = await r.load<typeof import("../src/renderer/library/SearchBox.tsx")>("src/renderer/library/SearchBox.tsx");
  const { setLasting, forgetLasting } = await r.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const draw = () => r.html(createElement(SearchBox, { onOpenNote: noop, onOpenWindow: noop, placeOf: () => "" }));
  assert.match(draw(), /data-changed="false"/);
  setLasting("library/search", "sample", "");
  setLasting("library/search-filter", "both", "written");
  assert.match(draw(), /value="sample".*data-changed="true"/);
  forgetLasting("library/search");
  forgetLasting("library/search-filter");
});

test("both open actions are reachable on the active hit without tabbing through every other result", async () => {
  const { NoteButtons } = await r.load<typeof import("../src/renderer/library/Outline.tsx")>("src/renderer/library/Outline.tsx");
  for (const tabIndex of [0, -1]) {
    const html = r.html(createElement(NoteButtons, { title: "A note", onOpen: noop, onWindow: noop, tabIndex }));
    assert.equal(html.match(new RegExp(`tabindex="${tabIndex}"`, "gi"))?.length, 2);
  }
});

test("dropping a failed note asks first, and a drop that runs or was refused shows its question again after the page was left", async () => {
  const { ShellReader } = await r.load<typeof import("../src/renderer/library/ShellReader.tsx")>("src/renderer/library/ShellReader.tsx");
  const { setLasting, forgetLasting } = await r.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const shell: ShellView = {
    id: "ab-01", subject: "ab", subjectName: "Course A", key: "sorting", title: "Sorting", idea: "Ordering items",
    keyInsight: null, kind: "idea", depth: "Understand", depthReason: "", terms: [], section: null, prerequisites: [], kindOf: null,
    status: "failed", problem: "No connection", waitingFor: [], failedFirst: [], held: null,
  };
  const graph = { notes: [], prerequisites: [], arguments: [], kindOf: [] };
  const draw = () => r.html(createElement(ShellReader, { shell, run: null, graph, lenses: [], onOpenNote: noop }));
  const key = "drop-note/ab/ab-01";
  assert.match(draw(), /role="alert".*No connection.*Try again.*Drop from Course A/);
  setLasting(key, { working: true, error: null }, null);
  assert.match(draw(), /Drop Sorting from Course A\? The course will no longer teach it\..*disabled="".*Keep.*disabled="".*Dropping/);
  assert.doesNotMatch(draw(), /Try again/);
  setLasting(key, { working: false, error: "Still in use" }, null);
  assert.match(draw(), /Keep.*Drop<.*class="work-error".*Still in use/);
  forgetLasting(key);
});

test("the formula offer names the cost for one note and distinguishes a pause from a failure", async () => {
  const { FormulaNotice } = await r.load<typeof import("../src/renderer/library/FormulaPassCard.tsx")>("src/renderer/library/FormulaPassCard.tsx");
  const notice = (phase: FormulaPassView["phase"], changes: Partial<FormulaPassView> = {}) => {
    const view: FormulaPassView = { phase, waiting: 1, total: 1, rewritten: 0, unchanged: 0, kept: [], problem: null, model: "claude-opus-5-5", effort: "high", ...changes };
    return r.html(createElement(FormulaNotice, { view, busy: false, start: noop, dismiss: noop }));
  };
  const offer = notice("offer");
  assert.match(offer, /in 1 note as formulas/);
  assert.match(offer, /backed up/);
  assert.match(offer, /one call to Opus 5.5 at high effort/);
  assert.doesNotMatch(notice("backing-up"), /<progress[^>]+value=/);
  const kept = [{ id: "ab-01", title: "Counting", reason: "it could not be saved" }];
  assert.match(notice("running", { total: 4, kept, unchanged: 1, rewritten: 1 }), /max="4" value="3"/);
  assert.match(notice("held"), /paused.*Go on anyway/);
  assert.match(notice("stopped", { problem: "No connection" }), /role="alert".*No connection.*Try again/);
  const done = notice("done", { kept });
  assert.match(done, /No notes were rewritten.*Notes left unchanged \(1\).*Counting.*could not be saved/);
  assert.match(done, /aria-label="Close"/);
});

test("graph settings give each range a label, current value and keyboard help", async () => {
  const { GraphSettingsTab } = await r.load<typeof import("../src/renderer/library/GraphSettingsPanel.tsx")>("src/renderer/library/GraphSettingsPanel.tsx");
  const { FORCE_FIELDS, DISPLAY_FIELDS } = await r.load<typeof import("../src/renderer/library/graph/graph-settings.ts")>("src/renderer/library/graph/graph-settings.ts");
  const html = r.html(createElement(GraphSettingsTab));
  for (const field of [...FORCE_FIELDS, ...DISPLAY_FIELDS]) {
    assert.ok(html.includes(`<label for="${field.key}">${field.label}</label>`));
    assert.ok(html.includes(`aria-label="About: ${field.label}"`));
    assert.ok(html.includes(`<output class="gs-value" for="${field.key}">`));
  }
  assert.match(html, /Changing a layout slider turns movement back on/);
});
