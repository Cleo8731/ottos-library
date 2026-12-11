// Sample files the tours of the dummy app hand to it (scripts/design-tour/*.json): files for the inbox and the practice files, and two
// sketches and a workbook of working to add to a piece of work done on paper. They are made once, in the parent's `files` folder, which seed-design.ts leaves alone
// when it wipes the study folders.
import { createCanvas } from "@napi-rs/canvas";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { createZip } from "../src/core/study-record/zip.ts";

/** A PDF of one page; with no text it is a picture of a page, as a scan is. */
async function onePagePdf(text: string | null): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage();
  if (text === null) page.drawRectangle({ x: 60, y: 300, width: 300, height: 200 });
  else page.drawText(text, { x: 40, y: 700, size: 12, font });
  return pdf.save();
}

/**
 * The zips for the zip-intake tour: a course in four parts with a slide deck the app cannot read, a zip inside it, a Mac's __MACOSX folder
 * and the usual system files; and a second zip with a scanned PDF, which stays being read while calls are left waiting.
 */
async function writeSampleZips(dir: string): Promise<void> {
  const stage = join(dir, "zip-stage");
  rmSync(stage, { recursive: true, force: true });
  const put = (path: string, data: string | Uint8Array): void => {
    mkdirSync(join(stage, path, ".."), { recursive: true });
    writeFileSync(join(stage, path), data);
  };
  const top = "Algorithms course";
  put(`${top}/Part 1/Week 1/arrays.md`, "# Arrays\n\nAn array keeps items side by side, so any position is read in one step.\n");
  put(`${top}/Part 1/Week 2/searching.txt`, "Searching\n\nBinary search finds an item in a sorted list by halving the range. Two pointers walk a sorted array from both ends.\n");
  put(`${top}/Part 2/Week 3/sliding-windows.html`, "<html><head><title>Sliding windows</title></head><body><h1>Sliding windows</h1><p>A window slides over a sequence and keeps a running answer.</p></body></html>\n");
  put(`${top}/Part 2/Week 4/hashing.md`, "# Hashing\n\nA hash map turns a key into a position, so a lookup takes one step on average.\n");
  put(`${top}/Part 3/Week 5/counting.md`, "# Counting\n\nCount how often each item appears, then reason about the counts.\n");
  put(`${top}/Part 3/slides.pptx`, "a slide deck the app cannot read");
  put(`${top}/Part 4/Week 6/trees.md`, "# Trees\n\nVisit every node of a tree in a chosen order. A binary search tree keeps smaller items on the left.\n");
  put(`${top}/Part 4/Week 7/heaps.pdf`, await onePagePdf("Heaps. A heap keeps the smallest item at the top of the tree."));
  put(`${top}/Part 4/exam-topics.txt`, "Exam topics\n\nTrees, tree traversal, binary search trees and heaps are on the exam. Nothing from Parts 1 to 3.\n");
  put(`${top}/Part 4/earlier-years.zip`, "pretend zip");
  put(`${top}/Part 4/Thumbs.db`, "system file");
  put(`${top}/.DS_Store`, "system file");
  put(`__MACOSX/${top}/._arrays.md`, "system file");
  put(`__MACOSX/${top}/Part 1/._searching.txt`, "system file");
  await createZip(join(dir, "Algorithms.zip"), stage, [top, "__MACOSX"]);
  rmSync(stage, { recursive: true, force: true });
  put("Revision pack/Part 4/Week 8/revision-trees.md", "# Revision: trees\n\nBefore the exam, practise walking a tree in each order and say which order suits which question.\n");
  put("Revision pack/Part 4/Week 8/revision-heaps.txt", "Revision: heaps\n\nA heap keeps the smallest item at the top. Practise adding an item and removing the top.\n");
  put("Revision pack/Part 4/mock-exam.pdf", await onePagePdf("Mock exam. Question 1: walk this tree in order and list the items."));
  put("Revision pack/Part 4/answers.docx", "a document the app cannot read");
  await createZip(join(dir, "Revision-pack.zip"), stage, ["Revision pack"]);
  rmSync(stage, { recursive: true, force: true });
  put("Scans/past-paper-scan.pdf", await onePagePdf(null));
  put("Scans/cover-note.md", "# Cover note\n\nThe past paper below is a scan of the printed exam.\n");
  await createZip(join(dir, "Scanned-papers.zip"), stage, ["Scans"]);
  rmSync(stage, { recursive: true, force: true });
}

