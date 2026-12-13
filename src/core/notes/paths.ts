// Where the library's files live inside the study folder.
import { join } from "node:path";

/** The notes folder: Markdown files, and its own git repository. */
export function notesDirPath(studyDir: string): string {
  return join(studyDir, "notes");
}

/** The saved sources folder. The Librarian saves each source here under its source id. */
export function sourcesDirPath(studyDir: string): string {
  return join(studyDir, "sources");
}

/** Where Practice kept the user's files before every file moved into the one store (materials/move-practice-files.ts). Only that move reads it. */
export function practiceFilesPath(studyDir: string): string {
  return join(studyDir, "sources", "practice", "files");
}

/** The text of scanned pages already read from PDFs, kept by each file's hash (scan-cache.ts). */
export function scanCachePath(studyDir: string): string {
  return join(studyDir, "scan-cache");
}

/** A note's file: the file name is the note id (R49). */
export function notePath(studyDir: string, noteId: string): string {
  return join(notesDirPath(studyDir), `${noteId}.md`);
}

/**
 * Where a note's claims go, beside the note and committed with it.
 * The Librarian fills this file; the notes store only knows the place.
 */
export function claimsPath(studyDir: string, noteId: string): string {
  return join(notesDirPath(studyDir), `${noteId}.claims.json`);
}

/** A note's figures file: each figure's request and, once it is drawn, its TikZ. Beside the note and committed with it. */
export function figuresPath(studyDir: string, noteId: string): string {
  return join(notesDirPath(studyDir), `${noteId}.figures.json`);
}

/** A drawn figure of a note: an SVG document beside the note. */
export function figureSvgPath(studyDir: string, noteId: string, figureId: string): string {
  return join(notesDirPath(studyDir), `${noteId}.${figureId}.svg`);
}

/** A source id is a plain file name: letters, digits, dots, dashes and underscores. */
const SOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The path for a saved source. Throws for an id that could point outside the folder. */
export function sourcePath(studyDir: string, sourceId: string): string {
  if (!SOURCE_ID_PATTERN.test(sourceId) || sourceId.includes("..")) throw new Error(`not a valid source id: ${sourceId}`);
  return join(sourcesDirPath(studyDir), sourceId);
}
