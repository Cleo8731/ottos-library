// Settings pages and windows keep a change until Apply (src/renderer/applying.tsx; the user, 2026-12-17). These tests check what can
// be checked without clicks: the bar's buttons, a control outside a settings page, the checks a change gets before it waits, and the
// saves that Apply runs for the ticks of Studied before.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType, type ReactNode } from "react";
import { linkProblem, normalizeUrl } from "../src/shared/practice.ts";
import type { StudiedSectionView } from "../src/shared/courses.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
before(async () => {
  r = await startRenderer();
});
after(async () => {
  await r.close();
});

interface ApplyingModule {
  Applying: ComponentType<{ name: string; children?: ReactNode }>;
  ApplyBar: ComponentType<{ className?: string }>;
  useDraft: <T>(id: string, saved: T, how: { name: string; save: (value: T) => Promise<string | null | void> }) => [T, (next: T) => void, string | null];
}

test("Apply and Discard stand at a settings page's foot, both off while nothing waits, and nowhere outside a settings page", async () => {
  const mod = await r.load<ApplyingModule>("src/renderer/applying.tsx");
  const inside = r.html(createElement(mod.Applying, { name: "Settings" }, createElement(mod.ApplyBar, { className: "bottom-bar" })));
  assert.match(inside, /<div class="apply-bar action-row bottom-bar">/);
  assert.match(inside, /<button type="button" class="quiet"[^>]*disabled="">Discard<\/button>/);
  assert.match(inside, /<button type="button" class="primary"[^>]*disabled="">Apply<\/button>/);
  // No question is drawn until the user leaves with a change waiting.
  assert.ok(!inside.includes("Apply your changes?"));
  assert.equal(r.html(createElement(mod.ApplyBar)), "", "a yes page has no Apply: its own yes reads what is set");
});

test("a control outside a settings page shows its saved value, and inside one it shows the same until it is changed", async () => {
  const mod = await r.load<ApplyingModule>("src/renderer/applying.tsx");
  function Box() {
    const [value] = mod.useDraft("test/box", "saved words", { name: "Box", save: async () => null });
    return createElement("p", null, value);
  }
  assert.equal(r.html(createElement(Box)), "<p>saved words</p>");
  assert.equal(r.html(createElement(mod.Applying, { name: "Settings" }, createElement(Box))), "<p>saved words</p>");
});

