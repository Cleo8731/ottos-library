// Review's settings' side of the bridge (RD-46, RD-57): the window asks, the core changes the record, and every answer is the settings as they
// are now or why the change was refused. The next Review opening plans again because the plan's stamp sees the change (RD-17).
import { ipcMain } from "electron";
import type { StudyDb } from "../core/db.ts";
import { logEvent } from "../core/events.ts";
import { conceptSkip, GoalsRefused, reviewSettings, setCoursePriorities, setStudyMinutesAll } from "../core/review/goals.ts";
import { backToNormal } from "../core/review/targets.ts";
import { studyDayOf } from "../core/study-day.ts";
import { isNoteId } from "../shared/notes.ts";
import { REVIEW_SETTINGS_CHANNELS as CH, type ConceptSkip, type ReviewSettings, type ReviewSettingsResult } from "../shared/review-settings.ts";

const today = (): string => studyDayOf(new Date());

export function registerReviewSettingsBridge(db: StudyDb): void {
  /** Runs a change and answers with the settings; a refusal is an answer, anything else is a bug and is thrown. */
  const change = (kind: string, detail: Record<string, unknown>, run: () => void): ReviewSettingsResult => {
    try {
      run();
    } catch (e) {
      if (e instanceof GoalsRefused) return { ok: false, reason: e.message };
      throw e;
    }
    logEvent(db, kind, detail);
    return { ok: true, settings: reviewSettings(db) };
  };

  // The window is not trusted to send only what the settings offer: the core checks every value.
  ipcMain.handle(CH.getReviewSettings, (): ReviewSettings => reviewSettings(db));
  ipcMain.handle(CH.setStudyMinutesAll, (_e, minutes: unknown): ReviewSettingsResult => change("study_minutes_changed", { minutes }, () => setStudyMinutesAll(db, minutes)));
  ipcMain.handle(CH.setCoursePriorities, (_e, courses: unknown): ReviewSettingsResult => change("course_priorities_changed", { courses }, () => setCoursePriorities(db, courses)));

  ipcMain.handle(CH.getConceptSkip, (_e, noteId: unknown): ConceptSkip | null => (isNoteId(noteId) ? conceptSkip(db, noteId, today()) : null));
  ipcMain.handle(CH.backToNormal, (_e, noteId: unknown): ConceptSkip | null => {
    if (!isNoteId(noteId)) return null;
    backToNormal(db, noteId);
    logEvent(db, "skip_back_to_normal", { noteId, from: "note page" });
    return conceptSkip(db, noteId, today());
  });
}
