// Practice, handwriting on paper (PD-27, PD-34): the ink's saved shape, the pictures made from the pages, how the judge is told about them
// and what it writes back, and what the result screen is given. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { itemScreen, resultView } from "../src/core/practice/item-screen.ts";
import { waitingItem } from "../src/core/practice/items.ts";
import { asTyped } from "../src/core/practice/item-context.ts";
import { checkJudgeOutput, unreadWork, type JudgeOutput } from "../src/core/practice/judge.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { patchWork, workOf } from "../src/core/practice/work.ts";
import { INK_PAGE, parseInk, readInk, type InkDoc } from "../src/shared/ink.ts";
import { goodVerdict, writtenRig, type Answer, type Behaviour, type PracticeRig } from "./helpers/practice-fixture.ts";

const db = (r: PracticeRig) => r.f.study.db;
/** A distinct picture for each (width, height): the pages must differ so a change of page is a change of bytes. */
const png = (w = 20, h = 10): Uint8Array => new Uint8Array(createCanvas(w, h).toBuffer("image/png"));
const INK: InkDoc = { version: 2, pages: [[{ points: [10, 20, 0.5, 30, 40, 0.7] }], [{ points: [1, 2, 1] }, { points: [] }]] };

// ---- The saved shape -----------------------------------------------------------------------------------------------

test("parseInk reads a well formed document and returns null for anything else, so a bad saved value never breaks the item screen", () => {
  assert.deepEqual(parseInk(JSON.stringify(INK)), INK);
  assert.deepEqual(parseInk(JSON.stringify({ version: 2, pages: [] })), { version: 2, pages: [] });
  assert.deepEqual(parseInk(JSON.stringify({ version: 1, pages: [[{ points: [1, 2, 3] }]] })), { version: 2, pages: [[{ points: [1, 2, 3] }]] }, "a page saved before the drawing tools");
  assert.equal(parseInk(null), null);
  assert.equal(parseInk(""), null);
  assert.equal(parseInk("{not json"), null);
  assert.equal(parseInk("[]"), null);
  assert.equal(parseInk(JSON.stringify({ version: 3, pages: [] })), null, "another version");
  assert.equal(parseInk(JSON.stringify({ version: 1, pages: [[{ kind: "label", id: "a", x: 1, y: 2, text: "x" }]] })), null, "a shape in a document from before the drawing tools");
  assert.equal(parseInk(JSON.stringify({ version: 1 })), null, "no pages");
  assert.equal(parseInk(JSON.stringify({ version: 1, pages: [{}] })), null, "a page that is not a list of strokes");
  assert.equal(parseInk(JSON.stringify({ version: 1, pages: [[{ points: [1, 2] }]] })), null, "points that are not x, y, pressure triples");
  assert.equal(parseInk(JSON.stringify({ version: 1, pages: [[{ points: [1, 2, "x"] }]] })), null, "a point that is not a number");
  assert.equal(parseInk(JSON.stringify({ version: 1, pages: [[{ pts: [1, 2, 3] }]] })), null, "a stroke with no points");
  assert.equal(parseInk(JSON.stringify({ version: 1, pages: [[null]] })), null);
  assert.deepEqual(readInk({ version: 1, pages: [[{ points: [1, 2, 3], extra: true }]] }), { version: 2, pages: [[{ points: [1, 2, 3] }]] });
  assert.deepEqual(INK_PAGE, { width: 1000, height: 1414 });
});

test("migration 31 adds the ink column to the work", async () => {
  assert.ok(MIGRATIONS.some((m) => m.version === 31));
  const r = await writtenRig();
  try {
    const cols = (db(r).prepare("PRAGMA table_info(practice_work)").all() as { name: string }[]).map((c) => c.name);
    assert.ok(cols.includes("ink"));
  } finally {
    r.dispose();
  }
});

// ---- A paper item with handwriting ---------------------------------------------------------------------------------

interface Made {
  r: PracticeRig;
  d: PracticeDoing;
  itemId: number;
  entryId: number;
  /** What every judge call was given. */
  judged: { prompt: string; images: number }[];
}

