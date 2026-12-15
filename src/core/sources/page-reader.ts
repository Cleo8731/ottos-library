// The step that reads the pages of a scanned PDF (M39.1), behind a small interface so the
// inbox and the source store never know who does the reading. Claude's reader and Codex's
// reader (`claudePageReader`, `codexPageReader`, and `pageReaderFor`, which follows the
// user's choice in Settings) are in scan.ts; each is an implementation of `PageReader` handed
// to `takeFile` (or the `Inbox`).

/** The pages could not be read; the message is one plain sentence for the user. */
export class ScanFailed extends Error {}

/** One scanned page, read. */
export interface ReadPage {
  /** The page's text, written out, with each figure described in square brackets. */
  text: string;
  /**
   * True when the page holds what a written-out copy can get wrong (a figure, a formula, a table, handwriting, or a part that
   * could not be read): a reader of the source is then shown the page as printed, beside its text (tools.ts).
   */
  shown: boolean;
}

export interface PageReadRequest {
  /** The file's name, for the reader's prompt and logs. */
  fileName: string;
  /** The whole PDF as it was given. */
  pdf: Uint8Array;
  /** The pages to read, counting from 1, in order. */
  pages: readonly number[];
  /** Told as the reader starts on a batch of pages, with the batch's first page (for the inbox's progress). */
  onBatch?: (firstPage: number) => void;
  /**
   * Told with each batch's pages as soon as the batch is read, so the caller keeps them even
   * when a later batch fails and the read ends in ScanFailed.
   */
  onRead?: (pages: ReadonlyMap<number, ReadPage>) => void;
}

export interface PageReader {
  /**
   * Writes out the text of each requested page, describing every diagram or figure in
   * words in square brackets, and says whether the page should be shown as printed. Returns
   * the pages by number. Throws ScanFailed, with one plain sentence, when the pages cannot be read.
   */
  read(request: PageReadRequest): Promise<Map<number, ReadPage>>;
}
