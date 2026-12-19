// Answers that fit the problem, stage E, part 1 (docs/later.md): every picture sent to a model is named; the problem's drawn figures go to
// the models that read the problem; a page of the pad can be drawn over one of them; and a final answer may be a drawing, on the pad's one
// page or as a picture the learner added, which only the judge decides and the result screen shows. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { attachedName, pictureIndex } from "../src/core/calls/attachment-names.ts";
import { promptFor } from "../src/core/calls/claude-call.ts";
import { ANSWER_PICTURE_NAME, answerGiven, answerText, describeAnswer, drawingFrom, emptyAnswer, fitAnswer, keyAnswer, shortRecord, type AnswerRecord, type StructuredEditor } from "../src/shared/answer-record.ts";
import { compareFinal, type FinalAnswerItem } from "../src/core/practice/answer-key.ts";
import { checkItemOutput, type ItemCheckContext, type ItemOutput } from "../src/core/practice/item-writer.ts";
import { PageReads } from "../src/core/practice/shapes.ts";
import { describeDrawing, INK_PAGE, readInk, shownSheets, underPlace, withPageAdded, withPageRemoved, type InkDoc } from "../src/shared/ink.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { resultView } from "../src/core/practice/item-screen.ts";
import { figureAttachments, workAttachments } from "../src/core/practice/item-context.ts";
import { itemById, waitingItem } from "../src/core/practice/items.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { hasShownWork, workOf } from "../src/core/practice/work.ts";
import { keepText } from "../src/core/figures/kept.ts";
import { itemFigures } from "../src/shared/figures.ts";
import { goodItem, goodVerdict, writtenRig, type Answer, type PracticeRig } from "./helpers/practice-fixture.ts";
import { SVG } from "./helpers/figures-rig.ts";

const png = (w = 20, h = 10): Uint8Array => new Uint8Array(createCanvas(w, h).toBuffer("image/png"));
const STROKE = { points: [10, 20, 0.5, 30, 40, 0.7] };
const DRAWING: StructuredEditor = { kind: "drawing", on: null };
const OVER: StructuredEditor = { kind: "drawing", on: "f1" };

// ---- Every picture is named ------------------------------------------------------------------------------------------------

test("each attachment is named with its pictures counted across the request, and Codex and Gemini get the names as a list", () => {
  assert.equal(attachedName({ kind: "images", label: "the page that shows the problem's figure", pictures: 1 }, 1), "Picture 1: the page that shows the problem's figure");
  assert.equal(attachedName({ kind: "images", label: "2 handwritten pages the learner wrote in the app", pictures: 2 }, 3), "Pictures 3 to 4: 2 handwritten pages the learner wrote in the app");
  assert.equal(attachedName({ kind: "pdf", label: "the file \"a.pdf\" the learner added", pictures: 0 }, 1), "A PDF: the file \"a.pdf\" the learner added");
  assert.equal(
    pictureIndex([
      { kind: "images", label: "a", pictures: 1 },
      { kind: "pdf", label: "b", pictures: 3 },
      { kind: "images", label: "c", pictures: 0 },
    ]),
    "The pictures attached to this request, in their order:\n- Picture 1: a\n- Pictures 2 to 4: b (a picture of each page)",
  );
  assert.equal(pictureIndex([]), "");
});

test("Claude gets each name just before its pictures, and the request's own words last", async () => {
  const image = { data: png(), mediaType: "image/png" as const };
  const made = promptFor({ prompt: "Judge the work.", attachments: [{ kind: "images", images: [image], label: "the problem's figure marked figure:f1" }, { kind: "text", text: "A FILE", label: "x" }, { kind: "images", images: [image, image], label: "2 handwritten pages" }] });
  assert.notEqual(typeof made, "string");
  const blocks: { type: string; text?: string }[] = [];
  for await (const m of made as AsyncIterable<{ message: { content: { type: string; text?: string }[] } }>) blocks.push(...m.message.content);
  assert.deepEqual(
    blocks.map((b) => (b.type === "text" ? b.text : b.type)),
    ["[Picture 1: the problem's figure marked figure:f1]", "image", "A FILE", "[Pictures 2 to 3: 2 handwritten pages]", "image", "image", "Judge the work."],
  );
});

// ---- A page drawn over one of the problem's figures ----------------------------------------------------------------------

