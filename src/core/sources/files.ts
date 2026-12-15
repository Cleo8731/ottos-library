// Taking a file the user gives as a source of their own (M40, M39.1): HTML (including a
// browser's "Save page as"), Markdown, plain text, PDF, Excel (.xlsx), PowerPoint (.pptx) and Word (.docx). The file is saved as a "yours"
// source under a subject, the way a web page is: the original file, the text taken out of
// it, and a record (SourceStore).
//
// Text comes out as it is for Markdown and plain text (a Markdown file's pictures are kept with it, and each one's line becomes
// a mark in the text: pictures.ts), through the same converter as web
// pages for HTML, and page by page for a PDF (PDF.js; a page with no text is a picture,
// which a model reads once, see scan.ts; a page whose text loses what it shows is kept to be
// shown as printed, see page-look.ts), and sheet by sheet, slide by slide or paragraph by paragraph for Excel,
// PowerPoint and Word (office.ts). A file the app cannot read is refused with one plain sentence the
// panel shows; or, where the caller asks for it (`keepUnread`), kept as it is, because a problem may need a file that
// has no text to read: a data set, starter code, a recording.
import { extname } from "node:path";
import { htmlToText } from "./html-to-text.ts";
import { isTextless, joinPages, PdfUnreadable, readPdfPages } from "./pdf.ts";
import { ScanFailed, type PageReader, type ReadPage } from "./page-reader.ts";
import { ScanCache } from "./scan-cache.ts";
import { NotOpenXml, readDocx, readPptx, readXlsx } from "./office.ts";
import { FILE_TYPES, type FileType } from "../../shared/inbox.ts";
import { keepPictures, type BesideReader, type SourcePicture } from "./pictures.ts";
import type { AddedSource, SourceStore } from "./store.ts";


/** The largest file the app takes; a scan of a long book is the largest thing in daily use. */
export const MAX_FILE_BYTES = 250_000_000;
/** A file with less text than this has nothing to quote from. */
const MIN_TEXT_CHARS = 20;
/** The longest short name for citing. */
const SHORT_NAME_CHARS = 40;

/** A file the app will not take, with the reason as one plain sentence. */
export class FileRefused extends Error {}

export interface FileDeps {
  /** Reads the pages of a PDF that are pictures (a scan); without one such a PDF is refused. */
  pageReader?: PageReader;
  /** Keeps the pages of a scan as they are read, so a read that stops part way continues from the first unread page next time. */
  scanCache?: ScanCache;
  /** Reading a scan takes many calls: told as each batch of pages starts, with its first page and the PDF's page count. */
  onProgress?: (progress: { page: number; of: number }) => void;
  /** A file of a kind the app does not read is kept as it is instead of being refused. */
  keepUnread?: boolean;
  /** Reads a file named from this file's own place, as a Markdown file names its pictures; without one a Markdown file's pictures are not kept. */
  beside?: BesideReader;
}

export interface ReadFile {
  title: string;
  /** The saved text; for a PDF, its pages joined by page breaks (pdf.ts). */
  text: string;
  /** The file as it was given, and the extension to keep it under. */
  original: Uint8Array;
  originalExtension: string;
  contentType: string;
  /** True for a file kept as it is: no text could be read from it. */
  unread?: boolean;
  /** The pictures a Markdown file shows, which its text marks by number. */
  pictures?: SourcePicture[];
  /** The pages of a PDF that a reader is shown as printed, beside their text, counting from 1. */
  shownPages?: number[];
}

const CONTENT_TYPES: Record<FileType, string> = {
  html: "text/html",
  md: "text/markdown",
  txt: "text/plain",
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

/** The kinds the app reads, as the refusal of any other kind names them. */
const KINDS_READ = "HTML, Markdown, text, PDF, Excel (.xlsx), PowerPoint (.pptx) and Word (.docx) files";
/** The old binary Office formats, which the app does not read, with the program that saves them in the newer one. */
const OLD_OFFICE: Record<string, { program: string; newer: string }> = {
  ".xls": { program: "Excel", newer: ".xlsx" },
  ".ppt": { program: "PowerPoint", newer: ".pptx" },
  ".doc": { program: "Word", newer: ".docx" },
};

/** The Office kinds: the reader of each, the program that saves it, and how a sentence names such a file. */
const OFFICE: Record<"xlsx" | "pptx" | "docx", { read: (bytes: Uint8Array) => { title: string | null; text: string }; program: string; a: string }> = {
  xlsx: { read: (bytes) => readXlsx(bytes), program: "Excel", a: "an Excel" },
  pptx: { read: readPptx, program: "PowerPoint", a: "a PowerPoint" },
  docx: { read: readDocx, program: "Word", a: "a Word" },
};

export function fileTypeOf(name: string): FileType | null {
  return (FILE_TYPES as Record<string, FileType | undefined>)[extname(name).toLowerCase()] ?? null;
}

/** The file's name without its extension, with underscores read as spaces. */
function titleFromName(name: string): string {
  return name.replace(/\.[^.\\/]+$/, "").replace(/_+/g, " ").replace(/\s+/g, " ").trim() || name;
}

/** The text of a text file: UTF-8 or UTF-16 as the file marks it, else UTF-8, else Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  const bom = (a: number, b: number): boolean => bytes[0] === a && bytes[1] === b;
  if (bom(0xff, 0xfe)) return new TextDecoder("utf-16le").decode(bytes).replace(/^﻿/, "");
  if (bom(0xfe, 0xff)) return new TextDecoder("utf-16be").decode(bytes).replace(/^﻿/, "");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** An HTML file's text, using the character set its own `<meta>` names when it is not UTF-8. */
export function decodeHtml(bytes: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  const charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  if (charset !== undefined && !/^utf-?8$/i.test(charset)) {
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      // An unknown name falls back to the guess below.
    }
  }
  return decodeText(bytes);
}

