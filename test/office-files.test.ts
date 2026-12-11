import { test } from "node:test";
import assert from "node:assert/strict";
import { FileRefused, readFileSource } from "../src/core/sources/files.ts";
import { readDocx, readPptx, readXlsx, zipEntries } from "../src/core/sources/office.ts";
import { zip } from "./helpers/office-zip.ts";

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A workbook of two sheets, listed in an order that is not their file names' order, with shared, inline, rich, boolean and formula cells. */
const WORKBOOK = zip({
  "[Content_Types].xml": "<Types/>",
  "docProps/core.xml": `<cp:coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Week 3 problems</dc:title></cp:coreProperties>`,
  "xl/workbook.xml": `<workbook xmlns:r="${REL}"><sheets><sheet name="Answers &amp; marks" sheetId="2" r:id="rId2"/><sheet name="Questions" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
  "xl/sharedStrings.xml": `<sst><si><t>Question</t></si><si><r><t>Find the </t></r><r><rPr><b/></rPr><t>mean</t></r><rPh><t>ignored</t></rPh></si><si><t xml:space="preserve">Answer</t></si></sst>`,
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Marks</t></is></c></row><row r="2"/><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" s="1"/><c r="C3"><v>4</v></c></row></sheetData></worksheet>`,
  "xl/worksheets/sheet2.xml": `<x:worksheet xmlns:x="x"><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>2</x:v></x:c><x:c r="B1" t="b"><x:v>1</x:v></x:c><x:c r="C1"><x:f>SUM(A2:A3)</x:f><x:v>7.5</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
  "xl/media/image1.png": "not read",
});

/** A presentation of two slides, in the order the presentation lists (not the files'), with a table, a line break and speaker notes. */
const DECK = zip(
  {
    "ppt/presentation.xml": `<p:presentation xmlns:p="p" xmlns:r="${REL}"><p:sldIdLst><p:sldId id="257" r:id="rId3"/><p:sldId id="256" r:id="rId2"/></p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": `<Relationships><Relationship Id="rId2" Type="${REL}/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="${REL}/slide" Target="slides/slide2.xml"/><Relationship Id="rId9" Type="${REL}/hyperlink" Target="https://example.com" TargetMode="External"/></Relationships>`,
    "ppt/slides/slide2.xml": `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Caching</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>Hit rate = hits </a:t></a:r><a:r><a:t>/ reads</a:t></a:r><a:br/><a:r><a:t>second line</a:t></a:r></a:p><a:p/></p:txBody></p:sp><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Reads &lt; 800</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></p:spTree></p:cSld></p:sld>`,
    "ppt/slides/_rels/slide2.xml.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`,
    "ppt/notesSlides/notesSlide1.xml": `<p:notes><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Ask who has seen a cache miss.</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody><a:p><a:fld id="{1}" type="slidenum"><a:t>1</a:t></a:fld></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
    "ppt/slides/slide1.xml": `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Summary</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  },
  ["ppt/slides/slide1.xml"],
);

test("an Excel workbook reads as one block per sheet in the workbook's order, rows as cells joined by bars, empty rows and pictures left out", () => {
  const read = readXlsx(WORKBOOK);
  assert.equal(read.title, "Week 3 problems");
  assert.equal(read.text, ["Sheet: Answers & marks", "Answer | TRUE | 7.5", "", "Sheet: Questions", "Question |  | Marks", "Find the mean |  | 4"].join("\n"));
});

test("read as cells, a workbook gives each filled cell's address and value and its formula, a formula copied down naming the cell that holds it", () => {
  assert.equal(readXlsx(WORKBOOK, "cells").text, ["Sheet: Answers & marks", "A1: Answer | B1: TRUE | C1: 7.5 (=SUM(A2:A3))", "", "Sheet: Questions", "A1: Question | C1: Marks", "A3: Find the mean | C3: 4"].join("\n"));
  const copied = zip({
    "xl/workbook.xml": `<workbook xmlns:r="${REL}"><sheets><sheet name="Loan" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1"><v>1000</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">A1*1.05</f><v>1050</v></c></row><row r="2"><c r="A2"><v>2000</v></c><c r="B2"><f t="shared" si="0"/><v>2100</v></c></row></sheetData></worksheet>`,
  });
  assert.equal(readXlsx(copied, "cells").text, ["Sheet: Loan", "A1: 1000 | B1: 1050 (=A1*1.05)", "A2: 2000 | B2: 2100 (the formula of B1, copied here)"].join("\n"));
});

test("a PowerPoint deck reads slide by slide in the deck's order: paragraphs, a table's cells, line breaks, then the speaker notes without the slide number", () => {
  const read = readPptx(DECK);
  assert.equal(read.title, null);
  assert.equal(read.text, ["Slide 1", "Caching", "Hit rate = hits / reads", "second line", "Reads < 800", "Speaker notes:", "Ask who has seen a cache miss.", "", "Slide 2", "Summary"].join("\n"));
});

