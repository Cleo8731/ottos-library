// "Write all" (the user, 2026-12-28): the lessons of a section or a chapter, asked for with one press. Each is a row of
// `lesson_asks`, so the app goes on with them after it was closed. A lesson whose note is not written yet is asked for too: its
// note is brought forward, and the lesson is written once the note is there.
//
// The user pressed for these lessons, so they are written past the app's usage stop, as every press is (the user, 2026-11-28).
// When the model cannot be reached or its own limit is met, the lessons wait and the app goes on by itself. Any other failure
// leaves the lesson with its reason, for the user to try again.
import { outagePause, type Outage } from "../calls/outage.ts";
import { programErrorText } from "../calls/failure.ts";
import type { Clock } from "../clock.ts";
import { timestamp } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { WRITE_CONCURRENCY } from "../librarian/at-once.ts";
import type { ConceptRef } from "../librarian/ahead.ts";
import type { LearnEntry, LearnList } from "../../shared/learn.ts";

/** How many of these lessons are written at the same time: as many as the app writes notes. */
export const LESSONS_AT_ONCE = WRITE_CONCURRENCY;

/** The notes of asked lessons that are not written yet: the Librarian's side of an ask. */
export interface AskedNotes {
  /** Brings the notes forward, with the notes they build on; for each note given, which ones this put in the queue. */
  bringForward(noteIds: readonly string[]): Map<string, ConceptRef[]>;
  /** Takes notes out of the queue again, unless a lesson still asked for (`keepFor`) needs them. */
  putBack(notes: readonly ConceptRef[], keepFor: readonly string[]): void;
}

export type AskedWrite = { ok: true } | { ok: false; message: string; outage?: Outage };

export interface LessonAsksDeps {
  db: StudyDb;
  clock: Clock;
  list: () => LearnList;
  write: (entry: LearnEntry) => Promise<AskedWrite>;
  notes?: AskedNotes;
  /** An ask was made, met, given up or failed. */
  onChange: (noteId: string) => void;
  /** Runs something later; a test passes its own. */
  schedule?: (run: () => void, ms: number) => { cancel(): void };
}

interface AskRow {
  note_id: string;
  notes: string;
  problem: string | null;
}

/** Each lesson asked for, by note id, with why it could not be written, or null while it waits or is written. */
export function lessonAsks(db: StudyDb): Map<string, string | null> {
  return new Map((db.prepare("SELECT note_id, problem FROM lesson_asks").all() as { note_id: string; problem: string | null }[]).map((r) => [r.note_id, r.problem]));
}

const later: NonNullable<LessonAsksDeps["schedule"]> = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer.unref();
  return { cancel: () => clearTimeout(timer) };
};

export class LessonAsks {
  private readonly deps: LessonAsksDeps;
  /** The asked lessons being written now, by note id. */
  private readonly running = new Set<string>();
  /** Set while the lessons wait for the model to be there again; `until` null when only a press ends the wait. */
  private pause: { until: number | null; text: string } | null = null;
  private wake: { cancel(): void } | null = null;
  private closed = false;

  constructor(deps: LessonAsksDeps) {
    this.deps = deps;
  }

  /** Why no asked lesson is written now, for the page, or null. */
  get pausedText(): string | null {
    return this.pause !== null && this.waiting().length > 0 ? this.pause.text : null;
  }

  /** Asks for these lessons, in the order given: those with no lesson yet, whether or not their note is written. */
  ask(noteIds: readonly string[]): void {
    const { db } = this.deps;
    const entries = this.entries();
    const toCome = this.notesToCome(false);
    const asked = [...new Set(noteIds)].filter((id) => entries.get(id)?.status === "none" || (!entries.has(id) && toCome.has(id)));
    if (asked.length === 0) return;
    const at = timestamp(this.deps.clock());
    const add = db.prepare("INSERT INTO lesson_asks (note_id, asked_at) VALUES (?, ?) ON CONFLICT (note_id) DO UPDATE SET problem = NULL");
    for (const id of asked) add.run(id, at);
    const brought = this.deps.notes?.bringForward(asked.filter((id) => !entries.has(id)));
    const keep = db.prepare("UPDATE lesson_asks SET notes = ? WHERE note_id = ? AND notes = '[]'");
    for (const [id, refs] of brought ?? []) if (refs.length > 0) keep.run(JSON.stringify(refs), id);
    logEvent(db, "lessons_asked", { count: asked.length, withoutNote: asked.filter((id) => !entries.has(id)).length }, this.deps.clock);
    this.resume();
    // Said last, so that a page that reads the list again at this finds the press answered.
    this.deps.onChange(asked[0] as string);
  }

