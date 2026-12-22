import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createElement, type ComponentType } from "react";
import { CLAUDE_MODELS_KNOWN, CODEX_MODELS_KNOWN, GEMINI_MODELS_KNOWN } from "../src/core/calls/models.ts";
import type { EffortLevel } from "../src/shared/settings.ts";
import { defaultProvider, saveSetting, setDefaultProvider, settingsView } from "../src/core/calls/settings.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";
import { tempStudy } from "./helpers/temp.ts";

let r: Renderer;
let SettingsView: ComponentType<Record<string, unknown>>;
let ModelsByJobView: ComponentType<Record<string, unknown>>;
let effortAfterModelChange: (current: EffortLevel, efforts: readonly EffortLevel[]) => EffortLevel;

before(async () => {
  r = await startRenderer();
  const mod = await r.load<{ SettingsView: typeof SettingsView; effortAfterModelChange: typeof effortAfterModelChange }>("src/renderer/settings/SettingsScreen.tsx");
  SettingsView = mod.SettingsView;
  ModelsByJobView = (await r.load<{ ModelsByJobView: typeof ModelsByJobView }>("src/renderer/settings/ModelsByJob.tsx")).ModelsByJobView;
  effortAfterModelChange = mod.effortAfterModelChange;
});
after(async () => {
  await r.close();
});

const models = [...CLAUDE_MODELS_KNOWN, ...CODEX_MODELS_KNOWN, ...GEMINI_MODELS_KNOWN].map((m) => ({ id: m.id, label: m.label, provider: m.provider, efforts: [...m.efforts] }));

function screen(setup: (db: Parameters<typeof saveSetting>[0]) => void, props: Record<string, unknown> = {}): string {
  const study = tempStudy();
  try {
    setup(study.db);
    const none = (): void => undefined;
    return r.html(createElement(SettingsView, { state: { jobs: settingsView(study.db), models, notOffered: [], defaultProvider: defaultProvider(study.db) }, problem: null, onChange: none, onReset: none, ...props }));
  } finally {
    study.dispose();
  }
}

test("Settings lists each job in plain words with its model and effort, and leaves out the smoke test", () => {
  const html = screen(() => undefined);
  for (const text of ["Course planning", "Note writing", "Lesson writing", "Scanned page reading", "Writes out the text of scanned pages", "Plans a course"]) assert.ok(html.includes(text), text);
  assert.ok(!/smoke/i.test(html));
  // Scanned page reading starts on Sonnet 5.5; lesson writing on Opus 5.5.
  assert.match(html, /<select id="model-pdf_reader"[^>]*>[\s\S]*?<option value="claude-sonnet-5-5" selected="">Sonnet 5.5<\/option>/);
  assert.match(html, /<select id="model-teacher"[^>]*>[\s\S]*?<option value="claude-opus-5-5" selected="">Opus 5.5<\/option>/);
  assert.match(html, /<optgroup label="Claude">/);
  assert.match(html, /<optgroup label="ChatGPT">/);
  assert.match(html, /<optgroup label="Gemini">/);
});

test("the effort picker shows only the levels the model supports, and only a changed job has 'Default' and the tag Changed", () => {
  const html = screen((db) => saveSetting(db, "teacher", "gpt-6-luna", "max"));
  const effort = /<select id="effort-teacher"[\s\S]*?<\/select>/.exec(html)?.[0] ?? "";
  assert.deepEqual([...effort.matchAll(/<option value="(\w+)"/g)].map((m) => m[1]), ["low", "medium", "high", "xhigh", "max"], "GPT-6-Luna has no Ultra level");
  // One row for each job, in the order the screen lists them (Library's eight, Learn, Review, Practice): only lesson writing is
  // off its default, so only its row has the tag and the way back.
  const rows = html.split('<tr class="plan-item-row">').slice(1);
  assert.equal(rows.length, 21);
  assert.deepEqual(rows.map((row) => /class="settings-default"/.test(row)), [false, false, false, false, false, false, false, false, true, false, false, false, false, false, false, false, false, false, false, false, false]);
  assert.deepEqual(rows.map((row) => />Changed</.test(row)), rows.map((row) => /class="settings-default"/.test(row)));

  assert.equal(effortAfterModelChange("ultra", ["low", "medium", "high"]), "high");
  assert.equal(effortAfterModelChange("max", ["low", "medium", "high", "xhigh", "max"]), "max");
  assert.equal(effortAfterModelChange("max", ["low", "medium"]), "medium");
});