test("only the parts asked for are inflated from a zip", () => {
  const parts = zipEntries(WORKBOOK, (n) => n === "xl/workbook.xml");
  assert.deepEqual([...parts.keys()], ["xl/workbook.xml"]);
});

test("Excel and PowerPoint files are taken as sources; the old formats and a broken file are refused with what to do", async () => {
  const sheet = await readFileSource("Week 3.xlsx", WORKBOOK);
  assert.equal(sheet.title, "Week 3 problems");
  assert.equal(sheet.originalExtension, "xlsx");
  assert.match(sheet.contentType, /spreadsheetml/);
  const deck = await readFileSource("Lecture 4 - Caching.pptx", DECK);
  assert.equal(deck.title, "Lecture 4 - Caching");
  assert.equal(deck.originalExtension, "pptx");
  assert.match(deck.text, /^Slide 1\nCaching/);
  await assert.rejects(readFileSource("old.ppt", new Uint8Array([1, 2, 3])), (e: unknown) => e instanceof FileRefused && /PowerPoint's old format.*Save it as \.pptx \(or PDF\) in PowerPoint/.test(e.message));
  await assert.rejects(readFileSource("old.xls", new Uint8Array([1, 2, 3])), (e: unknown) => e instanceof FileRefused && /Excel's old format/.test(e.message));
  await assert.rejects(readFileSource("locked.xlsx", new Uint8Array(4000).fill(7)), (e: unknown) => e instanceof FileRefused && /could not be opened as an Excel file.*password/.test(e.message));
  await assert.rejects(readFileSource("notes.pages", new Uint8Array([1])), (e: unknown) => e instanceof FileRefused && /It reads HTML, Markdown, text, PDF, Excel \(\.xlsx\), PowerPoint \(\.pptx\) and Word \(\.docx\) files\./.test(e.message));
});

/** A Word document: a title, headings, body text with a tab and a line break, a list, a table, a deleted run, a text box written twice, and a footnote. */
const W = `xmlns:w="w" xmlns:mc="mc"`;
const LETTER = zip({
  "[Content_Types].xml": "<Types/>",
  "docProps/core.xml": `<cp:coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Problem set 2</dc:title></cp:coreProperties>`,
  "word/document.xml": `<w:document ${W}><w:body>
    <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Problem set 2</w:t></w:r></w:p>
    <w:p w:rsidR="00A1"><w:pPr><w:pStyle w:val="Heading2"/><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">Bonds &amp; </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>yields</w:t></w:r></w:p>
    <w:p/>
    <w:p><w:r><w:t>Question 1.</w:t><w:tab/><w:t>Price a bond.</w:t><w:br/><w:t>Show your work.</w:t></w:r><w:del><w:r><w:delText>Old words.</w:delText></w:r></w:del></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Face value 1,000</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Coupon 5%</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Year</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Cash</w:t></w:r></w:p><w:p><w:r><w:t>flow</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>50</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    <w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:r><w:t>Answers</w:t></w:r></w:p>
    <w:p><w:r><mc:AlternateContent><mc:Choice><w:t>In a box.</w:t></mc:Choice><mc:Fallback><w:t>In a box.</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p>
    <w:sectPr/></w:body></w:document>`,
  "word/footnotes.xml": `<w:footnotes ${W}><w:footnote w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:id="1"><w:p><w:r><w:t>Assume annual coupons.</w:t></w:r></w:p></w:footnote></w:footnotes>`,
  "word/header1.xml": `<w:hdr ${W}><w:p><w:r><w:t>ECON 101</w:t></w:r></w:p></w:hdr>`,
  "word/media/image1.png": "not read",
});

test("a Word document reads in its order: headings marked, a list, a table by rows, then its footnotes; deleted words and the header left out", async () => {
  assert.equal(
    readDocx(LETTER).text,
    ["# Problem set 2", "## Bonds & yields", "Question 1.\tPrice a bond.\nShow your work.", "- Face value 1,000\n- Coupon 5%", "Year | Cash flow\n1 | 50", "# Answers", "In a box.", "Footnotes:\nAssume annual coupons."].join("\n\n"),
  );
  const taken = await readFileSource("PS2.docx", LETTER);
  assert.deepEqual([taken.title, taken.originalExtension], ["Problem set 2", "docx"]);
  assert.match(taken.contentType, /wordprocessingml/);
  await assert.rejects(readFileSource("old.doc", new Uint8Array([1, 2, 3])), (e: unknown) => e instanceof FileRefused && /Word's old format.*Save it as \.docx \(or PDF\) in Word/.test(e.message));
  await assert.rejects(readFileSource("locked.docx", new Uint8Array(4000).fill(7)), (e: unknown) => e instanceof FileRefused && /could not be opened as a Word file.*password.*save it again as \.docx/.test(e.message));
});
