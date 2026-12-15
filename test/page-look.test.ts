// What a PDF page shows besides plain words (src/core/sources/page-look.ts): a picture or a drawing, maths in a maths font, or
// a scan with hidden recognised text; and the things drawn in the same place on most pages, which are left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, popGraphicsState, pushGraphicsState, rgb, setTextRenderingMode, StandardFonts, TextRenderingMode, type PDFPage } from "pdf-lib";
import { readPdfPages } from "../src/core/sources/pdf.ts";

const PROSE = "Binary search keeps a range of places where the item may be, and halves it at every step.";

function png(width: number, height: number): Uint8Array {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#3a7";
  ctx.fillRect(0, 0, width, height);
  return new Uint8Array(canvas.toBuffer("image/png"));
}

/** A PDF of letter-sized pages, each with a line of prose and whatever `draw` adds. */
async function pdfOf(draws: ((page: PDFPage, doc: PDFDocument) => Promise<void> | void)[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  for (const draw of draws) {
    const page = doc.addPage([612, 792]);
    page.drawText(PROSE, { x: 72, y: 720, size: 11, font });
    await draw(page, doc);
  }
  return doc.save();
}

const looksOf = async (bytes: Uint8Array): Promise<string[]> =>
  (await readPdfPages(bytes)).looks.map((l) => [l.scan ? "scan" : "", l.figure ? "figure" : "", l.formula ? "formula" : ""].filter((w) => w !== "").join("+") || "words");

test("a page's picture or drawing is found; prose, rules, a box behind text, bullets and two lone boxes are not", async () => {
  const bytes = await pdfOf([
    () => undefined,
    // A photograph.
    async (page, doc) => page.drawImage(await doc.embedPng(png(400, 300)), { x: 150, y: 300, width: 300, height: 220 }),
    // A diagram's circle, and a slanted line.
    (page) => {
      page.drawCircle({ x: 200, y: 400, size: 30, borderWidth: 1, borderColor: rgb(0, 0, 0) });
      page.drawLine({ start: { x: 230, y: 400 }, end: { x: 320, y: 470 }, thickness: 1 });
    },
    // A ruled table: thin lines only.
    (page) => {
      for (let i = 0; i < 6; i++) page.drawLine({ start: { x: 100, y: 500 - i * 20 }, end: { x: 400, y: 500 - i * 20 }, thickness: 0.5 });
      for (let i = 0; i < 4; i++) page.drawLine({ start: { x: 100 + i * 100, y: 500 }, end: { x: 100 + i * 100, y: 400 }, thickness: 0.5 });
    },
    // A code box across the text's width, and a list's small round bullets.
    (page) => {
      page.drawRectangle({ x: 60, y: 400, width: 490, height: 120, color: rgb(0.95, 0.95, 0.95) });
      for (let i = 0; i < 5; i++) page.drawCircle({ x: 80, y: 360 - i * 16, size: 2, color: rgb(0, 0, 0) });
    },
    // Three boxes of a flowchart.
    (page) => {
      for (let i = 0; i < 3; i++) page.drawRectangle({ x: 100 + i * 150, y: 400, width: 100, height: 40, borderWidth: 1, borderColor: rgb(0, 0, 0) });
    },
    // Two boxes side by side, alone.
    (page) => {
      for (let i = 0; i < 2; i++) page.drawRectangle({ x: 100 + i * 200, y: 400, width: 100, height: 40, borderWidth: 1, borderColor: rgb(0, 0, 0) });
    },
    // Two boxes joined by an arrow, whose head is a small triangle.
    (page) => {
      for (let i = 0; i < 2; i++) page.drawRectangle({ x: 100 + i * 200, y: 400, width: 100, height: 40, borderWidth: 1, borderColor: rgb(0, 0, 0) });
      page.drawLine({ start: { x: 200, y: 420 }, end: { x: 296, y: 420 }, thickness: 1 });
      page.drawSvgPath("M 0 0 L 6 3 L 0 6 Z", { x: 294, y: 423, color: rgb(0, 0, 0) });
    },
  ]);
  assert.deepEqual(await looksOf(bytes), ["words", "figure", "figure", "words", "words", "figure", "words", "figure"]);
});

test("maths set in a maths font makes a page of maths; a word or two of it does not", async () => {
  const doc = await PDFDocument.create();
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  const symbol = await doc.embedFont(StandardFonts.Symbol);
  for (const maths of ["αβγδεθ", "π"]) {
    const page = doc.addPage([612, 792]);
    page.drawText(PROSE, { x: 72, y: 720, size: 11, font: times });
    page.drawText(maths, { x: 72, y: 690, size: 11, font: symbol });
  }
  assert.deepEqual(await looksOf(await doc.save()), ["formula", "words"]);
});

test("a page that is a picture with hidden recognised text over it is a scan", async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawImage(await doc.embedPng(png(612, 792)), { x: 0, y: 0, width: 612, height: 792 });
  page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
  page.drawText(PROSE, { x: 72, y: 720, size: 11, font });
  page.pushOperators(popGraphicsState());
  // The same picture with the words printed over it, where a reader can see them, is a page of words on a picture.
  const seen = doc.addPage([612, 792]);
  seen.drawImage(await doc.embedPng(png(612, 792)), { x: 0, y: 0, width: 612, height: 792 });
  seen.drawText(PROSE, { x: 72, y: 720, size: 11, font });
  const read = await readPdfPages(await doc.save());
  assert.equal(read.pages[0], PROSE, "the hidden text is still taken out");
  assert.deepEqual(read.looks.map((l) => [l.scan, l.figure]), [[true, false], [false, true]]);
});

test("a logo and a rule in the same place on most pages are the pages' furniture, not figures", async () => {
  const logo = png(120, 40);
  const furnished = (extra?: (page: PDFPage, doc: PDFDocument) => Promise<void>) => async (page: PDFPage, doc: PDFDocument) => {
    page.drawImage(await doc.embedPng(logo), { x: 72, y: 740, width: 90, height: 30 });
    page.drawRectangle({ x: 72, y: 730, width: 468, height: 6, color: rgb(0.2, 0.3, 0.5) });
    page.drawCircle({ x: 560, y: 755, size: 12, color: rgb(0.2, 0.3, 0.5) });
    await extra?.(page, doc);
  };
  const bytes = await pdfOf([furnished(), furnished(), furnished(async (page, doc) => page.drawImage(await doc.embedPng(png(300, 200)), { x: 150, y: 300, width: 300, height: 200 })), furnished()]);
  assert.deepEqual(await looksOf(bytes), ["words", "words", "figure", "words"]);
  // In a file of fewer pages nothing counts as furniture: the same logo is a picture on each.
  assert.deepEqual(await looksOf(await pdfOf([furnished(), furnished()])), ["figure", "figure"]);
});
