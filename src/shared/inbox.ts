// The inbox (M40): the user drops files onto a panel, chooses the subject they are for,
// and the app takes each one in as a source of their own. This is what the window and the
// main process agree on; both import it, so a change shows as a type error on both sides.
import type { SavedPage } from "./first-run.ts";

/** The kinds of file the app reads, by what a file's name ends with. */
export const FILE_TYPES = {
  ".html": "html",
  ".htm": "html",
  ".md": "md",
  ".markdown": "md",
  ".txt": "txt",
  ".pdf": "pdf",
  ".xlsx": "xlsx",
  ".pptx": "pptx",
  ".docx": "docx",
} as const;
export type FileType = (typeof FILE_TYPES)[keyof typeof FILE_TYPES];

/** The extensions the file picker offers. */
export const READABLE_EXTENSIONS: readonly string[] = Object.keys(FILE_TYPES);

/** A zip is unpacked and each readable file in it taken (src/core/sources/bundle.ts); a dropped folder is read the same way. */
export const ZIP_EXTENSION = ".zip";
/** What the Inbox's file picker offers: the readable kinds and a zip. */
export const PICKER_EXTENSIONS: readonly string[] = [...READABLE_EXTENSIONS, ZIP_EXTENSION];

/** A file of a zip or folder that was not taken, by its path in the zip or folder, with the reason as a few plain words. */
export interface SkippedFile {
  path: string;
  reason: string;
}

/** Where one dropped file stands. A dropped zip or folder is one row of its own (the "unpacking" and "unpacked" states), followed by a row for each file in it. */
export type InboxState =
  /** Waiting for the files before it. */
  | { kind: "waiting" }
  /** Being read; `page` is given while a scanned PDF is read, which takes many calls: the page being read and how many pages there are. */
  | { kind: "reading"; page: { at: number; of: number } | null }
  /** Saved as a source. `duplicate`: the same text was already saved, so no new source was made. */
  | { kind: "taken"; sourceId: string; short: string; duplicate: boolean }
  /** Not taken, with the reason as one plain sentence. */
  | { kind: "refused"; reason: string }
  /** A zip or folder being opened; `found` is how many of its files the app reads, once it knows. */
  | { kind: "unpacking"; what: BundleKind; found: number | null }
  /**
   * A zip or folder whose files are all done: how many were taken (a duplicate counts), how many could not be read, what was left out
   * with the reasons, and notes on anything that went wrong while it was opened.
   */
  | { kind: "unpacked"; what: BundleKind; found: number; taken: number; refused: number; skipped: SkippedFile[]; notes: string[] };

/** A dropped zip or a dropped folder. */
export type BundleKind = "zip" | "folder";

/** True for the states of a file or zip that is not finished: it waits, is being read, or is being opened. */
export function isUnfinished(state: InboxState): boolean {
  return state.kind === "waiting" || state.kind === "reading" || state.kind === "unpacking";
}

export interface InboxItem {
  id: number;
  /** The file's name (a zip's or folder's own name for its row). */
  name: string;
  /** For a file taken from a zip or folder: its path there, with the zip's or folder's own name at the top ("Biology/Part 4/Week 2/lecture.pdf"). Null for a file dropped alone. */
  path: string | null;
  /** For a file taken from a zip or folder: the id of the row of that zip or folder. */
  bundle: number | null;
  /** The subject code the file is for. */
  subject: string;
  state: InboxState;
  /** Set when the window asks for the list: a taken file the app may still remove (see src/core/sources/remove.ts). */
  removable?: boolean;
}

/** The answer to removing a file: done, or why not in plain words. */
export type RemoveSourceResult = { ok: true } | { ok: false; reason: string };

/** A line of words for a file's state. */
export function describeInboxState(state: InboxState): string {
  switch (state.kind) {
    case "waiting":
      return "Waiting";
    case "reading":
      return state.page === null ? "Reading" : `Reading page ${state.page.at} of ${state.page.of}`;
    case "taken":
      return state.duplicate ? `Already in your sources as "${state.short}"` : `Taken as "${state.short}"`;
    case "refused":
      return state.reason;
    case "unpacking":
      return state.found === null ? (state.what === "zip" ? "Opening the zip" : "Looking through the folder") : `Taking ${countFiles(state.found)} from the ${state.what}`;
    case "unpacked": {
      const parts = [state.taken === 0 && state.found === 0 ? "No file in it could be taken" : `${countFiles(state.taken)} taken`];
      if (state.refused > 0) parts.push(`${state.refused} could not be read`);
      if (state.skipped.length > 0) parts.push(`${state.skipped.length} left out`);
      return parts.join(", ");
    }
  }
}

/** "1 file" or "3 files". */
export function countFiles(n: number): string {
  return n === 1 ? "1 file" : `${n} files`;
}

/**
 * What the screens that add a course list under a course's drop area: the files dropped this session, and the user's own pages
 * already saved for each subject asked about (kept across a restart). Both are read at the same moment, so each file is counted
 * once: while it is read it is one of `items`, and once it is taken it is one of `saved`.
 */
export interface DropView {
  items: InboxItem[];
  saved: Record<string, SavedPage[]>;
}

/** The inbox's part of the bridge between the window and the main process. `OttoApi` extends this. */
export interface InboxApi {
  /** Every file dropped so far this session, with its state. */
  getInbox(): Promise<InboxItem[]>;
  /** The files dropped this session and the pages saved for each of the given subject codes, read together; see DropView. */
  getDropView(codes: string[]): Promise<DropView>;
  /** Removes one of the user's own files from a subject while nothing has used it yet; see src/core/sources/remove.ts. */
  removeSource(subject: string, sourceId: string): Promise<RemoveSourceResult>;
  /** Removes the files of one subject that are finished (taken or refused) from the list. */
  clearInboxFinished(subject: string): Promise<void>;
  /** Calls back when a file's state changes; returns a function that stops the calls. */
  onInboxChanged(callback: () => void): () => void;
  /** The path of a file the user dropped or chose in the window. Answered by the window's own bridge, with no round trip. */
  pathOfFile(file: File): string;
}

export const INBOX_CHANNELS = {
  getInbox: "otto:get-inbox",
  getDropView: "otto:get-drop-view",
  clearInboxFinished: "otto:clear-inbox-finished",
  removeSource: "otto:remove-source",
  /** Sent from the main process to the window. */
  inboxChanged: "otto:inbox-changed",
} as const;
