// Taking in the files the user gives a course (M40): each is taken one at a time as a source of its own (files.ts), and the window
// is told of each file's progress. A scanned PDF takes many calls, so a file shows which page is being read.
//
// A zip or folder is one row of its own (opened when its turn comes: bundle.ts), followed by a row for each file in it that the app
// reads; each of those goes the way a file given alone goes, with its path in the zip or folder kept on its source. What was left out
// is listed on the zip's row once the zip is done, and the zip's temporary folder is removed then.
//
// This only saves the sources. What follows from a file is decided by whoever listens (`afterDrop`): once all the things of one
// drop are done, the hook is told what became of each of them, the files that could not be read included. The app's listener is
// the course's Materials (materials/materials.ts), which keeps that in the study record, sorts the new files and sends each on.
import type { CallDeps } from "../calls/call.ts";
import type { PageReader } from "./page-reader.ts";
import type { ScanCache } from "./scan-cache.ts";
import { pageReaderFor } from "./scan.ts";
import { logError, logEvent } from "../events.ts";
import { isUnfinished, type BundleKind, type InboxItem, type InboxState, type SkippedFile } from "../../shared/inbox.ts";
import type { BundleSource } from "./bundle.ts";
import { FileRefused, takeFile } from "./files.ts";
import type { BesideReader } from "./pictures.ts";
import type { SourceRecord, SourceStore } from "./store.ts";

/** A file that was taken as a source. */
export interface TakenFile {
  /** The file's name as it was given. */
  name: string;
  source: SourceRecord;
  /** True when the same file or the same text was already saved, so no new source was made (the subject was added to it). */
  duplicate: boolean;
  /** True when the subject itself already had this file: giving it again changed nothing. */
  had: boolean;
}

/** A file to take: its name, and a way to read its bytes (read only when its turn comes). */
export interface InboxFile {
  name: string;
  read: () => Promise<Uint8Array>;
  /** Where the file was inside the zip or folder it came from (bundle.ts); absent for a file given alone. */
  path?: string;
  /** Reads a file named from this file's own place, as a Markdown file names its pictures (pictures.ts); absent when the app does not know the place. */
  beside?: BesideReader;
}

/** One thing of a drop: a file, or a zip or folder whose files are taken one by one. `from` is where it is on the computer, when the app knows. */
export type DropEntry = { type: "file"; file: InboxFile; from?: string } | { type: "bundle"; bundle: BundleSource; from?: string };

/** A file that could not be taken, with the reason as one plain sentence. */
export interface RefusedFile {
  name: string;
  reason: string;
}

/** What became of one thing of a drop. */
export interface EntryOutcome {
  /** The file's name, or the zip's or folder's own. */
  name: string;
  what: "file" | BundleKind;
  /** Where it is on the computer, so it can be given again; null when the app does not know. */
  from: string | null;
  /** The files taken from it, a file the subject already had included. */
  taken: TakenFile[];
  /** The files that could not be read. A zip or folder that could not be opened is the one entry here. */
  refused: RefusedFile[];
  /** For a zip or folder: what was left out, and notes on anything that went wrong while it was opened. */
  skipped: SkippedFile[];
  notes: string[];
}

export interface InboxOptions {
  store: SourceStore;
  /** The study record and clock, and what Claude calls need. */
  call: CallDeps;
  /** Reads the pages of scanned PDFs; Claude, through `call`, unless another is given. */
  pageReader?: PageReader;
  /** Keeps the pages of a scan as they are read, so a file given again continues where it stopped. */
  scanCache?: ScanCache;
  /** A file given alone that is of a kind the app does not read is kept as it is, not refused (a zip's or folder's are left out). */
  keepUnread?: boolean;
  /** Called whenever an item's state changes. */
  onChange?: () => void;
  /** Told what became of each thing of a drop, once all of them are done; see the top of this file. */
  afterDrop?: (subject: string, entries: EntryOutcome[]) => void | Promise<void>;
}

export class Inbox {
  private readonly o: InboxOptions;
  private list: InboxItem[] = [];
  private nextItem = 1;
  private tail: Promise<void> = Promise.resolve();

  constructor(options: InboxOptions) {
    this.o = options;
  }

  /** Every file given so far, oldest first (the files of a zip or folder right after its row). */
  items(): InboxItem[] {
    return this.list.map((i) => ({ ...i }));
  }

  /** True while a file given to the subject waits or is being read. */
  busy(subject: string): boolean {
    return this.list.some((i) => i.subject === subject && isUnfinished(i.state));
  }

  /** Queues the files of one drop for a subject; they are taken one after another. */
  add(subject: string, files: readonly InboxFile[]): void {
    this.addDrop(subject, files.map((file) => ({ type: "file", file })));
  }

  /** Queues one drop of files, zips and folders for a subject; they are taken one after another, a zip's files after the zip is opened. */
  addDrop(subject: string, entries: readonly DropEntry[]): void {
    const queued = entries.map((entry) => ({ entry, id: this.push(subject, entry.type === "file" ? entry.file.name : entry.bundle.name, entry.type === "file" ? (entry.file.path ?? null) : null, null) }));
    this.tail = this.tail.then(() => this.runDrop(subject, queued));
  }

  /** Removes the subject's finished files (taken or refused) from the list. */
  clearFinished(subject: string): void {
    this.list = this.list.filter((i) => i.subject !== subject || isUnfinished(i.state));
    this.o.onChange?.();
  }