/** A small Excel workbook of working (a load balancer's weights worked out from each server's speed), the parts Excel needs to open it. */
async function writeWorkingXlsx(dir: string): Promise<void> {
  const stage = join(dir, "xlsx-stage");
  rmSync(stage, { recursive: true, force: true });
  const put = (path: string, data: string): void => {
    mkdirSync(join(stage, path, ".."), { recursive: true });
    writeFileSync(join(stage, path), data);
  };
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  put("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
  put("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  put("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets><sheet name="Weights" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  put("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);
  const row = (r: number, cells: string): string => `<row r="${r}">${cells}</row>`;
  const text = (ref: string, s: string): string => `<c r="${ref}" t="inlineStr"><is><t>${s}</t></is></c>`;
  const num = (ref: string, v: number, f?: string): string => `<c r="${ref}">${f === undefined ? "" : `<f>${f}</f>`}<v>${v}</v></c>`;
  put(
    "xl/worksheets/sheet1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${[
      row(1, text("A1", "Server") + text("B1", "Requests a second") + text("C1", "Weight")),
      row(2, text("A2", "Server 1") + num("B2", 400) + num("C2", 0.5, "B2/SUM(B$2:B$4)")),
      row(3, text("A3", "Server 2") + num("B3", 240) + num("C3", 0.3, "B3/SUM(B$2:B$4)")),
      row(4, text("A4", "Server 3") + num("B4", 160) + num("C4", 0.2, "B4/SUM(B$2:B$4)")),
    ].join("")}</sheetData></worksheet>`,
  );
  await createZip(join(dir, "working.xlsx"), stage, ["[Content_Types].xml", "_rels", "xl"]);
  rmSync(stage, { recursive: true, force: true });
}

export async function writeSampleFiles(parent: string): Promise<void> {
  const dir = join(parent, "files");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "sorting-lecture.md"), "# Sorting\n\nMerge sort splits a list in two, sorts each half and merges them. It takes O(n log n) time.\n\n## Quicksort\n\nQuicksort picks a pivot and puts smaller items before it.\n");
  writeFileSync(join(dir, "week-3-notes.txt"), "Week 3 notes\n\nA queue is first in, first out. A stack is last in, first out.\n");
  writeFileSync(join(dir, "reading.html"), "<html><head><title>A reading on hashing</title></head><body><h1>Hashing</h1><p>A hash function turns a key into a number.</p></body></html>\n");
  writeFileSync(join(dir, "slides.docx"), "not a real document\n");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText("Past paper 2023. Question 1. Explain why binary search needs a sorted list.", { x: 40, y: 700, size: 12, font });
  writeFileSync(join(dir, "past-paper.pdf"), await pdf.save());
  await writeSampleZips(dir);
  await writeWorkingXlsx(dir);
  for (const [n, label] of [[1, "Load balancer sketch"], [2, "Cache sketch"]] as const) {
    const canvas = createCanvas(900, 600);
    const g = canvas.getContext("2d");
    g.fillStyle = "#fbfaf4";
    g.fillRect(0, 0, 900, 600);
    g.strokeStyle = "#333333";
    g.lineWidth = 3;
    g.font = "26px sans-serif";
    g.fillStyle = "#333333";
    g.fillText(label, 40, 50);
    g.strokeRect(80, 120, 160, 80);
    for (const y of [80, 240, 400]) {
      g.strokeRect(380, y, 160, 80);
      g.beginPath();
      g.moveTo(240, 160);
      g.lineTo(380, y + 40);
      g.stroke();
    }
    g.fillText("clients", 100, 170);
    g.fillText(`server ${n}`, 400, 130);
    writeFileSync(join(dir, `sketch-${n}.png`), canvas.toBuffer("image/png"));
  }
}
