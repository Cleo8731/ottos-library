// Reading the text out of Excel (.xlsx), PowerPoint (.pptx) and Word (.docx) files, for taking them as sources (files.ts).
//
// All three are zip files of XML parts (Office Open XML). The zip is read in memory with node:zlib, so no package is needed, and only the parts
// that hold text are inflated, never the pictures. A workbook becomes one block per sheet, each row its cells joined by " | ", so a model
// reads the table as rows and columns; a cell gives the value Excel last saved (for a formula, its result), and a date shows as Excel's day
// number, since the format that makes it a date lives in the styles, which are not read. A presentation becomes one block per slide, in
// the slides' order, its paragraphs one per line (a table's cells included), then the slide's speaker notes. A Word document becomes
// its paragraphs in order, a heading marked the way Markdown marks one, a table one line per row, then its footnotes and endnotes.
// Pictures and charts have no text and are left out.
import { inflateRawSync } from "node:zlib";
import { posix } from "node:path";

/** A file that is not a zip, or whose zip is broken: an encrypted Office file, or an old binary .xls or .ppt given a new name. */
export class NotOpenXml extends Error {}

/** The entries of a zip held in memory, by name; only the ones `want` keeps are inflated. Office writes them stored or deflated. */
export function zipEntries(bytes: Uint8Array, want: (name: string) => boolean): Map<string, Uint8Array> {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Map<string, Uint8Array>();
  try {
    // The end record sits at the very end, after a comment of at most 65,535 bytes.
    let end = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        end = i;
        break;
      }
    }
    if (end < 0) throw new NotOpenXml("no zip end record");
    const count = buf.readUInt16LE(end + 10);
    let at = buf.readUInt32LE(end + 16);
    for (let n = 0; n < count; n++) {
      if (buf.readUInt32LE(at) !== 0x02014b50) throw new NotOpenXml("broken zip directory");
      const method = buf.readUInt16LE(at + 10);
      const size = buf.readUInt32LE(at + 20);
      const nameLength = buf.readUInt16LE(at + 28);
      const local = buf.readUInt32LE(at + 42);
      const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
      at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
      if (!want(name)) continue;
      if (buf.readUInt32LE(local) !== 0x04034b50) throw new NotOpenXml("broken zip entry");
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      if (method === 0) out.set(name, new Uint8Array(data));
      else if (method === 8) out.set(name, new Uint8Array(inflateRawSync(data)));
    }
  } catch (e) {
    if (e instanceof NotOpenXml) throw e;
    throw new NotOpenXml(e instanceof Error ? e.message : String(e));
  }
  return out;
}

// ---- XML, read with patterns: Office's parts are machine-written, one element shape each ----------------------------------------------

/** XML's escapes turned back into characters. */
export function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const lower = e.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith("#")) return String.fromCodePoint(parseInt(lower.slice(1), 10));
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[lower] ?? "";
  });
}

