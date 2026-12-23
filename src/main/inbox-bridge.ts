// The queue that takes files in (M40), on the main process's side: the window gives file, zip and folder paths, the main process
// reads and takes each file in as a source (a zip's or folder's files one by one), and tells the window as each file's state
// changes. The one queue of the app lives here. What follows from a file is the course's Materials' to decide
// (materials-bridge.ts), which is told what became of each drop.
import { ipcMain } from "electron";
import { fromPress, handlePress, notifier } from "./press-bridge.ts";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { StudyDb } from "../core/db.ts";
import { gapFileIds } from "../core/librarian/state.ts";
import { forgetLoneRole, materialRows } from "../core/materials/uses.ts";
import { scanCachePath } from "../core/notes/paths.ts";
import { folderSource, kindOfPath, zipSource } from "../core/sources/bundle.ts";
import { Inbox, type DropEntry, type EntryOutcome, type InboxFile } from "../core/sources/inbox.ts";
import { savedPagesOf } from "../core/sources/own-pages.ts";
import { isPictureName, placeBeside } from "../core/sources/pictures.ts";
import { removalCheck, removeOwnSource } from "../core/sources/remove.ts";
import { ScanCache } from "../core/sources/scan-cache.ts";
import type { SourceStore } from "../core/sources/store.ts";
import type { SavedPage } from "../shared/first-run.ts";
import { isWholeBook } from "../shared/materials.ts";
import { INBOX_CHANNELS as CH, type DropView, type InboxItem, type RemoveSourceResult } from "../shared/inbox.ts";
import { SUBJECT_CODE } from "../shared/subject-codes.ts";

/** What a path on the computer is: a folder or a zip (opened when its turn comes), else a file. The path is kept, so the thing can be given again. */
async function entryAt(path: string): Promise<DropEntry> {
  const kind = await kindOfPath(path);
  if (kind === "folder") return { type: "bundle", bundle: folderSource(path), from: path };
  if (kind === "zip") return { type: "bundle", bundle: zipSource(path), from: path };
  return { type: "file", file: fileAt(path), from: path };
}

/**
 * A file by its path; a path that is not a regular file is refused when its turn comes. A Markdown file given alone reads its
 * pictures from its own folder and the folders inside it, and from nowhere else on the computer.
 */
function fileAt(path: string): InboxFile {
  return {
    name: basename(path),
    read: async () => {
      if (!(await stat(path)).isFile()) throw new Error("it is not a file");
      return new Uint8Array(await readFile(path));
    },
    beside: async (reference) => {
      const place = placeBeside("", reference);
      if (place === null || !isPictureName(place)) return null;
      try {
        return new Uint8Array(await readFile(join(dirname(path), place)));
      } catch {
        return null;
      }
    },
  };
}

/**
 * Gives the things at these paths to a course. Every file, zip and folder of the drop is queued and shown, so none is dropped
 * without the user seeing it. The window is not trusted to send only what the bridge promises.
 */
export async function giveFiles(inbox: Inbox, subject: unknown, paths: unknown): Promise<void> {
  if (typeof subject !== "string" || !SUBJECT_CODE.test(subject) || !Array.isArray(paths)) return;
  const given = paths.filter((p): p is string => typeof p === "string" && p !== "");
  if (given.length === 0) return;
  const entries = await Promise.all(given.map(entryAt));
  fromPress(() => inbox.addDrop(subject, entries));
}

export interface InboxBridgeOptions {
  /** The study folder, where the pages already read from scanned PDFs are kept. */
  studyDir?: string;
  /** Told what became of each thing of a drop, once all of them are done (see src/core/sources/inbox.ts). */
  afterDrop?: (subject: string, entries: EntryOutcome[]) => void | Promise<void>;
  /** Called whenever a file's state changes, with the window's own message. */
  onChange?: () => void;
}

export function registerInboxBridge(db: StudyDb, sources: SourceStore, options: InboxBridgeOptions = {}): Inbox {
  const inboxChanged = notifier(CH.inboxChanged, 100);
  const changed = (): void => {
    options.onChange?.();
    inboxChanged();
  };
  const inbox = new Inbox({
    store: sources,
    call: { db },
    onChange: changed,
    // A file of a kind the app does not read is kept as it is when it is given alone: a problem may need it (a data set, a recording).
    keepUnread: true,
    ...(options.studyDir === undefined ? {} : { scanCache: new ScanCache(scanCachePath(options.studyDir)) }),
    ...(options.afterDrop === undefined ? {} : { afterDrop: options.afterDrop }),
  });

  // A taken file says whether it can still be removed, so the window shows Remove only then.
  const itemsNow = (): InboxItem[] => {
    const checks = new Map<string, ReturnType<typeof removalCheck>>();
    return inbox.items().map((i) => {
      if (i.state.kind !== "taken") return i;
      const check = checks.get(i.subject) ?? removalCheck(db, i.subject);
      checks.set(i.subject, check);
      return { ...i, removable: check(sources.record(i.state.sourceId)) === null };
    });
  };
  /** The user's own pages saved for each subject code, each saying whether it can still be removed, whether it is a whole book, and what the learner said it is for. */
  const savedNow = (codes: readonly string[]): Record<string, SavedPage[]> => {
    if (codes.length === 0) return {};
    const records = sources.index();
    return Object.fromEntries(
      codes.map((code) => {
        const rows = materialRows(db, code);
        const check = removalCheck(db, code, rows);
        return [
          code,
          savedPagesOf(records, code, gapFileIds(db, code)).map((p) => {
            const record = records.record(p.id);
            return { ...p, removable: check(record) === null, book: record !== null && isWholeBook(record), role: rows.get(p.id)?.role ?? null };
          }),
        ];
      }),
    );
  };
  ipcMain.handle(CH.getInbox, itemsNow);
  // Both halves are read in this one handler, with no wait between them, so no file is taken between the two reads: a file is
  // either still in the list being read or already among the saved pages, never in both or in neither (the count under a drop
  // area adds the two).
  ipcMain.handle(CH.getDropView, (_event, codes: unknown): DropView => {
    const wanted = Array.isArray(codes) ? codes.filter((c): c is string => typeof c === "string" && SUBJECT_CODE.test(c)).slice(0, 50) : [];
    return { items: itemsNow(), saved: savedNow(wanted) };
  });
  handlePress(CH.removeSource, (_e, subject: unknown, sourceId: unknown): RemoveSourceResult => {
    if (typeof subject !== "string" || !SUBJECT_CODE.test(subject) || typeof sourceId !== "string") return { ok: false, reason: "That file could not be found." };
    const result = removeOwnSource(db, sources, subject, sourceId);
    if (result.ok) {
      inbox.forget(subject, sourceId);
      forgetLoneRole(db, sources, subject);
    }
    return result;
  });
  handlePress(CH.clearInboxFinished, (_e, subject: unknown): void => {
    if (typeof subject === "string") inbox.clearFinished(subject);
  });
  return inbox;
}
