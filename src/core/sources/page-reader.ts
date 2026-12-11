// The step that reads the pages of a scanned PDF (M39.1), behind a small interface so the
// inbox and the source store never know who does the reading. Claude's reader and Codex's
// reader (`claudePageReader`, `codexPageReader`, and `pageReaderFor`, which follows the
// user's choice in Settings) are in scan.ts; each is an implementation of `PageReader` handed
// to `takeFile` (or the `Inbox`).

/** The pages could not be read; the message is one plain sentence for the user. */
export class ScanFailed extends Error {}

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
   * Told with the text of each batch's pages as soon as the batch is read, so the caller
   * keeps them even when a later batch fails and the read ends in ScanFailed.
   */
  onRead?: (pages: ReadonlyMap<number, string>) => void;
}

export interface PageReader {
  /**
   * Writes out the text of each requested page, describing every diagram or figure in
   * words in square brackets. Returns the text by page number. Throws ScanFailed, with
   * one plain sentence, when the pages cannot be read.
   */
  read(request: PageReadRequest): Promise<Map<number, string>>;
}
