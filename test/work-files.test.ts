// The files a user adds to a written item's work besides pictures (work-files.ts): which are taken, which are refused and with what to do,
// and the text a model reads from each.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { saveWorkFile, workFileText } from "../src/core/practice/work-files.ts";
import { zip } from "./helpers/office-zip.ts";

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** A workbook of one sheet whose second cell is a formula, as the working of a finance problem is. */
const WORKING = zip({
  "xl/workbook.xml": `<workbook xmlns:r="${REL}"><sheets><sheet name="NPV" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1"><v>0.08</v></c><c r="B1"><f>NPV(A1,C1:C3)</f><v>257.71</v></c></row></sheetData></worksheet>`,
});

function inFolder(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "otto-work-files-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a picture is taken by its first bytes whatever its name; a workbook, a PDF and a text file by their extension, kept as given", () => {
  inFolder((dir) => {
    const png = new Uint8Array(createCanvas(20, 10).toBuffer("image/png"));
    const picture = saveWorkFile(dir, 7, 1, "board.txt", png);
    assert.equal(picture.ok && picture.ref.mediaType, "image/png");
    const sheet = saveWorkFile(dir, 7, 2, "working.xlsx", WORKING);
    assert.equal(sheet.ok && sheet.ref.mediaType, XLSX);
    assert.deepEqual(sheet.ok && new Uint8Array(readFileSync(join(dir, sheet.ref.file))), WORKING, "kept exactly as given");
    const pdf = saveWorkFile(dir, 7, 3, "Answers.PDF", new TextEncoder().encode("%PDF-1.7 rest"));
    assert.equal(pdf.ok && pdf.ref.mediaType, "application/pdf");
    const csv = saveWorkFile(dir, 7, 4, "flows.csv", new TextEncoder().encode("year,flow\n1,100\n"));
    assert.equal(csv.ok && csv.ref.mediaType, "text/csv");
  });
});

test("a file the judge could not read is refused when it is added, with what to do instead", () => {
  inFolder((dir) => {
    const reason = (name: string, bytes: Uint8Array): string => {
      const saved = saveWorkFile(dir, 7, 1, name, bytes);
      assert.equal(saved.ok, false, name);
      return saved.ok ? "" : saved.reason;
    };
    assert.match(reason("essay.docx", new Uint8Array([1, 2])), /"essay\.docx" is in a format the app cannot read\. Save it as a PDF in Word, then add that\./);
    assert.match(reason("old.xls", new Uint8Array([1, 2])), /Save it as \.xlsx in Excel/);
    assert.match(reason("song.mp3", new Uint8Array([1, 2])), /is not a kind of file the app reads\. It reads pictures \(PNG, JPEG, WebP or GIF\), PDF, Excel/);
    assert.match(reason("locked.xlsx", new Uint8Array(400).fill(7)), /could not be opened as an Excel file\. It may be protected by a password/);
    assert.match(reason("fake.pdf", new TextEncoder().encode("hello")), /is not a PDF the app can open/);
    assert.match(reason("binary.txt", new Uint8Array([104, 0, 105])), /is not a text file the app can read/);
    assert.match(reason("empty.csv", new Uint8Array(0)), /"empty\.csv" is empty\./);
  });
});

test("a model reads a workbook cell by cell with its formulas, a web page as its words, and a PDF or picture as itself", () => {
  assert.equal(workFileText(XLSX, WORKING), "Sheet: NPV\nA1: 0.08 | B1: 257.71 (=NPV(A1,C1:C3))");
  assert.equal(workFileText("text/html", new TextEncoder().encode("<html><body><h1>Working</h1><p>NPV is 257.71.</p></body></html>"))?.includes("NPV is 257.71."), true);
  assert.equal(workFileText("text/plain", new TextEncoder().encode("r = 8%\n")), "r = 8%");
  assert.equal(workFileText("application/pdf", new Uint8Array([1])), null);
  assert.equal(workFileText("image/png", new Uint8Array([1])), null);
});