test("the jobs are the rows of one table, in view under the group names Library, Learn, Review and Practice; the head says Model and Effort once", () => {
  const html = screen((db) => saveSetting(db, "pdf_reader", "claude-sonnet-5-5", "medium"));
  assert.equal(html.match(/>Model</g)?.length, 1);
  assert.equal(html.match(/>Effort</g)?.length, 1);
  // Each group is a body of the table: its name's row, then its jobs' rows in order.
  const groups = html.split("<tbody>").slice(1);
  assert.deepEqual(groups.map((g) => /<tr class="plan-section-row">[\s\S]*?<span class="name">([^<]*)<\/span>/.exec(g)?.[1]), ["Library", "Learn", "Review", "Practice"]);
  const names = (title: string): string[] => [...(groups.find((g) => g.includes(`<span class="name">${title}</span>`)) ?? "").matchAll(/<span class="hover-note-name name"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1] as string);
  assert.deepEqual(names("Library"), ["Course planning", "File sorting", "Timetable reading", "Note writing", "Figure drawing", "Formula rewriting", "Scanned page reading", "Tool finder"]);
  assert.deepEqual(names("Learn"), ["Lesson writing"]);
  assert.deepEqual(names("Review"), ["Review question writing", "Probing conversation", "Re-teaching", "Reading a goal&#x27;s scope"]);
  assert.deepEqual(names("Practice"), ["Practice planning", "Ladder planning", "Reading problems from files", "Practice item writing", "Parts for drawings", "Practice hints", "Practice judging", "Practice schedules"]);
  // Reading a goal's scope (Describe it) starts on Haiku 5.5 at high effort (the user, 2026-12-11).
  assert.match(html, /<select id="model-goal_scope"[^>]*>[\s\S]*?<option value="claude-haiku-5-5" selected="">Haiku 5\.5<\/option>/);
  assert.match(html, /<select id="effort-goal_scope"[^>]*>[\s\S]*?<option value="high" selected="">High<\/option>/);
  // The other three Review jobs start on Opus 5.5 at high effort.
  for (const job of ["review_writer", "probe", "reteach"]) {
    assert.match(html, new RegExp(String.raw`<select id="model-${job}"[^>]*>[\s\S]*?<option value="claude-opus-5-5" selected="">Opus 5.5</option>`));
    assert.match(html, new RegExp(String.raw`<select id="effort-${job}"[^>]*>[\s\S]*?<option value="high" selected="">High</option>`));
  }
});

test("with another default provider every job shows that provider's model as its own default", () => {
  const onChatGpt = screen((db) => setDefaultProvider(db, "codex"));
  // Fable's jobs go to the newest Astra, Opus's to the newest Sol, Sonnet's and Haiku's to the newest Terra.
  assert.match(onChatGpt, /<select id="model-course_planner"[^>]*>[\s\S]*?<option value="gpt-6.2-astra" selected="">/);
  assert.match(onChatGpt, /<select id="model-teacher"[^>]*>[\s\S]*?<option value="gpt-6.2-sol" selected="">/);
  assert.match(onChatGpt, /<select id="model-pdf_reader"[^>]*>[\s\S]*?<option value="gpt-6.1-terra" selected="">/);
  assert.match(onChatGpt, /<select id="model-goal_scope"[^>]*>[\s\S]*?<option value="gpt-6.1-terra" selected="">/);
  assert.ok(!onChatGpt.includes(">Changed<"), "a provider's own model for a job is that job's default");
  assert.ok(!onChatGpt.includes("Saved."), "nothing says a change was saved");
  assert.ok(!onChatGpt.includes("research helpers"), "no line says how one provider plans");
  // What ChatGPT's models cannot do for one job is said on that job's row, and on no other.
  const rowOf = (job: string): string => onChatGpt.split("<tr").find((part) => part.includes(`id="model-${job}"`)) ?? "";
  assert.match(rowOf("probe"), /<span class="tag row-state" data-tone="wait" title="ChatGPT&#x27;s models give each reply whole, when it is finished\. Claude&#x27;s models show a reply as it is written\.">Replies arrive whole<\/span>/);
  assert.ok(!rowOf("teacher").includes("Replies arrive whole"));
  assert.ok(!screen(() => undefined).includes("Replies arrive whole"), "on Claude no job has a limit");
  const onGemini = screen((db) => setDefaultProvider(db, "gemini"));
  assert.match(onGemini, /<select id="model-course_planner"[^>]*>[\s\S]*?<option value="gemini-4-neon" selected="">Gemini 4 Neon<\/option>/);
  assert.match(onGemini, /<select id="model-pdf_reader"[^>]*>[\s\S]*?<option value="gemini-4-hydrogen" selected="">Gemini 4 Hydrogen<\/option>/);
  // In a window the table has no heading of its own, and why a change was refused stands under it; nothing says a change was saved.
  const study = tempStudy();
  try {
    const none = (): void => undefined;
    const bare = r.html(createElement(ModelsByJobView, { state: { jobs: settingsView(study.db), models, notOffered: [], defaultProvider: "claude" }, problem: "Refused.", onChange: none, onReset: none, heading: false }));
    assert.ok(!bare.includes("settings-heading"));
    assert.match(bare, /<\/table><\/div><div class="settings-said" role="status"><p class="settings-problem">Refused\.<\/p>/);
  } finally {
    study.dispose();
  }
});

