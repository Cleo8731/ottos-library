// The choices in Settings > Advanced, kept in the study record so they hold across restarts. Lessons written ahead is 2 until the user
// changes it, and 0 in courses learned in class. Practice ladders are planned automatically until the user turns that off.
import type { StudyDb } from "./db.ts";
import type { AdvancedOptions } from "../shared/settings.ts";
import { CLASS_WRITE_AHEAD, WRITE_AHEAD } from "./teach/lessons.ts";

/** How many lessons Learn keeps written ahead of the user in the courses it teaches; `WRITE_AHEAD` (2) until the user sets it. */
const LESSONS_AHEAD = "lessons_ahead";

/** How many lessons Learn keeps written ahead in courses learned in class; `CLASS_WRITE_AHEAD` (0) until the user sets it. */
const CLASS_LESSONS_AHEAD = "class_lessons_ahead";

/** "Show retention targets" (RD-56): adds the number beside each level of preparation, priority and skip notice. Off until the user turns it on. */
const SHOW_TARGETS = "show_retention_targets";

/**
 * "Plan practice ladders automatically" (the user, 2026-12-17): on, a section's ladders are planned in the background as the user starts
 * it; off, only when the user asks (the finish page of a skill's lesson, or Practice). On until the user turns it off.
 */
const AUTO_LADDERS = "auto_ladders";

/** Saving usage > "Summaries of linked notes" (RD-56): the Review question writer gets each linked note as a short summary instead of in full. Off until the user turns it on. */
const LINKED_SUMMARIES = "summaries_of_linked_notes";

function read(db: StudyDb, name: string): string | undefined {
  return (db.prepare("SELECT value FROM app_options WHERE name = ?").get(name) as { value: string } | undefined)?.value;
}

function write(db: StudyDb, name: string, value: string): void {
  db.prepare("INSERT INTO app_options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(name, value);
}

/** True for a whole number from 0 up: what "lessons written ahead" accepts. */
export function isLessonsAhead(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

/** A saved count of lessons ahead, or `fallback` when none is saved (or it is not a whole number from 0 up). */
function aheadOf(db: StudyDb, name: string, fallback: number): number {
  const saved = read(db, name);
  const n = saved === undefined ? fallback : Number(saved);
  return isLessonsAhead(n) ? n : fallback;
}

export function advancedOptions(db: StudyDb): AdvancedOptions {
  return {
    lessonsAhead: aheadOf(db, LESSONS_AHEAD, WRITE_AHEAD),
    classLessonsAhead: aheadOf(db, CLASS_LESSONS_AHEAD, CLASS_WRITE_AHEAD),
    showRetentionTargets: showRetentionTargets(db),
    autoLadders: autoLadders(db),
  };
}

/** Sets how many lessons are written ahead in the courses the app teaches; the caller has checked it with `isLessonsAhead`. */
export function setLessonsAhead(db: StudyDb, n: number): AdvancedOptions {
  write(db, LESSONS_AHEAD, String(n));
  return advancedOptions(db);
}

/** Sets how many lessons are written ahead in courses learned in class; the caller has checked it with `isLessonsAhead`. */
export function setClassLessonsAhead(db: StudyDb, n: number): AdvancedOptions {
  write(db, CLASS_LESSONS_AHEAD, String(n));
  return advancedOptions(db);
}

/** Whether the screens put the retention target's number beside the words that stand for it (off by default). */
export function showRetentionTargets(db: StudyDb): boolean {
  return read(db, SHOW_TARGETS) === "on";
}

export function setShowRetentionTargets(db: StudyDb, on: boolean): AdvancedOptions {
  write(db, SHOW_TARGETS, on ? "on" : "off");
  return advancedOptions(db);
}

/** Whether a section's Practice ladders are planned in the background without the user asking (on by default). */
export function autoLadders(db: StudyDb): boolean {
  return read(db, AUTO_LADDERS) !== "off";
}

export function setAutoLadders(db: StudyDb, on: boolean): AdvancedOptions {
  write(db, AUTO_LADDERS, on ? "on" : "off");
  return advancedOptions(db);
}

/** Whether the question writer gets other linked notes as short summaries (off by default). */
export function summariesOfLinkedNotes(db: StudyDb): boolean {
  return read(db, LINKED_SUMMARIES) === "on";
}

export function setSummariesOfLinkedNotes(db: StudyDb, on: boolean): void {
  write(db, LINKED_SUMMARIES, on ? "on" : "off");
}
