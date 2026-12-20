// Taking one of the user's own files back out (the Remove button beside each dropped file).
//
// THE RULE: a file can be removed only while no planner or writer has used it. Notes cite
// their sources, so a source a note might cite must stay. The study record does not say which
// source each planner read, so the test is on the subject the file is for: the file is "used"
// once that subject's course plan has started (status planning, ready or approved: the planner
// reads every one of the subject's files when it starts) or any of its concepts exist (the
// writer reads the subject's files for each note). Before that, nothing has read the file:
// that is the first-run screen, Home's "Add a subject" (the subject is not saved yet, so it
// has no plan), and the short wait before a saved subject's first plan starts.
//
// THREE EXCEPTIONS, by the same reasoning. A file picked for the next refine and still waiting
// for it has not been read by anything, so it can be removed until the refine takes it. So can a
// file given after the course's plan that nobody has sorted yet: until it is sorted, no planner
// or writer may read it (materials/materials.ts). And a file the app keeps and cannot read was
// never read by a model at all. Against them stands one rule more: a file Practice has read for
// problems stays, because the problems in the bank say where in it they are.
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { clearRefineFiles, conceptRows, filesRead, planRow, refineFiles, unmarkGapFile } from "../librarian/state.ts";
import { materialRow } from "../materials/uses.ts";
import { fileSourceByFileId } from "../practice/files-store.ts";
import type { RemoveSourceResult } from "../../shared/inbox.ts";
import type { SourceStore } from "./store.ts";

/** Why one of a subject's files cannot be removed, in plain words; null when it can. */
export function removalProblem(db: StudyDb, store: SourceStore, subject: string, sourceId: string): string | null {
  const record = store.record(sourceId);
  if (record === null || record.kind !== "yours" || !record.subjects.includes(subject)) return "That file is not one of this course's files any more.";
  if (fileSourceByFileId(db, subject, sourceId) !== null) return "Practice has read this file for problems, so it stays. To stop using it, mark it as not used.";
  if (record.unread === true) return null;
  const row = materialRow(db, subject, sourceId);
  // Waiting for a refine or a sorting does not cancel a previous plan's use of the file.
  const waiting = refineFiles(db, subject).includes(sourceId) || (row !== null && row.sortedBy === null && row.uses.length === 0);
  if (waiting && !filesRead(db, subject).has(sourceId)) return null;
  const status = planRow(db, subject)?.status;
  if (status === "planning" || status === "ready" || status === "approved" || conceptRows(db, subject).length > 0) {
    return "The app has already used this file to plan the course, and notes may cite it, so it stays. To stop using it, mark it as not used.";
  }
  return null;
}

/**
 * Removes a file from a subject. A file that also serves another subject (the same text was
 * given twice) stays for that one; otherwise its folder under sources/ is deleted. The file
 * has no rows of its own in the study record; the event log keeps the line saying it was taken.
 */
export function removeOwnSource(db: StudyDb, store: SourceStore, subject: string, sourceId: string): RemoveSourceResult {
  const reason = removalProblem(db, store, subject, sourceId);
  if (reason !== null) return { ok: false, reason };
  store.release(sourceId, subject);
  clearRefineFiles(db, subject, [sourceId]);
  unmarkGapFile(db, subject, sourceId);
  logEvent(db, "source_file_removed", { source: sourceId, subject });
  return { ok: true };
}