test("a page can be drawn over one of the problem's figures: kept page by page, read back, and named for the judge", () => {
  const blank: InkDoc = { version: 2, pages: [[STROKE]] };
  const over = withPageAdded(blank, "f1");
  assert.deepEqual(over.under, [null, "f1"]);
  assert.deepEqual(withPageAdded(blank, null), { version: 2, pages: [[STROKE], []] }, "no figure anywhere: no list of them");
  over.pages[1] = [STROKE];
  assert.deepEqual(readInk(JSON.parse(JSON.stringify(over))), over, "saved and read back");
  assert.deepEqual(readInk({ version: 2, pages: [[]], under: ["../etc"] }), { version: 2, pages: [[]] }, "anything but a mark's id is a blank page");
  assert.deepEqual(withPageRemoved(over, 1), { version: 2, pages: [[STROKE]] });
  assert.deepEqual(withPageRemoved(over, 0).under, ["f1"]);
  assert.deepEqual(
    shownSheets(over).map((s) => s.under),
    [null, "f1"],
  );
  assert.equal(describeDrawing(over), "Page 2 is drawn over the problem's figure marked figure:f1: the figure, in black, is the problem's; the learner's marks are the blue ones.");
  assert.equal(describeDrawing(blank), null, "pen strokes on blank pages need no words");
});

test("a figure under a page has twice the size it would have on an A4 sheet, centred at the top, never past the margins or most of the page", () => {
  const small = underPlace(119.06, 59.53);
  assert.ok(Math.abs(small.width - 400) < 0.5 && Math.abs(small.height - 200) < 0.5, "a figure a fifth of an A4 sheet wide takes two fifths of the page");
  assert.equal(small.x, (INK_PAGE.width - small.width) / 2);
  const tall = underPlace(100, 1000);
  assert.ok(Math.abs(tall.height - INK_PAGE.height * 0.6) < 1e-9, "a tall figure leaves the page's lower part for working");
  const huge = underPlace(2000, 500);
  assert.ok(huge.width <= INK_PAGE.width - 120 + 1e-9 && huge.x >= 60 - 1e-9, "a figure wider than the page is made smaller");
  assert.ok(Math.abs(huge.width / huge.height - 4) < 1e-9, "keeping its shape");
});

// ---- A final answer that is a drawing ------------------------------------------------------------------------------------