  /** Gives these lessons up. One being written now is finished; the notes only they needed leave the queue. */
  giveUp(noteIds: readonly string[]): void {
    const { db } = this.deps;
    const given = this.waiting().filter((r) => noteIds.includes(r.note_id) && !this.running.has(r.note_id));
    if (given.length === 0) return;
    const remove = db.prepare("DELETE FROM lesson_asks WHERE note_id = ?");
    for (const r of given) remove.run(r.note_id);
    this.deps.notes?.putBack(given.flatMap((r) => JSON.parse(r.notes) as ConceptRef[]), this.waiting().map((r) => r.note_id));
    logEvent(db, "lessons_given_up", { count: given.length }, this.deps.clock);
    this.deps.onChange((given[0] as AskRow).note_id);
  }

  /** The user asked for this one lesson by itself: that press answers for it now. */
  takeOver(noteId: string): void {
    if (!this.running.has(noteId)) this.deps.db.prepare("DELETE FROM lesson_asks WHERE note_id = ? AND problem IS NOT NULL").run(noteId);
  }

  /** Tries again now, whatever the lessons waited for. */
  resume(): void {
    this.setPause(null);
    this.kick();
  }

  /** Starts the asked lessons that can be written now. Called when one is asked for, one is written, a note is written, and as the app opens. */
  kick(): void {
    if (this.closed) return;
    if (this.pause !== null && (this.pause.until === null || this.pause.until > this.deps.clock().getTime())) return;
    this.setPause(null);
    const rows = this.waiting();
    if (rows.length === 0) return;
    const entries = this.entries();
    const toCome = this.notesToCome(true);
    for (const { note_id: id } of rows) {
      if (this.running.has(id)) continue;
      const entry = entries.get(id);
      if (entry === undefined) {
        // Its note is still to come; else no course holds the concept any more, or the user has learned it.
        if (!toCome.has(id)) this.done(id);
      } else if (entry.status === "written" || entry.status === "in_progress") this.done(id);
      else if (this.running.size < LESSONS_AT_ONCE) void this.run(entry);
    }
  }

  /** The app is closing: nothing more is started or saved. What was being written is asked for again at the next start. */
  close(): void {
    this.closed = true;
    this.wake?.cancel();
  }

  private async run(entry: LearnEntry): Promise<void> {
    const { db } = this.deps;
    this.running.add(entry.id);
    let result: AskedWrite;
    try {
      result = await this.deps.write(entry);
    } catch (e) {
      result = { ok: false, message: programErrorText(e, "Writing this lesson") };
    }
    this.running.delete(entry.id);
    if (this.closed) return;
    if (result.ok) this.done(entry.id);
    else if (result.outage !== undefined) {
      const { until, text } = outagePause(result.outage, this.deps.clock().getTime());
      // Lessons that end together meet the same wall: the latest time it ends holds for all.
      if (this.pause === null || (this.pause.until !== null && (until === null || until > this.pause.until))) this.setPause({ until, text });
    } else db.prepare("UPDATE lesson_asks SET problem = ? WHERE note_id = ?").run(result.message, entry.id);
    this.deps.onChange(entry.id);
    this.kick();
  }

  private done(noteId: string): void {
    this.deps.db.prepare("DELETE FROM lesson_asks WHERE note_id = ?").run(noteId);
  }

  private setPause(pause: { until: number | null; text: string } | null): void {
    this.wake?.cancel();
    this.wake = null;
    this.pause = pause;
    if (pause === null || pause.until === null || this.closed) return;
    this.wake = (this.deps.schedule ?? later)(() => this.resume(), Math.max(1000, pause.until - this.deps.clock().getTime()));
  }

  private waiting(): AskRow[] {
    return this.deps.db.prepare("SELECT note_id, notes, problem FROM lesson_asks WHERE problem IS NULL ORDER BY id").all() as unknown as AskRow[];
  }

  /** The concepts Learn lists whose own note is written. */
  private entries(): Map<string, LearnEntry> {
    const { entries, studiedBefore } = this.deps.list();
    return new Map([...entries, ...studiedBefore].filter((e) => e.noteToWrite === undefined).map((e) => [e.id, e]));
  }

  /** The notes some course is still to write. A failed one is asked for only while its lesson was asked for before it failed. */
  private notesToCome(withFailed: boolean): Set<string> {
    const rows = this.deps.db.prepare("SELECT DISTINCT note_id, status FROM plan_concepts WHERE status IN ('shell', 'queued', 'writing', 'failed')").all() as { note_id: string; status: string }[];
    return new Set(rows.filter((r) => withFailed || r.status !== "failed").map((r) => r.note_id));
  }
}