/** Every element named `tag` (with or without a namespace prefix such as "a:"): its attributes and its inner XML ("" when it is empty). */
function elements(xml: string, tag: string): { attrs: string; inner: string }[] {
  const re = new RegExp(`<(?:\\w+:)?${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, "g");
  return [...xml.matchAll(re)].map((m) => ({ attrs: m[1] ?? "", inner: m[2] ?? "" }));
}

/** An attribute's value; `name` may carry a prefix pattern, as "\\w+:id" for a relationship id. */
function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return m === null ? null : unescapeXml(m[1] as string);
}

/** The text runs inside a piece of XML, joined: every <t> element (a:t in slides, t in a workbook). */
function runs(xml: string): string {
  return elements(xml, "t")
    .map((t) => unescapeXml(t.inner))
    .join("");
}

const text = (parts: Map<string, Uint8Array>, name: string): string => {
  const b = parts.get(name);
  return b === undefined ? "" : new TextDecoder("utf-8").decode(b);
};

/** A part's relationships (its .rels file), by id: the target part's full name in the zip. */
function relationships(parts: Map<string, Uint8Array>, partName: string): Map<string, { target: string; type: string }> {
  const dir = posix.dirname(partName);
  const rels = text(parts, posix.join(dir, "_rels", `${posix.basename(partName)}.rels`));
  const out = new Map<string, { target: string; type: string }>();
  for (const r of elements(rels, "Relationship")) {
    const id = attr(r.attrs, "Id");
    const target = attr(r.attrs, "Target");
    if (id === null || target === null || attr(r.attrs, "TargetMode") === "External") continue;
    out.set(id, { target: target.startsWith("/") ? target.slice(1) : posix.normalize(posix.join(dir, target)), type: attr(r.attrs, "Type") ?? "" });
  }
  return out;
}

/** The title the file's own properties give, if any. */
function ownTitle(parts: Map<string, Uint8Array>): string | null {
  const t = elements(text(parts, "docProps/core.xml"), "title")[0];
  const title = t === undefined ? "" : unescapeXml(t.inner).trim();
  return title === "" ? null : title;
}

// ---- Excel --------------------------------------------------------------------------------------------------------------------------

/** "B" is column 1, "AA" is column 26: a cell reference's letters as a column index from 0. */
function columnOf(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Column index 0 as "A", 26 as "AA": the letters of a cell reference. */
function columnName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/**
 * A workbook's sheets as text: "Sheet: <name>", then its rows, cells joined by " | ", empty rows left out. Read as a "table" (a source to
 * learn from) a row is its cells' values in column order. Read as "cells" (work the learner hands in, where how a number was reached is
 * the work) each filled cell is its address and value, then its formula in brackets when it has one: "B4: 1102.5 (=B2*(1+B3)^2)". Excel
 * keeps a formula copied down a column only in the first cell of the run, so the others name that cell: "(the formula of C3, copied here)".
 */
export function readXlsx(bytes: Uint8Array, how: "table" | "cells" = "table"): { title: string | null; text: string } {
  const parts = zipEntries(bytes, (n) => n.endsWith(".xml") || n.endsWith(".rels"));
  const workbook = text(parts, "xl/workbook.xml");
  if (workbook === "") throw new NotOpenXml("no workbook part");
  const shared = elements(text(parts, "xl/sharedStrings.xml"), "si").map((si) => runs(si.inner.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "")));
  const rels = relationships(parts, "xl/workbook.xml");
  const blocks: string[] = [];
  for (const sheet of elements(workbook, "sheet")) {
    const name = attr(sheet.attrs, "name") ?? "Sheet";
    const part = rels.get(attr(sheet.attrs, "\\w+:id") ?? "")?.target;
    if (part === undefined) continue;
    const lines: string[] = [];
    // A copied formula's number (si), with the cell that holds its text.
    const sharedFormulas = new Map<string, string>();
    let rowNumber = 0;
    for (const row of elements(text(parts, part), "row")) {
      rowNumber = Number(attr(row.attrs, "r") ?? rowNumber + 1);
      const cells: string[] = [];
      let next = 0;
      for (const c of elements(row.inner, "c")) {
        const ref = attr(c.attrs, "r");
        const col = ref === null ? next : columnOf(ref);
        next = col + 1;
        const type = attr(c.attrs, "t");
        const v = elements(c.inner, "v")[0];
        const raw = v === undefined ? "" : unescapeXml(v.inner);
        const value = (type === "s" ? (shared[Number(raw)] ?? "") : type === "inlineStr" ? runs(c.inner) : type === "b" ? (raw === "1" ? "TRUE" : "FALSE") : raw).replace(/\s*\n\s*/g, " ").trim();
        if (how === "table") {
          cells[col] = value;
          continue;
        }
        const address = ref ?? `${columnName(col)}${rowNumber}`;
        const f = elements(c.inner, "f")[0];
        const formulaText = f === undefined ? "" : unescapeXml(f.inner).trim();
        const si = f === undefined ? null : attr(f.attrs, "si");
        if (si !== null && formulaText !== "") sharedFormulas.set(si, address);
        const formula = formulaText !== "" ? ` (=${formulaText})` : si !== null && sharedFormulas.has(si) ? ` (the formula of ${sharedFormulas.get(si)}, copied here)` : "";
        if (value !== "" || formula !== "") cells[col] = `${address}: ${value}${formula}`;
      }
      const filled = Array.from(cells, (x) => x ?? "");
      if (how === "cells") {
        const kept = filled.filter((x) => x !== "");
        if (kept.length > 0) lines.push(kept.join(" | "));
        continue;
      }
      while (filled.length > 0 && filled[filled.length - 1] === "") filled.pop();
      if (filled.length > 0) lines.push(filled.join(" | "));
    }
    if (lines.length > 0) blocks.push([`Sheet: ${name}`, ...lines].join("\n"));
  }
  return { title: ownTitle(parts), text: blocks.join("\n\n") };
}

// ---- PowerPoint ---------------------------------------------------------------------------------------------------------------------

/**
 * A slide part's paragraphs, one per line, empty ones left out; a line break inside a paragraph stays a line break. The slide's number,
 * a field a slide or its notes page shows, is not part of the text.
 */
function paragraphs(xml: string): string[] {
  return elements(xml.replace(/<(?:\w+:)?fld\b[^>]*type="slidenum"[\s\S]*?<\/(?:\w+:)?fld>/g, ""), "p")
    .map((p) =>
      runs(p.inner.replace(/<(?:\w+:)?br\b[^>]*\/>/g, "<a:t>\n</a:t>"))
        .replace(/[ \t]+/g, " ")
        .trim(),
    )
    .filter((line) => line !== "");
}

/** A presentation's slides as text, in their order: "Slide <n>", its paragraphs, then "Speaker notes:" and the notes. */
export function readPptx(bytes: Uint8Array): { title: string | null; text: string } {
  const parts = zipEntries(bytes, (n) => n.endsWith(".xml") || n.endsWith(".rels"));
  const presentation = text(parts, "ppt/presentation.xml");
  if (presentation === "") throw new NotOpenXml("no presentation part");
  const rels = relationships(parts, "ppt/presentation.xml");
  const blocks: string[] = [];
  let n = 0;
  for (const id of elements(presentation, "sldId")) {
    const part = rels.get(attr(id.attrs, "\\w+:id") ?? "")?.target;
    if (part === undefined) continue;
    n += 1;
    const lines = paragraphs(text(parts, part));
    const notesPart = [...relationships(parts, part).values()].find((r) => r.type.endsWith("/notesSlide"))?.target;
    const notes = notesPart === undefined ? [] : paragraphs(text(parts, notesPart));
    const block = [`Slide ${n}`, ...lines];
    if (notes.length > 0) block.push("Speaker notes:", ...notes);
    if (block.length > 1) blocks.push(block.join("\n"));
  }
  return { title: ownTitle(parts), text: blocks.join("\n\n") };
}

// ---- Word ---------------------------------------------------------------------------------------------------------------------------

/** One paragraph or one table of a Word part, in the part's order. A table ends at its own end tag, so its paragraphs stay inside it. */
const WORD_BLOCK = /<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>|<w:p(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:p>)/g;

/** A Word paragraph's text: its runs, a tab for a tab and a line break for a break. Text a tracked change deleted is not in a run, so it is left out. */
function wordRuns(inner: string): string {
  const marked = inner
    .replace(/<w:tab(?:\s[^>]*)?\/>/g, "<w:t>\t</w:t>")
    .replace(/<w:(?:br|cr)(?:\s[^>]*)?\/>/g, "<w:t>\n</w:t>")
    .replace(/<w:noBreakHyphen(?:\s[^>]*)?\/>/g, "<w:t>-</w:t>");
  return runs(marked)
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/** A paragraph's heading level, 1 to 6, from its outline level or its style ("Heading 2", "Title"); 0 for body text. */
function headingLevel(inner: string): number {
  const properties = elements(inner, "pPr")[0]?.inner ?? "";
  const outline = /<w:outlineLvl\s[^>]*w:val="(\d+)"/.exec(properties);
  if (outline !== null && Number(outline[1]) <= 5) return Number(outline[1]) + 1;
  const style = /<w:pStyle\s[^>]*w:val="([^"]+)"/.exec(properties)?.[1] ?? "";
  if (/^title$/i.test(style)) return 1;
  const heading = /^heading\s?([1-6])$/i.exec(style);
  return heading === null ? 0 : Number(heading[1]);
}

/** A Word part's text: each paragraph a block (a heading as "## ...", a list item as "- ..."), each table a block of rows with the cells joined by " | ". */
function wordText(xml: string): string {
  // A drawn text box is written twice, the second time for older programs: that copy is dropped.
  const body = xml.replace(/<mc:Fallback(?:\s[^>]*)?>[\s\S]*?<\/mc:Fallback>/g, "");
  const blocks: { text: string; listItem: boolean }[] = [];
  for (const [block] of body.matchAll(WORD_BLOCK)) {
    if (block.startsWith("<w:tbl")) {
      const rows = elements(block, "tr")
        .map((row) =>
          elements(row.inner, "tc")
            .map((cell) =>
              elements(cell.inner, "p")
                .map((p) => wordRuns(p.inner).replace(/\s*\n\s*/g, " "))
                .filter((t) => t !== "")
                .join(" "),
            )
            .join(" | "),
        )
        .filter((row) => row.replace(/[\s|]/g, "") !== "");
      if (rows.length > 0) blocks.push({ text: rows.join("\n"), listItem: false });
      continue;
    }
    const inner = elements(block, "p")[0]?.inner ?? "";
    const text = wordRuns(inner);
    if (text === "") continue;
    const level = headingLevel(inner);
    const listItem = level === 0 && /<w:numPr[\s>]/.test(inner);
    blocks.push({ text: level > 0 ? `${"#".repeat(level)} ${text}` : listItem ? `- ${text}` : text, listItem });
  }
  // The items of one list stay on neighbouring lines; everything else is parted by a blank line.
  return blocks.map((b, i) => (i === 0 ? "" : b.listItem && blocks[i - 1]?.listItem === true ? "\n" : "\n\n") + b.text).join("");
}

/** A Word document's text, in its order, then its footnotes and its endnotes. Headers and footers, which repeat on every page, are left out. */
export function readDocx(bytes: Uint8Array): { title: string | null; text: string } {
  const notes = [
    { part: "word/footnotes.xml", heading: "Footnotes:" },
    { part: "word/endnotes.xml", heading: "Endnotes:" },
  ];
  const parts = zipEntries(bytes, (n) => n === "word/document.xml" || n === "docProps/core.xml" || notes.some((x) => x.part === n));
  const document = text(parts, "word/document.xml");
  if (document === "") throw new NotOpenXml("no document part");
  const blocks = [wordText(document)];
  for (const { part, heading } of notes) {
    const words = wordText(text(parts, part));
    if (words !== "") blocks.push(`${heading}\n${words}`);
  }
  return { title: ownTitle(parts), text: blocks.filter((b) => b !== "").join("\n\n") };
}