test("a drawn answer is one page, over the figure the box gives, or a picture the learner chose; code never decides it", () => {
  const empty = emptyAnswer(OVER) as Extract<AnswerRecord, { kind: "drawing" }>;
  assert.deepEqual(empty, { v: 1, kind: "drawing", ink: { version: 2, pages: [[]], under: ["f1"] }, upload: null });
  assert.equal(answerGiven(empty, OVER), false);
  assert.equal(answerText(empty, OVER), "");
  const drawn = { ...empty, ink: { version: 2 as const, pages: [[STROKE], [STROKE]], under: ["f1", null] } };
  const fitted = fitAnswer(drawn, OVER);
  assert.deepEqual(fitted, { v: 1, kind: "drawing", ink: { version: 2, pages: [[STROKE]], under: ["f1"] }, upload: null }, "one page only");
  assert.equal(answerGiven(fitted!, OVER), true);
  assert.equal(answerText(fitted!, OVER), "A drawing");
  assert.equal(shortRecord(fitted!, OVER), "A drawing");
  assert.match(describeAnswer(fitted!, OVER), /the picture named "the learner's final answer"\. It is drawn over the problem's figure marked figure:f1: the figure, in black, is the problem's; the learner's marks are the blue ones\./);
  const chosen = fitAnswer({ ...empty, upload: 4 }, OVER)!;
  assert.equal(answerText(chosen, OVER), "A picture you added");
  assert.doesNotMatch(describeAnswer(chosen, OVER), /drawn over/, "a picture the learner added is not on the pad's page");
  assert.equal(fitAnswer({ ...empty, upload: -1 }, OVER), null);
  assert.equal(fitAnswer({ ...empty, ink: { pages: "no" } }, OVER), null);
  // A page from Handwrite keeps the figure it was drawn over, even another than the box's.
  assert.deepEqual((fitAnswer(drawingFrom([STROKE], "f2"), OVER) as Extract<AnswerRecord, { kind: "drawing" }>).ink.under, ["f2"]);
  assert.deepEqual((fitAnswer(drawingFrom([STROKE], null), OVER) as Extract<AnswerRecord, { kind: "drawing" }>).ink.under, undefined);

  assert.equal(keyAnswer(DRAWING, ["a parabola opening upward"]), null, "a drawing's key is words");
  const item: FinalAnswerItem = { workspace: "paper", checks: ["answer_key"], answerKey: ["a parabola opening upward", "its vertex at (1, -2)"], answerKind: { kind: "drawing", several: false, form: null }, answerEditor: DRAWING };
  assert.equal(compareFinal(item, "A drawing", false, fitAnswer(drawingFrom([STROKE], null), DRAWING)), "judge");
  assert.equal(compareFinal(item, "a parabola opening upward, its vertex at (1, -2)", false, null), "judge", "not even text that copies the key");
});

// ---- The writer ------------------------------------------------------------------------------------------------------------

const ctx = (over: Partial<ItemCheckContext> = {}): ItemCheckContext => ({
  spec: { origin: "written", bank: null, name: null, url: null, like: "A problem about the idea.", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "paper", checks: ["answer_key"] },
  readFrom: null,
  hasSourceSolution: false,
  codeLanguage: null,
  reads: new PageReads(),
  runs: undefined,
  figures: { canDraw: true, offers: [] },
  ...over,
});
const out = (over: Answer): ItemOutput => goodItem({ basis: "writer_answer", ...over }) as unknown as ItemOutput;
const problemsOf = (o: ItemOutput): string => checkItemOutput(o, ctx()).join(" | ");

test("the writer may ask for a drawing: over a figure only the statement marks, its kind drawing, its key words", () => {
  const sketch = (over: Answer = {}) =>
    out({
      statement: "Sketch $y = (x - 1)^2 - 2$ on these axes.\n\n![axes from -3 to 3](figure:f1)",
      figures: [{ id: "f1", notice: "The grid lines at every whole number.", details: "Axes from -3 to 3 on both.", hidden: "", sameAs: null }],
      answerKey: ["a parabola opening upward", "its vertex at (1, -2)"],
      answerKind: { kind: "drawing", several: false, form: null },
      answerEditor: OVER,
      handIn: null,
      ...over,
    });
  assert.equal(problemsOf(sketch()), "");
  assert.match(problemsOf(sketch({ answerEditor: { kind: "drawing", on: "f2" } })), /answerEditor\.on: the statement has no figure marked figure:f2/);
  assert.match(problemsOf(sketch({ answerKind: { kind: "meaning", several: false, form: null } })), /answerKind: the drawing box holds a drawing, so its kind is drawing/);
  assert.match(problemsOf(sketch({ answerEditor: { kind: "text" } })), /answerEditor: an answer of the kind drawing is handed in as a drawing/);
  assert.match(problemsOf(sketch({ answerKey: [""] })), /answerKey: a drawing takes its key in words/);
});

// ---- Handing a drawn answer in -----------------------------------------------------------------------------------------------

interface Made {
  r: PracticeRig;
  d: PracticeDoing;
  itemId: number;
  entryId: number;
  judged: { prompt: string; images: number }[];
}

/** The Two pointers item made a paper item whose final answer is a drawing, over its figure f1, with the figure kept and drawn. */
async function drawnRig(): Promise<Made> {
  const judged: Made["judged"] = [];
  const r = await writtenRig({
    judge: (_n, prompt, images) => {
      judged.push({ prompt, images });
      return goodVerdict({ verdicts: [], reasons: "", read: "Page 1: the vertex worked out as (1, -2).", finalAnswer: { verdict: "right", why: "It shows both features.", readAs: "a parabola with its vertex at (1, -2)" } });
    },
  });
  const db = r.f.study.db;
  const entry = entryByKey(db, "cd", "two-pointers")!;
  const item = waitingItem(db, entry.id)!;
  const content = { ...item.content, workspace: "paper", checks: ["answer_key"], statement: "Sketch $y = (x - 1)^2 - 2$ on these axes.\n\n![axes from -3 to 3](figure:f1)", answerKey: ["a parabola opening upward", "its vertex at (1, -2)"], answerKind: { kind: "drawing", several: false, form: null }, answerEditor: OVER, handIn: null };
  db.prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify(content), item.id);
  const figure = { id: "f1", shows: "axes from -3 to 3", notice: "The grid.", claims: [], details: "", drawn: { tikz: "x", by: "test", effort: "none", at: "2026-12-18T00:00:00Z" } };
  keepText(db, itemFigures(item.id), { subject: "cd", title: "Sketch", about: "A problem.", text: content.statement }, [{ figure, svg: SVG }]);
  const d = new PracticeDoing({ db, studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
  return { r, d, itemId: item.id, entryId: entry.id, judged };
}

test("the models that read the problem see the figures the app drew for it, each named by its mark", async () => {
  const m = await drawnRig();
  try {
    const item = itemById(m.r.f.study.db, m.itemId)!;
    const attached = await figureAttachments(m.r.f.study.db, m.r.f.study.dir, item);
    assert.equal(attached.length, 1);
    const only = attached[0]!;
    assert.equal(only.kind, "images");
    assert.equal(only.label, "the problem's figure marked figure:f1 in the statement, as the learner sees it (it shows axes from -3 to 3)");
    assert.ok(only.kind === "images" && only.images[0]!.data.length > 100, "drawn into a picture");
  } finally {
    m.r.dispose();
  }
});

test("a drawn answer is saved as its own picture, kept apart from the pages and the photos, judged as the named final answer, and shown on the result", async () => {
  const m = await drawnRig();
  const db = m.r.f.study.db;
  try {
    const record = drawingFrom([STROKE], "f1");
    assert.deepEqual(m.d.saveWork(m.itemId, { finalRecord: record }), { ok: true });
    assert.equal(workOf(db, m.itemId)?.finalAnswer, "A drawing");
    const saved = m.d.saveAnswerPicture(m.itemId, png(30, 30));
    assert.ok(saved.ok && saved.images.some((i) => i.answer === true && i.name === "Final answer, drawn"));
    // The pages saved after it leave it in place; the same picture again changes nothing.
    assert.ok(m.d.saveInkPages(m.itemId, [png(12, 12)]).ok);
    assert.ok(workOf(db, m.itemId)!.images.some((i) => i.answer === true), "saving the pages keeps the answer's picture");
    const before = workOf(db, m.itemId)!.images.find((i) => i.answer === true)!.file;
    m.d.saveAnswerPicture(m.itemId, png(30, 30));
    assert.equal(workOf(db, m.itemId)!.images.find((i) => i.answer === true)!.file, before);
    // Only the answer's picture beside the answer is no work shown.
    const work = workOf(db, m.itemId)!;
    assert.equal(hasShownWork({ code: "", images: work.images.filter((i) => i.page === undefined) }), false);

    const attached = await workAttachments(m.r.f.study.dir, work);
    assert.deepEqual(attached.map((a) => a.label), [ANSWER_PICTURE_NAME, "a handwritten page the learner wrote in the app"]);

    const result = await m.d.submit(m.itemId);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(m.judged.length, 1, "the judge decides a drawing");
    const prompt = m.judged[0]!.prompt;
    assert.match(prompt, /THE LEARNER'S FINAL ANSWER\n\[The learner's final answer is a drawing made on the app's pad: the picture named "the learner's final answer"\. It is drawn over the problem's figure marked figure:f1/);
    assert.match(prompt, /a parabola opening upward, its vertex at \(1, -2\)/);
    const seen = m.r.model.seen.at(-1)!;
    assert.deepEqual(seen.names, ["Picture 1: the problem's figure marked figure:f1 in the statement, as the learner sees it (it shows axes from -3 to 3)", "Picture 2: the learner's final answer", "Picture 3: a handwritten page the learner wrote in the app"]);

    const attempt = db.prepare("SELECT id FROM practice_attempts WHERE item_id = ? ORDER BY id DESC").get(m.itemId) as { id: number };
    const view = resultView(db, attempt.id)!;
    assert.equal(view.answerPicture?.answer, true);
    assert.deepEqual([view.added.length, view.handwritten.length], [0, 1]);
  } finally {
    m.r.dispose();
  }
});

test("a picture the learner added can be the drawn answer: sent as the final answer, not again as a photo", async () => {
  const m = await drawnRig();
  const db = m.r.f.study.db;
  try {
    const added = m.d.addImage(m.itemId, "sketch.png", png(40, 40));
    const other = m.d.addImage(m.itemId, "notes.png", png(41, 40));
    assert.ok(added.ok && other.ok);
    const id = added.images[0]!.id;
    m.d.saveWork(m.itemId, { finalRecord: { ...drawingFrom([], null), upload: id } as AnswerRecord });
    const work = workOf(db, m.itemId)!;
    assert.equal(work.finalAnswer, "A picture you added");
    const attached = await workAttachments(m.r.f.study.dir, work);
    assert.deepEqual(attached.map((a) => a.label), [ANSWER_PICTURE_NAME, "a screenshot the learner added"]);
  } finally {
    m.r.dispose();
  }
});