test("the usage section shows the two percents, the newest readings with their reset times, and what a call costs", async () => {
  const mod = await r.load<{ UsageView: ComponentType<Record<string, unknown>> }>("src/renderer/settings/SettingsScreen.tsx");
  const none = (): void => undefined;
  const usage = {
    limits: { fiveHour: 90, weekly: 97 },
    defaults: { fiveHour: 90, weekly: 97 },
    windows: [
      { provider: "claude", label: "5-hour window", percent: 54, resetsAt: "2026-11-28T05:59:59.000Z", readAt: "2026-11-28T02:52:00.000Z" },
      { provider: "claude", label: "weekly Fable window", percent: 22, resetsAt: null, readAt: "2026-11-28T02:52:00.000Z" },
    ],
    providers: ["claude"],
    problems: [],
    costs: [
      { job: "note_writer", label: "A note", noun: ["note", "notes"], calls: 12, fiveHour: { calls: 12, percent: 0.4 }, weekly: { calls: 12, percent: null } },
      { job: "teacher", label: "A lesson", noun: ["lesson", "lessons"], calls: 1, fiveHour: { calls: 1, percent: 2 }, weekly: null },
    ],
  };
  const typed = { five: "90", weekly: "97" };
  const html = r.html(createElement(mod.UsageView, { usage, typed, onType: none, onReadNow: none }));
  assert.match(html, /Claude usage/);
  assert.match(html, /Pause background work at/);
  assert.match(html, /5-hour window \(%\)/);
  assert.match(html, /Any weekly window \(%\)/);
  assert.match(html, /id="usage-five"[^>]*value="90"/);
  assert.match(html, /id="usage-weekly"[^>]*value="97"/);
  // The percents wait for the page's Apply: the section has no Save of its own, and says so only when what is typed cannot be saved.
  assert.ok(!/>Save</.test(html));
  assert.ok(!html.includes("settings-problem"));
  const bad = r.html(createElement(mod.UsageView, { usage, typed: { five: "150", weekly: "97" }, onType: none, onReadNow: none }));
  assert.match(bad, /id="usage-five"[^>]*aria-invalid="true" aria-describedby="usage-five-error"/);
  assert.match(bad, /id="usage-five-error"[^>]*>Enter a number from 1 to 100\./);
  assert.match(bad, /id="usage-weekly"[^>]*aria-invalid="false"/);
  const waiting = r.html(createElement(mod.UsageView, { usage, typed, onType: none, onReadNow: none, reading: true }));
  assert.match(waiting, /aria-busy="true"[^>]*>.*Checking…/);
  assert.match(html, /5-hour window<\/strong>: 54% used, resets /);
  assert.match(html, /<strong>Weekly Fable window<\/strong>/, "a window's name starts its line with a capital");
  assert.match(html, /reset time not known/);
  assert.match(html, /A note uses about 0\.4% of your 5-hour window and too little to measure yet in your weekly window/);
  assert.match(html, /from 12 (<!-- -->)?notes/);
  assert.match(html, /A lesson uses about 2% of your 5-hour window/);
  // With nothing read yet and no costs, the screen says so and shows no cost figures.
  const empty = r.html(createElement(mod.UsageView, { usage: { ...usage, windows: [], costs: [] }, typed, onType: none, onReadNow: none }));
  assert.match(empty, /has not read your Claude usage yet/);
  assert.ok(!empty.includes("What one call uses"));
  // With jobs on two plans the heading names neither, each window's line names its own, and a plan that could not be read says why.
  const two = {
    ...usage,
    windows: [...usage.windows, { provider: "codex", label: "weekly window", percent: 29, resetsAt: null, readAt: "2026-11-28T02:52:00.000Z" }],
    providers: ["claude", "codex", "gemini"],
    problems: [{ provider: "gemini", text: "Gemini's usage could not be read: Antigravity is not installed" }],
  };
  const both = r.html(createElement(mod.UsageView, { usage: two, typed, onType: none, onReadNow: none }));
  assert.match(both, />Usage</);
  assert.match(both, /Claude, 5-hour window<\/strong>: 54% used/);
  assert.match(both, /ChatGPT, weekly window<\/strong>: 29% used/);
  assert.match(both, /Gemini&#x27;s usage could not be read/);
});

test("every on-or-off setting of Settings is the app's sliding switch, with what it does behind the question mark", async () => {
  const { SettingSwitch } = await r.load<{ SettingSwitch: ComponentType<Record<string, unknown>> }>("src/renderer/settings/SettingSwitch.tsx");
  const html = r.html(createElement(SettingSwitch, { name: "Update automatically", on: true, onChange: () => undefined, tip: "What it does." }));
  assert.match(html, /<button type="button" class="switch" role="switch" aria-checked="true">.*Update automatically<\/button>/);
  assert.match(html, /aria-label="About: Update automatically"/);
  assert.match(html, /role="tooltip"[^>]*>What it does\./);
  for (const file of ["AdvancedSection", "InstallationSection", "BylineSwitch"]) {
    const source = await readFile(new URL(`../src/renderer/settings/${file}.tsx`, import.meta.url), "utf8");
    assert.ok(source.includes("<SettingSwitch"), file);
    assert.ok(!source.includes('type="checkbox"'), `${file} has no tick box for a setting`);
  }
});

test("The byline switch is the one reading choice left: no font, text size or line width menus and no sample", async () => {
  const mod = await r.load<{ BylineSwitch: ComponentType<Record<string, unknown>> }>("src/renderer/settings/BylineSwitch.tsx");
  const html = r.html(createElement(mod.BylineSwitch));
  assert.match(html, /role="switch"[^>]*aria-checked="false"/);
  assert.match(html, /Show which model wrote each text/);
  assert.ok(!html.includes("<select"), "no drop-downs");
  for (const gone of ["Font", "Text size", "Line width", "sample"]) assert.ok(!html.includes(gone), `no ${gone}`);
});

test("Settings is a row of tabs: About you, LLM (the provider, models, the byline switch, usage), Checking code, Microphone, Advanced, Study record", async () => {
  const mod = await r.load<{
    SettingsTabRow: ComponentType<Record<string, unknown>>;
    tabAfterKey: (tab: string, key: string) => string | null;
  }>("src/renderer/settings/SettingsScreen.tsx");
  const html = r.html(createElement(mod.SettingsTabRow, { tab: "llm", onPick: () => undefined }));
  assert.match(html, /role="tablist"/);
  const busy = r.html(createElement(mod.SettingsTabRow, { tab: "llm", busy: { checking: true }, onPick: () => undefined }));
  assert.match(busy, /Checking code<span class="work-spinner" role="img" aria-label="In progress"/);
  assert.deepEqual([...html.matchAll(/role="tab"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]), ["About you", "LLM", "Checking code", "Microphone", "Advanced", "Study record", "Installation", "Log"]);
  // Only the open tab is in the Tab order, and it says it is selected.
  assert.match(html, /aria-selected="true" aria-controls="settings-tabpanel" tabindex="0">LLM</);
  assert.equal([...html.matchAll(/tabindex="-1"/g)].length, 7);
  // The arrow keys step along the row and wrap round; Home and End go to the ends; other keys do nothing.
  assert.equal(mod.tabAfterKey("llm", "ArrowRight"), "checking");
  assert.equal(mod.tabAfterKey("llm", "ArrowLeft"), "about");
  assert.equal(mod.tabAfterKey("about", "ArrowLeft"), "log");
  assert.equal(mod.tabAfterKey("advanced", "ArrowRight"), "record");
  assert.equal(mod.tabAfterKey("record", "ArrowRight"), "installation");
  assert.equal(mod.tabAfterKey("installation", "ArrowRight"), "log");
  assert.equal(mod.tabAfterKey("log", "ArrowRight"), "about");
  assert.equal(mod.tabAfterKey("microphone", "Home"), "about");
  assert.equal(mod.tabAfterKey("llm", "End"), "log");
  assert.equal(mod.tabAfterKey("llm", "Enter"), null);
  // The LLM tab holds the provider, the models, the byline switch and the usage stop; Reading and Appearance are gone.
  const source = await readFile(new URL("../src/renderer/settings/SettingsScreen.tsx", import.meta.url), "utf8");
  assert.ok(!source.includes("Appearance"));
  assert.ok(!source.includes("ReadingSection"));
  assert.match(source, /tab === "llm" && \([\s\S]*<ProviderPart[\s\S]*<ModelsByJob \/>\s*<BylineSwitch \/>\s*<UsageSection \/>/);
});

test("the model menu names the model a job runs on, from the app's one copy of the settings, so a change made anywhere shows on every page", async () => {
  const store = await r.load<{ setLasting: (key: string, next: unknown, initial: unknown) => void; forgetLasting: (key: string) => void }>("src/renderer/lasting.ts");
  const { ModelMenu } = await r.load<{ ModelMenu: ComponentType<Record<string, unknown>> }>("src/renderer/ModelMenu.tsx");
  const shared = await r.load<{
    effortsFor: (job: { model: string; effort: EffortLevel }, list: typeof models) => EffortLevel[];
    labelOfModel: (list: typeof models, id: string) => string;
  }>("src/renderer/model-settings.ts");
  const menu = (props: Record<string, unknown> = {}): string => r.html(createElement(ModelMenu, { job: "probe", lead: "Teacher:", note: "From the next turn.", ...props }));
  const study = tempStudy();
  try {
    assert.equal(menu(), "", "nothing is drawn until the settings are read");
    store.setLasting("settings/models", { jobs: settingsView(study.db), models, notOffered: [], defaultProvider: "claude" }, null);
    const html = menu();
    assert.match(html, /<button type="button" class="model-menu-button" aria-expanded="false"[^>]*><span class="model-menu-lead">Teacher:<\/span><span class="model-menu-name">Opus 5\.5<\/span>/);
    assert.doesNotMatch(html, /model-menu-panel/, "the panel is closed until the button is pressed");

    saveSetting(study.db, "probe", "gpt-6-luna", "max");
    store.setLasting("settings/models", { jobs: settingsView(study.db), models, notOffered: [], defaultProvider: "claude" }, null);
    assert.ok(menu().includes(`<span class="model-menu-name">${shared.labelOfModel(models, "gpt-6-luna")}</span>`), "the menu follows the saved model");
    assert.equal(menu({ job: "no_such_job" }), "", "a job with no setting has no menu");

    // The effort levels offered are the model's own; a saved level the model no longer lists stays, so the menu says what the job is on.
    assert.deepEqual(shared.effortsFor({ model: "gpt-6-luna", effort: "max" }, models), ["low", "medium", "high", "xhigh", "max"]);
    assert.deepEqual(shared.effortsFor({ model: "gpt-6-luna", effort: "ultra" }, models), ["low", "medium", "high", "xhigh", "max", "ultra"]);
    assert.equal(shared.labelOfModel(models, "a-model-that-left"), "a-model-that-left", "a model the lists do not offer is named by its id");

    // A model the sign-in does not offer keeps its own name on the button; in Settings its row has the tag "Not offered".
    setDefaultProvider(study.db, "gemini");
    const offered = models.filter((m) => m.id !== "gemini-4-neon");
    const lacking = { jobs: settingsView(study.db), models: offered, notOffered: models.filter((m) => m.id === "gemini-4-neon"), defaultProvider: "gemini" };
    store.setLasting("settings/models", lacking, null);
    assert.ok(menu().includes('<span class="model-menu-name">Gemini 4 Neon</span>'));
    const none = (): void => undefined;
    const table = r.html(createElement(ModelsByJobView, { state: lacking, problem: null, onChange: none, onReset: none }));
    const row = (job: string): string => table.split("<tr").find((part) => part.includes(`id="model-${job}"`)) ?? "";
    assert.match(row("teacher"), /<span class="tag row-state" data-tone="bad">Not offered<\/span>/);
    assert.match(row("teacher"), /data-destination="models" data-destination-id="gemini"/);
    assert.doesNotMatch(row("pdf_reader"), /data-destination=/);
    assert.match(row("teacher"), /<select id="model-teacher"[^>]*><option value="gemini-4-neon" selected="">Gemini 4 Neon<\/option>/);
    assert.ok(!row("pdf_reader").includes("Not offered"), "a job on a model the sign-in offers has no tag");
    assert.equal(row("probe").match(/tag row-state/g)?.length, 1, "the missing model takes precedence over the provider restriction");
    assert.match(row("probe"), /Not offered/);
    assert.match(row("probe"), /give each reply whole/, "the restriction is still available at the job name");
  } finally {
    store.forgetLasting("settings/models");
    study.dispose();
  }
});

test("Settings > About you is one question over a box with the user's words; what they are used for is behind the question mark, and words too long say so", async () => {
  const mod = await r.load<{ AboutYouView: ComponentType<Record<string, unknown>> }>("src/renderer/settings/AboutYouSection.tsx");
  const html = r.html(createElement(mod.AboutYouView, { text: "I am a nurse." }));
  assert.match(html, /<label for="about-you">What should the app know about you\?<\/label>/);
  assert.match(html, /<textarea id="about-you"[^>]*>I am a nurse\.<\/textarea>/);
  assert.match(html, /role="tooltip"[^>]*>The app reads this each time/);
  // A change waits for the page's Apply: the tab has no button of its own, and nothing says it was saved.
  assert.ok(!/<button[^>]*class="primary"/.test(html));
  assert.ok(!html.includes('role="alert"'));
  const long = r.html(createElement(mod.AboutYouView, { text: "a".repeat(5001) }));
  assert.match(long, /aria-invalid="true"/);
  assert.match(long, /role="alert">About you is 5,001 characters long; it can have at most 5,000\. Please shorten it\./);
});

test("Settings > Log is a terminal's log: oldest at the top, each line the time, the part of the app and what happened, with its details under it", async () => {
  const mod = await r.load<{ LogView: ComponentType<Record<string, unknown>>; logTime: (iso: string) => string }>("src/renderer/settings/LogSection.tsx");
  const problems = [
    { at: "2026-12-13T10:05:00.000Z", where: "Course planning", what: "The model's first answer was refused", lines: ["sections.3.title: is empty", "Model call 2: a-model, high effort."] },
    { at: "2026-12-13T09:00:00.000Z", where: "Backups", what: "The disk is full", lines: ["Where: backup"] },
  ];
  const html = r.html(createElement(mod.LogView, { problems }));
  assert.match(html, /^<div[^>]*class="term settings-term"[^>]*role="log"/);
  assert.ok(!html.includes("<table"), "no table and no column heads");
  assert.ok(html.indexOf("The disk is full") < html.indexOf("first answer was refused"), "the newest line is at the bottom");
  assert.match(html, /<span class="log-where">Course planning<\/span> <span class="log-what">The model&#x27;s first answer was refused<\/span><\/p><p class="log-detail">sections\.3\.title: is empty<\/p><p class="log-detail">Model call 2: a-model, high effort\.<\/p>/);
  // An empty log is one plain line, and nothing is drawn while the list is read.
  assert.match(r.html(createElement(mod.LogView, { problems: [] })), /^<p[^>]*>Nothing has gone wrong\.<\/p>$/);
  assert.equal(r.html(createElement(mod.LogView, { problems: null })), "");
  // The time is written as a log writes it, in the reader's own zone.
  assert.match(mod.logTime("2026-03-04T12:00:00.000Z"), /^2026-03-0[45] \d\d:\d\d:00$/);
});

test("while a change of provider waits for Apply, the table shows each job as the change would leave it, and nothing is saved", () => {
  const study = tempStudy();
  try {
    // A job set to a Claude model by hand, one set to a ChatGPT model, and the rest on their defaults.
    saveSetting(study.db, "teacher", "claude-sonnet-5-5", "high");
    saveSetting(study.db, "pdf_reader", "gpt-6.2-astra", "high");
    const preview = settingsView(study.db, "codex");
    assert.equal(defaultProvider(study.db), "claude", "the preview saves nothing");
    assert.equal(settingsView(study.db).find((j) => j.job === "teacher")?.model, "claude-sonnet-5-5");
    // What the preview shows is what the change does once it is applied.
    setDefaultProvider(study.db, "codex");
    assert.deepEqual(preview, settingsView(study.db));
    assert.equal(preview.find((j) => j.job === "pdf_reader")?.model, "gpt-6.2-astra", "a choice of the new provider's own models stays");
    // Each row carries what a model of each provider cannot do for its job, so its tag follows a model picked and not yet applied.
    assert.ok(preview.find((j) => j.job === "probe")?.limitOn.codex !== undefined);
    assert.equal(preview.find((j) => j.job === "probe")?.limitOn.claude, undefined);
  } finally {
    study.dispose();
  }
});
