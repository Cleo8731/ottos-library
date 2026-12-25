import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { join } from "node:path";
import { JOBS, JOB_INFO, SETTINGS_JOBS, groupOfJob } from "../src/core/calls/jobs.ts";
import { DB_FILE_NAME, openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { CLAUDE_MODELS_KNOWN, CODEX_MODELS_KNOWN, parseCodexCatalog, providerOf } from "../src/core/calls/models.ts";
import { resetSetting, resolveSetting, saveSetting, SettingRefused, settingsView } from "../src/core/calls/settings.ts";
import { codexPageReader, pageReaderFor } from "../src/core/sources/scan.ts";
import { renderPages } from "../src/core/sources/render-pages.ts";
import { answers, fakeCodex } from "./helpers/fake-codex.ts";
import { fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";

test("a job runs on its default until the user chooses; the choice is kept in the study record and 'Default' puts it back", () => {
  const study = tempStudy();
  try {
    assert.deepEqual(resolveSetting(study.db, "note_writer"), { model: "claude-opus-5-5", effort: "high", provider: "claude", timeoutMs: 1_800_000 });
    // Scanned page reading starts on Sonnet 5.5 at high effort, so that every job starts on Claude (the user, 2026-12-10).
    assert.deepEqual(resolveSetting(study.db, "pdf_reader"), { model: "claude-sonnet-5-5", effort: "high", provider: "claude", timeoutMs: 900_000 });

    saveSetting(study.db, "note_writer", "gpt-6.2-sol", "xhigh");
    assert.deepEqual(resolveSetting(study.db, "note_writer"), { model: "gpt-6.2-sol", effort: "xhigh", provider: "codex", timeoutMs: 1_800_000 });
    // The choice is in the database, so it is still there when the app is opened again.
    assert.deepEqual(study.db.prepare("SELECT job, model, effort FROM model_settings").all().map((r) => ({ ...r })), [{ job: "note_writer", model: "gpt-6.2-sol", effort: "xhigh" }]);
    const view = settingsView(study.db);
    assert.deepEqual(view.map((v) => v.job), [...SETTINGS_JOBS]);
    assert.deepEqual(view.find((v) => v.job === "note_writer"), {
      job: "note_writer",
      label: "Note writing",
      blurb: "Writes each note of the Library from saved sources.",
      group: "library",
      model: "gpt-6.2-sol",
      effort: "xhigh",
      defaultModel: "claude-opus-5-5",
      defaultEffort: "high",
      limit: null,
      // Note writing has nothing a provider's models cannot do, so no row tag follows a model picked and not yet applied.
      limitOn: {},
    });

    // Choosing again replaces the choice; choosing the default is the same as having none.
    saveSetting(study.db, "note_writer", "claude-sonnet-5-5", "low");
    assert.equal(resolveSetting(study.db, "note_writer").model, "claude-sonnet-5-5");
    saveSetting(study.db, "note_writer", "claude-opus-5-5", "high");
    assert.equal(study.db.prepare("SELECT COUNT(*) AS n FROM model_settings").get()?.["n"], 0);

    saveSetting(study.db, "pdf_reader", "claude-sonnet-5-5", "medium");
    resetSetting(study.db, "pdf_reader");
    assert.equal(resolveSetting(study.db, "pdf_reader").model, "claude-sonnet-5-5");
  } finally {
    study.dispose();
  }
});

test("a choice that cannot work is refused with one plain sentence", () => {
  const study = tempStudy();
  try {
    assert.throws(() => saveSetting(study.db, "smoke_test", "claude-opus-5-5", "high"), SettingRefused);
    assert.throws(() => saveSetting(study.db, "teacher", "opus; rm -rf /", "high"), /not a model name/);
    assert.throws(() => saveSetting(study.db, "teacher", "claude-opus-5-5", "ultra"), /does not offer the effort "ultra"/);
    assert.throws(() => saveSetting(study.db, "teacher", "gpt-6-luna", "ultra"), /does not offer the effort "ultra"/);
    assert.throws(() => saveSetting(study.db, "teacher", "gpt-6.1-terra", "turbo"), /effort must be one of/);
    // A Codex model the app has not seen is trusted with any level Codex has.
    saveSetting(study.db, "teacher", "gpt-7-new", "ultra");
    assert.equal(resolveSetting(study.db, "teacher").effort, "ultra");
  } finally {
    study.dispose();
  }
});

test("the models: Claude's four, Codex's from its catalogue, and each one's own effort levels", () => {
  assert.deepEqual(CLAUDE_MODELS_KNOWN.map((m) => m.label), ["Fable 5.2", "Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]);
  assert.ok(CODEX_MODELS_KNOWN.some((m) => m.id === "gpt-6.1-terra"));
  assert.equal(providerOf("claude-opus-5-5"), "claude");
  assert.equal(providerOf("gpt-6.1-terra"), "codex");
  const catalogue = JSON.stringify({
    models: [
      { slug: "gpt-x", display_name: "GPT-X", visibility: "list", supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }] },
      { slug: "hidden-one", display_name: "Hidden", visibility: "hide", supported_reasoning_levels: [{ effort: "low" }] },
    ],
  });
  assert.deepEqual(parseCodexCatalog(catalogue), [{ id: "gpt-x", label: "GPT-X", provider: "codex", efforts: ["low", "high"] }]);
  assert.deepEqual(parseCodexCatalog("not json"), []);
});

test("scanned page reading follows the setting: pages as pictures to Codex, and as a PDF to Claude", async () => {
  const study = tempStudy();
  try {
    // Two blank pages; each is drawn as one picture.
    const doc = await PDFDocument.create();
    doc.addPage([300, 400]);
    doc.addPage([300, 400]);
    const bytes = await doc.save();
    const pictures = await renderPages(bytes, [1, 2]);
    assert.deepEqual(pictures.map((p) => p.mediaType), ["image/jpeg", "image/jpeg"]);
    assert.equal(pictures[0]?.data[0], 0xff, "a JPEG file");

    const fake = fakeCodex(async ({ images }) => {
      assert.equal(images.length, 2, "one picture for each page");
      return answers({ pages: [{ page: 1, text: "First page.", holds: [] }, { page: 2, text: "Second page.", holds: ["table"] }] });
    });
    const deps = { db: study.db, codex: fake, tempRoot: study.dir };
    saveSetting(study.db, "pdf_reader", "gpt-6.1-terra", "high");
    const seen: number[] = [];
    const read = await pageReaderFor(deps).read({ fileName: "scan.pdf", pdf: bytes, pages: [1, 2], onBatch: (n) => seen.push(n) });
    assert.deepEqual([...read], [[1, { text: "First page.", shown: false }], [2, { text: "Second page.", shown: true }]], "a page that holds a table is shown as printed");
    assert.deepEqual(seen, [1]);
    assert.equal(fake.seen[0]?.model, "gpt-6.1-terra");
    assert.match(fake.seen[0]?.prompt ?? "", /The attached pictures are the pages of "scan.pdf"/);

    // With scanned page reading moved to Claude the page excerpt goes to Claude as a PDF, and Codex is not asked.
    saveSetting(study.db, "pdf_reader", "claude-sonnet-5-5", "medium");
    const claude = fakeQuery(async ({ callTool, attachments }) => {
      assert.deepEqual(attachments.map((a) => a.mediaType), ["application/pdf"]);
      await callTool({ pages: [{ page: 1, text: "From Claude, with a word [unreadable] here.", holds: [] }] });
      return [resultOk()];
    });
    const viaClaude = await pageReaderFor({ ...deps, query: claude }).read({ fileName: "scan.pdf", pdf: bytes, pages: [1] });
    assert.deepEqual([...viaClaude], [[1, { text: "From Claude, with a word [unreadable] here.", shown: true }]], "a page with a part that could not be read is shown as printed");
    assert.equal(fake.seen.length, 1);
    // Asking the Codex reader outright on a Codex setting works the same way.
    saveSetting(study.db, "pdf_reader", "gpt-6.1-terra", "high");
    assert.equal((await codexPageReader(deps).read({ fileName: "scan.pdf", pdf: bytes, pages: [1, 2] })).size, 2);
  } finally {
    study.dispose();
  }
});

test("the job table still holds each job's default", () => {
  assert.deepEqual(JOBS.pdf_reader, { model: "claude-sonnet-5-5", effort: "high", timeoutMs: 900_000 });
  assert.equal(JOBS.course_planner.model, "claude-opus-5-5");
});

// A call that does its own kind of task has its own setting (the user, 2026-12-10). Four calls that shared a job's setting got one.
const OWN_JOBS = [
  { job: "file_sorter", model: "claude-opus-5-5", effort: "xhigh", group: "library", label: "File sorting" },
  { job: "timetable_reader", model: "claude-fable-5-2", effort: "high", group: "library", label: "Timetable reading" },
  { job: "problem_reader", model: "claude-fable-5-2", effort: "high", group: "practice", label: "Reading problems from files" },
  { job: "formula_writer", model: "claude-opus-5-5", effort: "high", group: "library", label: "Formula rewriting" },
  { job: "practice_ladder_planner", model: "claude-fable-5-2", effort: "high", group: "practice", label: "Ladder planning" },
] as const;

test("file sorting, timetable reading, problem reading, the formula rewrite and ladder planning each have a Settings row and a default", () => {
  for (const { job, model, effort, group, label } of OWN_JOBS) {
    assert.ok((SETTINGS_JOBS as readonly string[]).includes(job), `${job} is a job the user can choose a model for`);
    assert.equal(groupOfJob(job), group);
    assert.equal(JOB_INFO[job].label, label);
    assert.deepEqual([JOBS[job].model, JOBS[job].effort], [model, effort], `${job} starts on its own default`);
  }
  // A group's rows are together, each new row after the job it shared.
  assert.deepEqual(SETTINGS_JOBS.slice(0, 6), ["course_planner", "file_sorter", "timetable_reader", "note_writer", "figure_writer", "formula_writer"]);
  assert.deepEqual(SETTINGS_JOBS.slice(SETTINGS_JOBS.indexOf("practice_planner"), SETTINGS_JOBS.indexOf("practice_planner") + 3), ["practice_planner", "practice_ladder_planner", "problem_reader"]);
});

test("a choice made for Practice planning is copied once to ladder planning, which is then chosen by itself", () => {
  const { dir, remove } = tempStudyDir();
  const path = join(dir, DB_FILE_NAME);
  try {
    const before = openDbFile(path, MIGRATIONS.filter((m) => m.version < 56));
    saveSetting(before, "practice_planner", "claude-fable-5-2", "xhigh");
    before.close();
    const db = openDbFile(path);
    try {
      const chosen = (job: (typeof SETTINGS_JOBS)[number]): [string, string] => [resolveSetting(db, job).model, resolveSetting(db, job).effort];
      assert.deepEqual(chosen("practice_ladder_planner"), ["claude-fable-5-2", "xhigh"]);
      saveSetting(db, "practice_ladder_planner", "claude-opus-5-5", "high");
      assert.deepEqual(chosen("practice_ladder_planner"), ["claude-opus-5-5", "high"]);
      assert.deepEqual(chosen("practice_planner"), ["claude-fable-5-2", "xhigh"], "the Practice planner keeps its own choice");
    } finally {
      db.close();
    }
  } finally {
    remove();
  }
});

test("a choice of Opus 5.5 made for the file sorter gives way to its new default; any other choice stays", () => {
  for (const [model, effort, after] of [["claude-opus-5-5", "high", 0], ["claude-fable-5-2", "high", 1]] as const) {
    const { dir, remove } = tempStudyDir();
    const path = join(dir, DB_FILE_NAME);
    try {
      const before = openDbFile(path, MIGRATIONS.filter((m) => m.version < 79));
      saveSetting(before, "file_sorter", model, effort);
      saveSetting(before, "note_writer", "claude-opus-5-5", "xhigh");
      before.close();
      const db = openDbFile(path);
      try {
        const kept = (job: string): number => (db.prepare("SELECT COUNT(*) AS n FROM model_settings WHERE job = ?").get(job) as { n: number }).n;
        assert.deepEqual([kept("file_sorter"), kept("note_writer")], [after, 1], model);
      } finally {
        db.close();
      }
    } finally {
      remove();
    }
  }
});

test("a choice made for a job is copied once to the calls that used to share it, and each is then chosen by itself", () => {
  const { dir, remove } = tempStudyDir();
  const path = join(dir, DB_FILE_NAME);
  try {
    // A study record from before the four jobs: the user chose a model for course planning and for note writing.
    const before = openDbFile(path, MIGRATIONS.filter((m) => m.version < 44));
    saveSetting(before, "course_planner", "claude-opus-5-5", "xhigh");
    saveSetting(before, "note_writer", "gpt-6.1-terra", "high");
    before.close();
    const db = openDbFile(path);
    try {
      const chosen = (job: (typeof SETTINGS_JOBS)[number]): [string, string] => [resolveSetting(db, job).model, resolveSetting(db, job).effort];
      assert.deepEqual(chosen("timetable_reader"), ["claude-opus-5-5", "xhigh"]);
      assert.deepEqual(chosen("formula_writer"), ["gpt-6.1-terra", "high"]);
      assert.deepEqual(chosen("problem_reader"), ["claude-fable-5-2", "high"], "no choice was made for Practice planning: the default");
      // From here on each job is chosen by itself.
      saveSetting(db, "timetable_reader", "claude-haiku-5-5", "medium");
      assert.deepEqual(chosen("timetable_reader"), ["claude-haiku-5-5", "medium"]);
      assert.deepEqual(chosen("course_planner"), ["claude-opus-5-5", "xhigh"]);
    } finally {
      db.close();
    }
  } finally {
    remove();
  }
});