test("an open settings window and its leave question have distinct accessible names", async () => {
  const { SettingsWindow } = await r.load<typeof import("../src/renderer/SettingsWindow.tsx")>("src/renderer/SettingsWindow.tsx");
  const windowFor = (title: string) => createElement(SettingsWindow, { title, onClose: () => undefined, children: null });
  const both = r.html(createElement("div", null, windowFor("Library settings"), windowFor("Apply your changes?")));
  assert.equal(both.match(/closedby="none"/g)?.length, 2, "only the focused window handles Escape");
  const ids = [...both.matchAll(/<dialog[^>]*aria-labelledby="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, 2);
  assert.ok(both.includes(`<h2 id="${ids[0]}">Library settings</h2>`));
  assert.ok(both.includes(`<h2 id="${ids[1]}">Apply your changes?</h2>`));
});

test("a link is checked before it waits for Apply, in the words the main process would refuse it with", () => {
  assert.equal(linkProblem("example.com/problems", []), "That is not a web address. It must start with https://.");
  assert.equal(linkProblem("ftp://example.com", []), "That is not a web address. It must start with https://.");
  // The same address written another way is already in the list: www., a closing slash, a fragment and the host's case do not count.
  assert.equal(linkProblem("https://WWW.Example.com/problems/#top", ["https://example.com/problems"]), "This link is already in the list.");
  assert.equal(linkProblem("https://example.com/problems?page=2", ["https://example.com/problems"]), null);
  assert.equal(normalizeUrl("https://www.example.com/a/"), "https://example.com/a");
});

test("the usage stop's percents wait only when they can be saved, and say which window is wrong", async () => {
  const mod = await r.load<{ usageTypedProblem: (typed: { five: string; weekly: string }) => string | null }>("src/renderer/settings/SettingsScreen.tsx");
  assert.equal(mod.usageTypedProblem({ five: "90", weekly: "97" }), null);
  assert.equal(mod.usageTypedProblem({ five: "0", weekly: "97" }), "Enter a number from 1 to 100 for the 5-hour window.");
  assert.equal(mod.usageTypedProblem({ five: "90", weekly: "101" }), "Enter a number from 1 to 100 for the weekly windows.");
  assert.equal(mod.usageTypedProblem({ five: "", weekly: "97" }), "Enter a number from 1 to 100 for the 5-hour window.");
});

const section = (title: string, ticks: boolean[]): StudiedSectionView => ({
  title,
  chapter: null,
  concepts: ticks.length,
  keys: ticks.map((_, i) => `${title}-${i}`),
  studied: ticks.every(Boolean),
  some: ticks.some(Boolean) && !ticks.every(Boolean),
  items: ticks.map((studied, i) => ({ key: `${title}-${i}`, title: `${title} ${i}`, idea: "", depth: "Understand" as const, studied })),
});

test("the Concepts chevron can collapse open sections without chapters and ignores sections hidden by a chapter", async () => {
  const { StudiedSections } = await r.load<{ StudiedSections: ComponentType<Record<string, unknown>> }>("src/renderer/courses/StudiedSections.tsx");
  const { setFolds } = await r.load<typeof import("../src/renderer/Fold.tsx")>("src/renderer/Fold.tsx");
  const sections = [section("A", [false]), section("B", [true])];
  const draw = () => r.html(createElement(StudiedSections, { course: { code: "ab", name: "Course", studiedSections: sections } }));
  const openA = "studied-before/ab/open-section/A";
  const closed = "studied-before/ab/collapsed-chapter/Part";
  const openB = "studied-before/ab/open-section/B";
  try {
    assert.match(draw(), /aria-label="Expand all sections"/);
    setFolds([openA], true);
    assert.match(draw(), /aria-label="Collapse all sections"/);
    sections[0] = { ...section("A", [false]), chapter: "Part" };
    setFolds([closed], true);
    assert.match(draw(), /aria-label="Expand all chapters and sections"/);
    setFolds([openB], true);
    assert.match(draw(), /aria-label="Collapse all chapters and sections"/);
  } finally {
    setFolds([openA, openB, closed], false);
  }
});

test("Write more now only offers the exact whole number requested and leaves concurrency uncapped", async () => {
  const { noteCount } = await r.load<{ noteCount: (text: string, available?: number) => number | null }>("src/renderer/courses/Progress.tsx");
  for (const text of ["", "0", "-1", "1.5", "8", "3x"]) assert.equal(noteCount(text, 7), null);
  assert.equal(noteCount("7", 7), 7);
  assert.equal(noteCount("200"), 200);
});

test("Studied before shows the waiting ticks with each section's box, and Apply saves a whole section in one step where it can", async () => {
  const mod = await r.load<{
    withWanted: (sections: readonly StudiedSectionView[], wanted: Record<string, boolean>) => StudiedSectionView[];
    saveWanted: (subject: string, sections: readonly StudiedSectionView[], wanted: Record<string, boolean>) => Promise<void>;
  }>("src/renderer/courses/StudiedSections.tsx");
  const sections = [section("A", [false, false]), section("B", [true, false, false]), section("C", [true])];
  const shown = mod.withWanted(sections, { "A-0": true, "B-1": true, "B-2": true });
  assert.deepEqual(shown.map((s) => [s.studied, s.some]), [[false, true], [true, false], [true, false]]);

  const calls: string[] = [];
  const otto = {
    setStudiedBefore: async (subject: string, title: string, on: boolean) => void calls.push(`section ${subject} ${title} ${on}`),
    setConceptStudiedBefore: async (subject: string, key: string, on: boolean) => (calls.push(`concept ${subject} ${key} ${on}`), { ok: true }),
  };
  const was = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { otto };
  try {
    // A: half ticked, so one concept is saved; B: every concept ticked, so the section is; C: nothing changed, so nothing is saved.
    await mod.saveWanted("cd", sections, { "A-0": true, "B-1": true, "B-2": true, "C-0": true });
    assert.deepEqual(calls, ["concept cd A-0 true", "section cd B true"]);
    calls.length = 0;
    await mod.saveWanted("cd", sections, { "B-0": false });
    assert.deepEqual(calls, ["section cd B false"], "a section left with no tick is saved as a whole");
  } finally {
    (globalThis as { window?: unknown }).window = was;
  }
});