export const plainText = (raw: string): string => raw.replace(/\r\n?/g, "\n").trim();

/** True when the bytes are text a person could read: UTF-8 (or marked UTF-16) with no zero byte near the start. */
function looksLikeText(bytes: Uint8Array): boolean {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return true;
  if (bytes.subarray(0, 8000).includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * A file of a kind the app has no reader for, kept as it is. Code and tables of values are text, so their text is kept and can be
 * shown to a model; anything else (a recording, a program's own format) has no text.
 */
function keptAsItIs(name: string, bytes: Uint8Array): ReadFile {
  const ending = extname(name).slice(1).toLowerCase();
  const read = looksLikeText(bytes) ? plainText(decodeText(bytes)) : "";
  const text = read.replace(/\s+/g, "").length < MIN_TEXT_CHARS ? "" : read;
  return {
    title: titleFromName(name),
    text,
    original: bytes,
    originalExtension: /^[a-z0-9]{1,10}$/.test(ending) ? ending : "bin",
    contentType: text === "" ? "application/octet-stream" : "text/plain",
    ...(text === "" ? { unread: true } : {}),
  };
}

async function readPdf(name: string, bytes: Uint8Array, deps: FileDeps): Promise<ReadFile> {
  let pdf;
  try {
    pdf = await readPdfPages(bytes);
  } catch (e) {
    if (e instanceof PdfUnreadable) throw new FileRefused(`"${name}" could not be read: ${e.message}.`);
    throw e;
  }
  const pages = [...pdf.pages];
  // A page with no text, or with only hidden text over a picture of the page, is a scan: a model reads those, and says which
  // of them to show as printed. Of the other pages, those with a figure or maths are shown.
  const pictures = pages.flatMap((text, i) => (isTextless(text) || pdf.looks[i]?.scan === true ? [i + 1] : []));
  const shown = new Set(pages.flatMap((_, i) => (!pictures.includes(i + 1) && (pdf.looks[i]?.figure === true || pdf.looks[i]?.formula === true) ? [i + 1] : [])));
  if (pictures.length > 0) {
    if (deps.pageReader === undefined) throw new FileRefused(`"${name}" has pages that are pictures, and the app has no way to read them now.`);
    // Pages read by an earlier try of the same file are not read again.
    const key = ScanCache.keyOf(bytes);
    const kept = deps.scanCache?.load(key) ?? new Map<number, ReadPage>();
    const take = (page: number, read: ReadPage): void => {
      pages[page - 1] = read.text;
      if (read.shown) shown.add(page);
    };
    for (const page of pictures) {
      const read = kept.get(page);
      if (read !== undefined) take(page, read);
    }
    const unread = pictures.filter((p) => !kept.has(p));
    try {
      if (unread.length > 0) {
        const read = await deps.pageReader.read({
          fileName: name,
          pdf: bytes,
          pages: unread,
          onBatch: (page) => deps.onProgress?.({ page, of: pages.length }),
          onRead: (batch) => {
            for (const [page, read] of batch) kept.set(page, read);
            deps.scanCache?.save(key, kept);
          },
        });
        for (const [page, done] of read) take(page, done);
      }
    } catch (e) {
      if (e instanceof ScanFailed) {
        const next = pictures.find((p) => !kept.has(p));
        const have = pictures.length - pictures.filter((p) => !kept.has(p)).length;
        const keptSentence =
          deps.scanCache === undefined || have === 0
            ? "Drop the file again later to try again."
            : `The ${have} page${have === 1 ? "" : "s"} read so far ${have === 1 ? "is" : "are"} kept: drop the file again later and it carries on from page ${next}.`;
        throw new FileRefused(`"${name}" was not taken. ${e.message} ${keptSentence}`);
      }
      throw e;
    }
  }
  const text = joinPages(pages);
  return {
    title: pdf.title ?? titleFromName(name),
    text,
    original: bytes,
    originalExtension: "pdf",
    contentType: CONTENT_TYPES.pdf,
    ...(shown.size === 0 ? {} : { shownPages: [...shown].sort((a, b) => a - b) }),
  };
}

/** Reads a file into its title and text. Throws FileRefused, with a sentence for the user, when it cannot be taken. */
export async function readFileSource(name: string, bytes: Uint8Array, deps: FileDeps = {}): Promise<ReadFile> {
  const type = fileTypeOf(name);
  if (bytes.byteLength === 0) throw new FileRefused(`"${name}" is empty.`);
  if (bytes.byteLength > MAX_FILE_BYTES) throw new FileRefused(`"${name}" is larger than ${MAX_FILE_BYTES / 1_000_000} MB, which is more than the app takes.`);
  if (type === null) {
    const old = OLD_OFFICE[extname(name).toLowerCase()];
    if (old !== undefined) throw new FileRefused(`"${name}" is in ${old.program}'s old format, which the app does not read. Save it as ${old.newer} (or PDF) in ${old.program}, then add that.`);
    if (deps.keepUnread === true) return keptAsItIs(name, bytes);
    throw new FileRefused(`"${name}" is not a kind of file the app reads. It reads ${KINDS_READ}.`);
  }

  let file: ReadFile;
  if (type === "pdf") {
    file = await readPdf(name, bytes, deps);
  } else if (type === "xlsx" || type === "pptx" || type === "docx") {
    const office = OFFICE[type];
    let read: { title: string | null; text: string };
    try {
      read = office.read(bytes);
    } catch (e) {
      if (!(e instanceof NotOpenXml)) throw e;
      throw new FileRefused(`"${name}" could not be opened as ${office.a} file. It may be protected by a password, or be an older file given a new name: open it in ${office.program} and save it again as .${type}.`);
    }
    file = { title: read.title ?? titleFromName(name), text: read.text, original: bytes, originalExtension: type, contentType: CONTENT_TYPES[type] };
  } else if (type === "html") {
    const { title, text } = htmlToText(decodeHtml(bytes));
    file = { title: title || titleFromName(name), text, original: bytes, originalExtension: "html", contentType: CONTENT_TYPES.html };
  } else {
    const raw = plainText(decodeText(bytes));
    const kept = type === "md" && deps.beside !== undefined ? await keepPictures(raw, deps.beside) : { text: raw, pictures: [] };
    const text = kept.text;
    const heading = type === "md" ? /^#\s+(.+)$/m.exec(text)?.[1]?.trim() : undefined;
    file = { title: heading ?? titleFromName(name), text, original: bytes, originalExtension: type, contentType: CONTENT_TYPES[type], ...(kept.pictures.length === 0 ? {} : { pictures: kept.pictures }) };
  }
  if (file.text.replace(/\s+/g, "").length < MIN_TEXT_CHARS) throw new FileRefused(`"${name}" has almost no text to read.`);
  return file;
}

/** A short name to cite a file by, from its title; made different from the short names already in use. */
export function shortNameFromTitle(title: string, taken: ReadonlySet<string>): string {
  const clean = title.replace(/[()⟦⟧\n\r]/g, " ").replace(/\s+/g, " ").trim();
  let base = clean;
  if (base.length > SHORT_NAME_CHARS) {
    const cut = base.lastIndexOf(" ", SHORT_NAME_CHARS);
    base = base.slice(0, cut > SHORT_NAME_CHARS / 2 ? cut : SHORT_NAME_CHARS).trim();
  }
  if (base === "") base = "My file";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

/**
 * Takes a file as a "yours" source under a subject: reads it, then saves it. The same file given again (the same bytes) is known
 * before it is read, so it costs no reading. The same text (even from another file) is one source; the subject is added to it.
 * `path` is where the file was inside the zip or folder it came from (bundle.ts); null for a file given alone.
 */
export async function takeFile(store: SourceStore, subject: string, name: string, bytes: Uint8Array, deps: FileDeps = {}, path: string | null = null): Promise<AddedSource> {
  const known = store.sameBytes(bytes);
  if (known !== null) return store.join(known, subject, path ?? undefined);
  const file = await readFileSource(name, bytes, deps);
  return store.add({
    kind: "yours",
    text: file.text,
    original: file.original,
    originalExtension: file.originalExtension,
    url: "",
    fileName: name,
    ...(path === null ? {} : { path }),
    title: file.title,
    short: shortNameFromTitle(file.title, new Set(store.list().map((r) => r.short))),
    subject,
    contentType: file.contentType,
    ...(file.unread === true ? { unread: true } : {}),
    ...(file.pictures === undefined ? {} : { pictures: file.pictures }),
    ...(file.shownPages === undefined ? {} : { shownPages: file.shownPages }),
  });
}
