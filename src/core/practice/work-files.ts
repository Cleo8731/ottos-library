// The files a user adds to a written item's work besides pictures (the user, 2026-12-08: any file the model can read, such as a
// spreadsheet of the working for a finance problem): PDF, Excel (.xlsx), PowerPoint (.pptx), CSV, HTML, Markdown and plain text, the
// kinds the app already reads as sources of the user's own (sources/files.ts). Each is checked when it is added, kept exactly as given
// beside the item's pictures (images.ts), and read for a model only when a call needs it: a PDF goes as the PDF itself (Claude reads its
// pages; a Codex call draws them as pictures), and the others as their text, a workbook sheet by sheet and a deck slide by slide (office.ts).
import { extname } from "node:path";
import { systemClock, type Clock } from "../clock.ts";
import { decodeHtml, decodeText, plainText } from "../sources/files.ts";
import { htmlToText } from "../sources/html-to-text.ts";
import { NotOpenXml, readPptx, readXlsx } from "../sources/office.ts";
import { imageTypeOf, keepItemFile, MAX_IMAGE_BYTES, PICTURE_EXTENSION, type SavedImage } from "./images.ts";
import type { DocumentType, ImageRef } from "./work.ts";

const XLSX: DocumentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PPTX: DocumentType = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** The files besides pictures the app takes, by extension, with the extension each is kept under. */
const DOCUMENTS: Record<string, { type: DocumentType; extension: string }> = {
  ".pdf": { type: "application/pdf", extension: "pdf" },
  ".xlsx": { type: XLSX, extension: "xlsx" },
  ".pptx": { type: PPTX, extension: "pptx" },
  ".csv": { type: "text/csv", extension: "csv" },
  ".html": { type: "text/html", extension: "html" },
  ".htm": { type: "text/html", extension: "html" },
  ".md": { type: "text/markdown", extension: "md" },
  ".markdown": { type: "text/markdown", extension: "md" },
  ".txt": { type: "text/plain", extension: "txt" },
};

/** The kinds the app takes, as a refusal names them. */
export const KINDS_TAKEN = "pictures (PNG, JPEG, WebP or GIF), PDF, Excel (.xlsx), PowerPoint (.pptx), CSV, HTML, Markdown and text files";

/** Files in a format the app does not read, with what to save them as instead. */
const SAVE_AS: Record<string, string> = {
  ".xls": "Save it as .xlsx in Excel, then add that.",
  ".ppt": "Save it as .pptx in PowerPoint, then add that.",
  ".doc": "Save it as a PDF in Word, then add that.",
  ".docx": "Save it as a PDF in Word, then add that.",
};

type Refused = { ok: false; reason: string };
const refused = (reason: string): Refused => ({ ok: false, reason });

/**
 * Checks and saves a file added to a written item's work: a picture by its first bytes (its name may be wrong), any other file by its
 * extension, then checked by reading it, so a file the judge could not read is refused now with a plain sentence and not at Submit.
 * `number` makes the saved file's name unique among the item's files.
 */
export function saveWorkFile(studyDir: string, itemId: number, number: number, name: string, bytes: Uint8Array, clock: Clock = systemClock): SavedImage {
  const called = name.trim() === "" ? "That file" : `"${name.trim()}"`;
  if (bytes.length === 0) return refused(`${called} is empty.`);
  if (bytes.length > MAX_IMAGE_BYTES) return refused(`${called} is ${(bytes.length / 1_000_000).toFixed(1)} MB. The biggest the app takes is ${MAX_IMAGE_BYTES / 1_000_000} MB.`);
  const picture = imageTypeOf(bytes);
  if (picture !== null) return keepItemFile(studyDir, itemId, number, name, bytes, picture, PICTURE_EXTENSION[picture], clock);
  const dot = extname(name).toLowerCase();
  const doc = DOCUMENTS[dot];
  if (doc === undefined) {
    const instead = SAVE_AS[dot];
    return refused(instead === undefined ? `${called} is not a kind of file the app reads. It reads ${KINDS_TAKEN}.` : `${called} is in a format the app cannot read. ${instead}`);
  }
  const problem = unreadable(doc.type, bytes);
  if (problem !== null) return refused(`${called} ${problem}`);
  return keepItemFile(studyDir, itemId, number, name, bytes, doc.type, doc.extension, clock);
}

/** Why a file of this kind cannot be read, as the end of a sentence that starts with its name; null when it can be. */
function unreadable(type: DocumentType, bytes: Uint8Array): string | null {
  if (type === "application/pdf") return new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-" ? null : "is not a PDF the app can open.";
  if (type === XLSX || type === PPTX) {
    const program = type === XLSX ? "Excel" : "PowerPoint";
    try {
      workFileText(type, bytes);
      return null;
    } catch (e) {
      if (!(e instanceof NotOpenXml)) throw e;
      return `could not be opened as ${type === XLSX ? "an Excel" : "a PowerPoint"} file. It may be protected by a password: open it in ${program} and save it again.`;
    }
  }
  return looksLikeText(bytes) ? null : "is not a text file the app can read.";
}

/** A text file has no zero bytes, except one in UTF-16, which says so in its first two bytes. */
function looksLikeText(bytes: Uint8Array): boolean {
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  return utf16 || !bytes.includes(0);
}

/**
 * A saved work file as text for a model: a workbook's sheets cell by cell with each formula (the formulas are the working), a deck's
 * slides in order, a web page's words, or a text file as it is. Null for a picture or a PDF, which a model reads as themselves. Throws
 * NotOpenXml for a workbook or a deck that cannot be opened.
 */
export function workFileText(type: ImageRef["mediaType"], bytes: Uint8Array): string | null {
  switch (type) {
    case XLSX:
      return readXlsx(bytes, "cells").text;
    case PPTX:
      return readPptx(bytes).text;
    case "text/html":
      return htmlToText(decodeHtml(bytes)).text;
    case "text/markdown":
    case "text/csv":
    case "text/plain":
      return plainText(decodeText(bytes));
    default:
      return null;
  }
}

/** What a work file that is not a picture is, in words for a prompt: "an Excel workbook, as text…". */
export function workFileWhat(type: ImageRef["mediaType"]): string {
  if (type === XLSX) return 'an Excel workbook, as text: each sheet\'s name, then its rows, one line each, every filled cell as its address and the value Excel last saved, then its formula in brackets when it has one; the cells of a row are joined by " | "';
  if (type === PPTX) return "a PowerPoint deck, as text: each slide's words in order, then its speaker notes";
  if (type === "application/pdf") return "a PDF";
  if (type === "text/csv") return "a CSV file";
  if (type === "text/html") return "a web page, as text";
  return "a text file";
}