  /** Takes the files that were taken as this source (for this subject) off the list, after the source is removed. */
  forget(subject: string, sourceId: string): void {
    this.list = this.list.filter((i) => !(i.subject === subject && i.state.kind === "taken" && i.state.sourceId === sourceId));
    this.o.onChange?.();
  }

  /** Resolves when every file given so far is done, and what follows from it too. */
  idle(): Promise<void> {
    return this.tail;
  }

  /** Adds a row; a file of a zip or folder goes right after the rows of that zip or folder, so they stay together. */
  private push(subject: string, name: string, path: string | null, bundle: number | null): number {
    const id = this.nextItem++;
    const item: InboxItem = { id, name, path, bundle, subject, state: { kind: "waiting" } };
    if (bundle === null) this.list.push(item);
    else {
      const last = this.list.findLastIndex((i) => i.id === bundle || i.bundle === bundle);
      this.list.splice(last + 1, 0, item);
    }
    this.o.onChange?.();
    return id;
  }

  private set(id: number, state: InboxState): void {
    const item = this.list.find((i) => i.id === id);
    if (item === undefined) return;
    item.state = state;
    this.o.onChange?.();
  }

  private async runDrop(subject: string, queued: { entry: DropEntry; id: number }[]): Promise<void> {
    const outcomes: EntryOutcome[] = [];
    for (const { entry, id } of queued) {
      const outcome: EntryOutcome = { name: entry.type === "file" ? entry.file.name : entry.bundle.name, what: entry.type === "file" ? "file" : entry.bundle.what, from: entry.from ?? null, taken: [], refused: [], skipped: [], notes: [] };
      if (entry.type === "file") await this.takeOne(subject, id, entry.file, outcome, this.o.keepUnread === true);
      else await this.takeBundle(subject, id, entry.bundle, outcome);
      outcomes.push(outcome);
    }
    try {
      await this.o.afterDrop?.(subject, outcomes);
    } catch (e) {
      logError(this.o.call.db, "after a drop of files", e);
    }
    // The hook may have changed what the window shows about the files.
    this.o.onChange?.();
  }

  /** Takes one file as a source, or marks its row refused with the reason; true when it was taken. */
  private async takeOne(subject: string, id: number, file: InboxFile, outcome: EntryOutcome, keepUnread: boolean): Promise<boolean> {
    this.set(id, { kind: "reading", page: null });
    try {
      const bytes = await file.read();
      const added = await takeFile(
        this.o.store,
        subject,
        file.name,
        bytes,
        {
          pageReader: this.o.pageReader ?? pageReaderFor(this.o.call),
          ...(this.o.scanCache === undefined ? {} : { scanCache: this.o.scanCache }),
          onProgress: ({ page, of }) => this.set(id, { kind: "reading", page: { at: page, of } }),
          keepUnread,
          ...(file.beside === undefined ? {} : { beside: file.beside }),
        },
        file.path ?? null,
      );
      this.set(id, { kind: "taken", sourceId: added.record.id, short: added.record.short, duplicate: added.duplicate });
      logEvent(this.o.call.db, "source_file_taken", { source: added.record.id, subject, file: file.name, duplicate: added.duplicate }, this.o.call.clock);
      outcome.taken.push({ name: file.name, source: added.record, duplicate: added.duplicate, had: added.had });
      return true;
    } catch (e) {
      // A file the app cannot read is told to the user in one sentence.
      const reason = e instanceof FileRefused ? e.message : `"${file.name}" could not be read (${e instanceof Error ? e.message : String(e)}).`;
      this.set(id, { kind: "refused", reason });
      outcome.refused.push({ name: file.path ?? file.name, reason });
      return false;
    }
  }

  /** Opens a zip or folder, takes each readable file in it, and ends with its row telling what was taken and what was left out. */
  private async takeBundle(subject: string, id: number, bundle: BundleSource, outcome: EntryOutcome): Promise<void> {
    this.set(id, { kind: "unpacking", what: bundle.what, found: null });
    let opened;
    try {
      opened = await bundle.open();
    } catch (e) {
      const reason = e instanceof FileRefused ? e.message : `"${bundle.name}" could not be opened (${e instanceof Error ? e.message : String(e)}).`;
      this.set(id, { kind: "refused", reason });
      outcome.refused.push({ name: bundle.name, reason });
      return;
    }
    try {
      this.set(id, { kind: "unpacking", what: bundle.what, found: opened.files.length });
      const rows = opened.files.map((file) => ({ file, id: this.push(subject, file.name, file.path, id) }));
      let refused = 0;
      for (const { file, id: row } of rows) if (!(await this.takeOne(subject, row, file, outcome, false))) refused += 1;
      const skipped: SkippedFile[] = opened.skipped;
      outcome.skipped = skipped;
      outcome.notes = opened.notes;
      logEvent(this.o.call.db, "source_bundle_taken", { subject, what: bundle.what, found: rows.length, refused, skipped: skipped.length, notes: opened.notes.length }, this.o.call.clock);
      this.set(id, { kind: "unpacked", what: bundle.what, found: rows.length, taken: rows.length - refused, refused, skipped, notes: opened.notes });
    } finally {
      // The temporary folder of a zip goes when its files are done, whatever happened.
      await opened.cleanup().catch((e: unknown) => logError(this.o.call.db, "removing a zip's temporary folder", e));
    }
  }
}