/** The Two pointers item, made a paper item, with a doing object over it. */
async function paperRig(judge?: (n: number) => Answer): Promise<Made> {
  const judged: Made["judged"] = [];
  const behaviour: Behaviour = {
    judge: (n, prompt, images) => {
      judged.push({ prompt, images });
      return judge?.(n) ?? goodVerdict();
    },
  };
  const r = await writtenRig(behaviour);
  const entry = entryByKey(db(r), "cd", "two-pointers")!;
  const item = waitingItem(db(r), entry.id)!;
  db(r).prepare("UPDATE practice_items SET content = json_set(content, '$.workspace', 'paper') WHERE id = ?").run(item.id);
  const d = new PracticeDoing({ db: db(r), studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
  return { r, d, itemId: item.id, entryId: entry.id, judged };
}

const screenOf = (m: Made) => {
  const item = waitingItem(db(m.r), m.entryId)!;
  return itemScreen(db(m.r), entryByKey(db(m.r), "cd", "two-pointers")!, item);
};

test("ink saved with the work comes back on the item screen, and a saved judge answer goes when the ink changes but not when the same ink is sent again", async () => {
  const m = await paperRig();
  try {
    assert.equal(screenOf(m).work.ink, null);
    assert.deepEqual(m.d.saveWork(m.itemId, { ink: INK }), { ok: true });
    assert.deepEqual(screenOf(m).work.ink, INK);
    assert.deepEqual(workOf(db(m.r), m.itemId)?.ink, INK);

    patchWork(db(m.r), m.itemId, { judge: { record: null, score: 0.5 } });
    m.d.saveWork(m.itemId, { ink: INK });
    assert.notEqual(workOf(db(m.r), m.itemId)?.judge, null, "the same ink changes nothing");
    m.d.saveWork(m.itemId, { ink: { version: 2, pages: [[{ points: [5, 5, 1] }]] } });
    assert.equal(workOf(db(m.r), m.itemId)?.judge, null, "changed ink makes the kept answer out of date, as changed words do");

    m.d.saveWork(m.itemId, { ink: null });
    assert.equal(screenOf(m).work.ink, null);
    // A saved value that is not well formed reads as no handwriting.
    db(m.r).prepare("UPDATE practice_work SET ink = ? WHERE item_id = ?").run("{broken", m.itemId);
    assert.equal(screenOf(m).work.ink, null);
  } finally {
    m.r.dispose();
  }
});

test("new pictures of the same ink keep a kept judge answer: the pages are drawn from the ink, and only a change to the ink drops it", async () => {
  const m = await paperRig();
  try {
    m.d.saveWork(m.itemId, { ink: INK });
    m.d.saveInkPages(m.itemId, [png(11, 11)]);
    patchWork(db(m.r), m.itemId, { judge: { record: null, score: 0.5 } });
    const redrawn = m.d.saveInkPages(m.itemId, [png(14, 14)]);
    assert.equal(redrawn.ok, true);
    assert.equal(workOf(db(m.r), m.itemId)?.judge?.score, 0.5, "the kept answer stays when the same ink is drawn again");
    m.d.saveWork(m.itemId, { ink: { version: 2, pages: [[{ points: [5, 5, 1] }]] } });
    assert.equal(workOf(db(m.r), m.itemId)?.judge, null);
  } finally {
    m.r.dispose();
  }
});

test("savePracticeInkPages replaces the page pictures in order, keeps photos, deletes the old page files, and an empty list takes the pages off", async () => {
  const m = await paperRig();
  try {
    const dir = m.r.f.study.dir;
    const photo = m.d.addImage(m.itemId, "desk.png", png(30, 30));
    assert.equal(photo.ok, true);

    const first = m.d.saveInkPages(m.itemId, [png(11, 11), png(12, 12)]);
    assert.equal(first.ok, true);
    const firstImages = (first as { ok: true; images: { id: number; name: string; page?: number }[] }).images;
    assert.deepEqual(firstImages.map((i) => [i.name, i.page]), [["desk.png", undefined], ["Handwritten page 1", 1], ["Handwritten page 2", 2]]);
    const oldFiles = workOf(db(m.r), m.itemId)!.images.filter((i) => i.page !== undefined).map((i) => i.file);
    assert.equal(oldFiles.length, 2);
    assert.ok(oldFiles.every((f) => existsSync(join(dir, f))));
    assert.equal(workOf(db(m.r), m.itemId)!.images[1]!.mediaType, "image/png");

    // The same pictures again change nothing: the ids and the files stay.
    const again = m.d.saveInkPages(m.itemId, [png(11, 11), png(12, 12)]);
    assert.deepEqual((again as { ok: true; images: unknown[] }).images, firstImages);

    // Different pictures, and one page fewer: the old page files go, the photo stays.
    const second = m.d.saveInkPages(m.itemId, [png(13, 13)]);
    assert.deepEqual((second as { ok: true; images: { name: string }[] }).images.map((i) => i.name), ["desk.png", "Handwritten page 1"]);
    assert.ok(oldFiles.every((f) => !existsSync(join(dir, f))));
    const photoFile = workOf(db(m.r), m.itemId)!.images.find((i) => i.page === undefined)!.file;
    assert.ok(existsSync(join(dir, photoFile)));
    assert.equal(m.d.imageData(m.itemId, (second as { ok: true; images: { id: number }[] }).images[1]!.id)?.startsWith("data:image/png;base64,"), true);

    const kept = workOf(db(m.r), m.itemId)!.images.filter((i) => i.page !== undefined).map((i) => i.file);
    const none = m.d.saveInkPages(m.itemId, []);
    assert.deepEqual((none as { ok: true; images: { name: string }[] }).images.map((i) => i.name), ["desk.png"]);
    assert.ok(kept.every((f) => !existsSync(join(dir, f))));
    assert.ok(existsSync(join(dir, photoFile)));
    assert.equal(screenOf(m).work.images.length, 1);

    // A picture that is not one is refused and leaves what was there.
    const bad = m.d.saveInkPages(m.itemId, [png(14, 14), new Uint8Array([1, 2, 3])]);
    assert.equal(bad.ok, false);
    assert.deepEqual(workOf(db(m.r), m.itemId)!.images.map((i) => i.name), ["desk.png"]);
  } finally {
    m.r.dispose();
  }
});

test("handwriting is for a written item, typed or on paper, and not for code", async () => {
  const r = await writtenRig();
  try {
    const entry = entryByKey(db(r), "cd", "two-pointers")!;
    const item = waitingItem(db(r), entry.id)!;
    const d = new PracticeDoing({ db: db(r), studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
    assert.equal(item.content.workspace, "text_box");
    assert.equal(d.saveInkPages(item.id, [png()]).ok, true, "a typed item takes handwritten pages (the user, 2026-12-06)");
    db(r).prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...item.content, workspace: "code_box" }), item.id);
    assert.deepEqual(d.saveInkPages(item.id, [png()]), { ok: false, reason: "Handwriting is only for a written answer, not for code." });
  } finally {
    r.dispose();
  }
});

// ---- The judge ---------------------------------------------------------------------------------------------------------------

test("pages alone are work to submit; the judge is told which pictures are the pages and writes out what it read, and the record keeps it", async () => {
  const m = await paperRig((): Answer => goodVerdict({ read: "Page 1: $x = 2$, so $2x = 4$." }));
  try {
    assert.equal(m.d.saveInkPages(m.itemId, [png(11, 11), png(12, 12)]).ok, true);
    const done = await m.d.submit(m.itemId);
    assert.equal(done.ok, true);
    assert.equal(m.judged.length, 1);
    const prompt = m.judged[0]!.prompt;
    assert.equal(m.judged[0]!.images, 2);
    assert.match(prompt, /wrote 2 pages by hand/);
    assert.match(prompt, /pictures named as the handwritten pages, in this order: Handwritten page 1, Handwritten page 2/);
    assert.match(prompt, /write out in read what you read/);
    assert.match(prompt, /LaTeX between \$ signs/);
    assert.doesNotMatch(prompt, /a photo to show their paper work/);

    const attemptId = (done as { ok: true; attemptId: number }).attemptId;
    const view = resultView(db(m.r), attemptId)!;
    assert.equal(view.read, "Page 1: $x = 2$, so $2x = 4$.");
    assert.deepEqual(view.handwritten.map((i) => [i.name, i.page]), [["Handwritten page 1", 1], ["Handwritten page 2", 2]]);
    assert.equal(view.added.length, 0);
    assert.equal(view.itemId, m.itemId);
    // The window loads a finished item's pages with getPracticeImage(itemId, id).
    for (const page of view.handwritten) assert.equal(m.d.imageData(view.itemId, page.id)?.startsWith("data:image/png;base64,"), true);
  } finally {
    m.r.dispose();
  }
});

test("shapes drawn with the pad's tools reach the judge in words after the pictures; pen strokes alone add nothing", async () => {
  const m = await paperRig();
  try {
    const drawn: InkDoc = {
      version: 2,
      pages: [
        [
          { kind: "box", id: "c", x: 0, y: 0, width: 200, height: 100, text: "Client", w: 3.4 },
          { kind: "oval", id: "s", x: 400, y: 0, width: 200, height: 100, text: "Store", w: 3.4 },
          { kind: "line", id: "a", a: { x: 205, y: 50, to: "c" }, b: { x: 395, y: 50, to: "s" }, head: "end", w: 3.4 },
          { points: [1, 1, 0.5, 2, 2, 0.5] },
        ],
      ],
    };
    m.d.saveWork(m.itemId, { ink: drawn });
    m.d.saveInkPages(m.itemId, [png(11, 11)]);
    await m.d.submit(m.itemId);
    const prompt = m.judged[0]!.prompt;
    assert.match(prompt, /THE PARTS OF THE HANDWRITTEN PAGES DRAWN WITH THE PAD'S TOOLS/);
    assert.match(prompt, /Page 1: the box "Client"; the oval "Store"; an arrow from the box "Client" to the oval "Store"; and 1 stroke written with the pen\./);
  } finally {
    m.r.dispose();
  }
  const pen = await paperRig();
  try {
    pen.d.saveWork(pen.itemId, { ink: INK });
    pen.d.saveInkPages(pen.itemId, [png(11, 11)]);
    await pen.d.submit(pen.itemId);
    assert.doesNotMatch(pen.judged[0]!.prompt, /DRAWN WITH THE PAD'S TOOLS/);
  } finally {
    pen.r.dispose();
  }
});

test("photos beside pages: the photo comes first and is described as a photo, the result counts only photos as photos, and pages come back in page order", async () => {
  const m = await paperRig((): Answer => goodVerdict({ read: "Two lines of algebra." }));
  try {
    assert.equal(m.d.addImage(m.itemId, "desk.png", png(30, 30)).ok, true);
    assert.equal(m.d.saveInkPages(m.itemId, [png(11, 11)]).ok, true);
    assert.equal(m.d.addImage(m.itemId, "late.png", png(31, 31)).ok, true);
    const done = await m.d.submit(m.itemId);
    const prompt = m.judged[0]!.prompt;
    assert.equal(m.judged[0]!.images, 3);
    assert.match(prompt, /The learner added 2 photos to show their paper work/);
    assert.match(prompt, /wrote a page by hand/);
    assert.match(prompt, /It is the picture named as the handwritten page, in this order: Handwritten page 1/);
    const view = resultView(db(m.r), (done as { ok: true; attemptId: number }).attemptId)!;
    assert.equal(view.added.length, 2);
    assert.deepEqual(view.handwritten.map((i) => i.page), [1]);
  } finally {
    m.r.dispose();
  }
});

test("without pages the judge's prompt and record are as they were: no read, nothing handwritten", async () => {
  const m = await paperRig((): Answer => goodVerdict({ read: "Made up, with no page to read." }));
  try {
    assert.equal(m.d.addImage(m.itemId, "desk.png", png(30, 30)).ok, true);
    const done = await m.d.submit(m.itemId);
    assert.equal(done.ok, true);
    const prompt = m.judged[0]!.prompt;
    assert.doesNotMatch(prompt, /by hand/);
    assert.doesNotMatch(prompt, /\bread\b.*what you read/);
    const view = resultView(db(m.r), (done as { ok: true; attemptId: number }).attemptId)!;
    assert.deepEqual([view.read, view.handwritten, view.added.length], [null, [], 1]);
    const attempt = db(m.r).prepare("SELECT judge FROM practice_attempts WHERE item_id = ?").get(m.itemId) as { judge: string };
    assert.equal("read" in JSON.parse(attempt.judge), false);
  } finally {
    m.r.dispose();
  }
});

test("a judge answer with pages but no reading is refused and asked for again; with no pages the reading is not required", () => {
  const answer = (read: string): JudgeOutput => ({ read, finalAnswer: null, reference: null, verdicts: [1, 2, 3].map((point) => ({ point, covered: true, why: "ok" })), reasons: "Fine.", yours: null, slower: false, wentWrong: "", weak: [] });
  const ctx = { existing: ["a", "b", "c"], mode: "judge", referenceCosts: false } as const;
  assert.deepEqual(checkJudgeOutput(answer(""), ctx), []);
  assert.deepEqual(checkJudgeOutput(answer("x"), { ...ctx, pages: true }), []);
  assert.match(checkJudgeOutput(answer("  "), { ...ctx, pages: true })[0] ?? "", /^read: /);
});

// ---- The work as it was handed in ----------------------------------------------------------------------------------------------

test("typed work reaches the judge and the result screen as typed: the first line keeps its indent, and only blank lines before it go", async () => {
  const m = await paperRig();
  try {
    const typed = "\n\n    x = 2\n    so 2x = 4\n  ";
    m.d.saveWork(m.itemId, { code: typed });
    const done = await m.d.submit(m.itemId);
    assert.equal(done.ok, true);
    assert.match(m.judged[0]!.prompt, /\n {4}x = 2\n {4}so 2x = 4\n/, "the indent of the first line is kept");
    assert.doesNotMatch(m.judged[0]!.prompt, /\n\n\n {4}x = 2/, "the blank lines before it go");
    const view = resultView(db(m.r), (done as { ok: true; attemptId: number }).attemptId)!;
    assert.deepEqual(view.typed, { text: typed, as: "text", language: null }, "the result screen shows exactly what was handed in");
    assert.equal(view.words, null);
  } finally {
    m.r.dispose();
  }
});

test("a file of the work that cannot be read stops the judge, named, and nothing counts; with it taken off the work is judged", async () => {
  const m = await paperRig();
  try {
    m.d.saveWork(m.itemId, { code: "Two lines of working." });
    assert.equal(m.d.addImage(m.itemId, "desk.png", png(30, 30)).ok, true);
    const lost = workOf(db(m.r), m.itemId)!.images[0]!;
    rmSync(join(m.r.f.study.dir, lost.file));
    const refused = await m.d.submit(m.itemId);
    assert.equal(refused.ok, false);
    assert.equal((refused as { reason: string }).reason, '"desk.png" could not be read. Take it off and add it again, or type that part of your work.');
    assert.equal(m.judged.length, 0, "the judge never ran without it");
    assert.equal(attemptsCount(m), 0, "nothing counts");
    assert.equal(m.d.removeImage(m.itemId, lost.id).ok, true);
    const done = await m.d.submit(m.itemId);
    assert.equal(done.ok, true);
    assert.equal(m.judged.length, 1);
  } finally {
    m.r.dispose();
  }
});

test("unreadWork names one file or several", () => {
  assert.equal(unreadWork(["a.png", "b.xlsx"]), 'These could not be read: "a.png", "b.xlsx". Take them off and add them again, or type that part of your work.');
});

test("asTyped drops only the blank lines before the work and the space after it", () => {
  assert.equal(asTyped("\n \n  def f():\n    return 1\n\n"), "  def f():\n    return 1");
  assert.equal(asTyped("one line"), "one line");
  assert.equal(asTyped(" \n "), "");
});

const attemptsCount = (m: Made): number => (db(m.r).prepare("SELECT COUNT(*) AS n FROM practice_attempts WHERE item_id = ?").get(m.itemId) as { n: number }).n;
