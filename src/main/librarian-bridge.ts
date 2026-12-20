// The Librarian's side of the bridge: the first run, the course plans, the writing
// progress and the note claims. It owns the one Librarian of the app and tells the
// window when a note is committed or the courses' state changes.
import { BrowserWindow, ipcMain } from "electron";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { StudyDb } from "../core/db.ts";
import { aboutMe, addSubject, completeFirstRun, firstRunDone, firstRunGoalOf, firstRunProblem, renameSubject, setAboutMe } from "../core/learner.ts";
import { claimDetail, noteClaimsView } from "../core/librarian/claim-view.ts";
import { isAtOnce } from "../core/librarian/at-once.ts";
import { Librarian, type LibrarianOptions } from "../core/librarian/librarian.ts";
import { lensesOf } from "../core/librarian/lenses.ts";
import { gapFileIds } from "../core/librarian/state.ts";
import { devPlanSize } from "../core/librarian/planner.ts";
import { coursesView, type SortingNow } from "../core/librarian/view.ts";
import { ownPagesOf, savedPagesOf } from "../core/sources/own-pages.ts";
import { removalProblem } from "../core/sources/remove.ts";
import type { NoteStore } from "../core/notes/store.ts";
import type { SourceStore } from "../core/sources/store.ts";
import { studyDayOf } from "../core/study-day.ts";
import { DEPTHS, type Depth, type NoteLensView, type PlanPart } from "../shared/courses.ts";
import type { FirstRunGoal, FirstRunInput, FirstRunState, NewSubject, SubjectGoals } from "../shared/first-run.ts";
import { GOAL_LEVELS, type GoalLevel } from "../shared/review.ts";
import { aboutMeTooLong, firstRunTooLong, refineTooLong } from "../shared/input-caps.ts";
import { SUBJECT_CODE } from "../shared/subject-codes.ts";
import { LIBRARIAN_CHANNELS as CH, type ApprovePlanResult, type CompleteFirstRunResult, type RefinePlanResult } from "../shared/librarian-api.ts";
import { isNoteId } from "../shared/notes.ts";

/** Tells every window something changed, after a short wait so a burst of changes is one message. */
function notifier(channel: string, waitMs: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel);
    }, waitMs);
  };
}

const isText = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
/** A subject as the window sent it; the learner module checks the rest (a name of more than 60 characters is refused there, not cut). */
const subjectOf = (v: Partial<NewSubject> | null): NewSubject => ({ code: String(v?.code ?? ""), name: String(v?.name ?? ""), mode: v?.mode as NewSubject["mode"], inClass: v?.inClass === true });
/** The goals a subject serves as the window sent them (RD-53): the ids of ticked goals and the fields of each "New goal"; the learner module checks what they hold. */
const subjectGoalsOf = (v: unknown): SubjectGoals => {
  const g = (v ?? {}) as { goalIds?: unknown; newGoals?: unknown };
  const fields = (n: unknown): SubjectGoals["newGoals"][number] => {
    const f = (n ?? {}) as Record<string, unknown>;
    return {
      name: String(f["name"] ?? ""),
      description: String(f["description"] ?? ""),
      dueDate: typeof f["dueDate"] === "string" && f["dueDate"] !== "" ? f["dueDate"] : null,
      level: (GOAL_LEVELS as readonly unknown[]).includes(f["level"]) ? (f["level"] as GoalLevel) : "strong",
      putFirst: f["putFirst"] === true,
    };
  };
  return {
    goalIds: Array.isArray(g.goalIds) ? g.goalIds.filter((id): id is number => typeof id === "number") : [],
    newGoals: Array.isArray(g.newGoals) ? g.newGoals.map(fields) : [],
  };
};
/** Which plan a click is about: the course's own, unless the window says the plan for pages added later. */
const partOf = (v: unknown): PlanPart => (v === "more" ? "more" : "course");

/** What the rest of the app does when the Librarian reaches a point (see LibrarianOptions for each). */
export type LibrarianHooks = Pick<LibrarianOptions, "onPlanReady" | "onCourseApproved" | "onConceptsAdded" | "onConceptsStarted" | "onNoteCommitted"> & {
  /** Whether a course's files are being sorted now, and why the last sorting did not work out: for what each course's materials wait for. */
  sorting?: SortingNow;
};

export function registerLibrarianBridge(db: StudyDb, notes: NoteStore, sources: SourceStore, studyDir: string, usage?: PlanUsage, hooks: LibrarianHooks = {}): Librarian {
  const coursesChanged = notifier(CH.coursesChanged, 150);
  const notesChanged = notifier(CH.notesChanged, 300);
  const dev = devPlanSize(process.env["OTTO_DEV_PLAN_SIZE"]);
  const librarian = new Librarian({
    db,
    notes,
    sources,
    ...(dev === undefined ? {} : { planSize: dev }),
    ...(usage === undefined ? {} : { usage }),
    ...hooks,
    onChange: coursesChanged,
    onNoteCommitted: (noteId) => {
      notesChanged();
      hooks.onNoteCommitted?.(noteId);
    },
  });

  ipcMain.handle(CH.getSavedPages, (_event, codes: unknown) => {
    const wanted = Array.isArray(codes) ? codes.filter((c): c is string => typeof c === "string" && SUBJECT_CODE.test(c)).slice(0, 50) : [];
    return Object.fromEntries(
      wanted.map((code) => {
        const gap = gapFileIds(db, code);
        return [code, savedPagesOf(sources, code, gap).map((p) => ({ ...p, removable: removalProblem(db, sources, code, p.id) === null }))];
      }),
    );
  });
  ipcMain.handle(CH.getFirstRun, (): FirstRunState => ({ done: firstRunDone(db) }));

  // The window is not trusted to send only what the bridge promises.
  ipcMain.handle(CH.completeFirstRun, (_event, input: unknown): CompleteFirstRunResult => {
    const i = input as Partial<FirstRunInput> | null;
    if (i === null || typeof i !== "object" || typeof i.aboutMe !== "string" || !Array.isArray(i.goals) || !Array.isArray(i.subjects)) {
      return { ok: false, reason: "The first-run form is not complete." };
    }
    // Too much text is refused with a plain message, never cut.
    const tooLong = firstRunTooLong({ aboutMe: i.aboutMe, goals: i.goals, subjects: i.subjects });
    if (tooLong !== null) return { ok: false, reason: tooLong };
    const checked: FirstRunInput = {
      aboutMe: i.aboutMe,
      goals: i.goals.map((g: Partial<FirstRunGoal> | null) => firstRunGoalOf(g)),
      subjects: i.subjects.map(subjectOf),
      minutes: i.minutes ?? null,
    };
    if (firstRunDone(db)) return { ok: false, reason: "The first run is already done." };
    // A subject made from the user's pages needs at least one page taken before the yes.
    const problem = firstRunProblem(checked, studyDayOf(new Date()), (code) => ownPagesOf(sources, code).length);
    if (problem !== null) return { ok: false, reason: problem };
    completeFirstRun(db, checked);
    librarian.kick();
    coursesChanged();
    return { ok: true };
  });

  ipcMain.handle(CH.getAboutMe, (): string => aboutMe(db));
  ipcMain.handle(CH.setAboutMe, (_event, text: unknown): CompleteFirstRunResult => {
    if (typeof text !== "string") return { ok: false, reason: "About you was not sent as text." };
    const tooLong = aboutMeTooLong(text);
    if (tooLong !== null) return { ok: false, reason: tooLong };
    setAboutMe(db, text);
    return { ok: true };
  });

  // Home's "Add a subject": the same rules as at the first run.
  ipcMain.handle(CH.addSubject, (_event, input: unknown, goals: unknown): CompleteFirstRunResult => {
    if (!firstRunDone(db)) return { ok: false, reason: "Finish the first run first." };
    const subject = subjectOf(input as Partial<NewSubject> | null);
    try {
      if (subject.mode === "course" && ownPagesOf(sources, subject.code).length === 0) return { ok: false, reason: `Give ${subject.name.trim()} at least one of your pages, or let the app plan it.` };
      addSubject(db, subject, subjectGoalsOf(goals));
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
    librarian.kick();
    coursesChanged();
    return { ok: true };
  });

  // A course's three dots, Rename. The notes' files stay as they are (notes/store.ts), so the search index is filled again
  // with the new name, and the windows that show notes read them again.
  ipcMain.handle(CH.renameCourse, (_event, subject: unknown, name: unknown): CompleteFirstRunResult => {
    if (!isText(subject, 4) || typeof name !== "string") return { ok: false, reason: "The new name was not sent as text." };
    const result = renameSubject(db, subject, name);
    if (!result.ok) return result;
    if (result.changed) {
      notes.reindex();
      coursesChanged();
      notesChanged();
    }
    return { ok: true };
  });

  ipcMain.handle(CH.getCourses, () => coursesView(db, sources, notes, hooks.sorting));
  const guarded = (action: () => void): void => {
    try {
      action();
    } catch {
      // A click on a plan that has already moved on (for example a second yes) changes nothing.
    }
  };
  ipcMain.handle(CH.setConceptDepth, (_e, subject: unknown, key: unknown, depth: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(key) && DEPTHS.includes(depth as Depth)) guarded(() => librarian.setDepth(subject, key, depth as Depth, partOf(part)));
  });
  ipcMain.handle(CH.setConceptDropped, (_e, subject: unknown, key: unknown, dropped: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(key) && typeof dropped === "boolean") guarded(() => librarian.setDropped(subject, key, dropped, partOf(part)));
  });
  ipcMain.handle(CH.setSectionDropped, (_e, subject: unknown, section: unknown, dropped: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(section, 300) && typeof dropped === "boolean") guarded(() => librarian.setSectionDropped(subject, section, dropped, partOf(part)));
  });
  ipcMain.handle(CH.setAdditionTicked, (_e, subject: unknown, key: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(key) && typeof ticked === "boolean") guarded(() => librarian.setAdded(subject, key, ticked, partOf(part)));
  });
  ipcMain.handle(CH.setSplit, (_e, subject: unknown, key: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(key) && typeof ticked === "boolean") guarded(() => librarian.setSplit(subject, key, ticked, partOf(part)));
  });
  ipcMain.handle(CH.setUnsureTicked, (_e, subject: unknown, key: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(key) && typeof ticked === "boolean") guarded(() => librarian.setUnsureTicked(subject, key, ticked, partOf(part)));
  });
  ipcMain.handle(CH.setStudiedTicked, (_e, subject: unknown, section: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(section, 300) && typeof ticked === "boolean") guarded(() => librarian.setStudiedTicked(subject, section, ticked, partOf(part)));
  });
  ipcMain.handle(CH.setConceptStudiedTicked, (_e, subject: unknown, key: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(key) && typeof ticked === "boolean") guarded(() => librarian.setConceptStudiedTicked(subject, key, ticked, partOf(part)));
  });
  ipcMain.handle(CH.setAllStudiedTicked, (_e, subject: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && typeof ticked === "boolean") guarded(() => librarian.setAllStudiedTicked(subject, ticked, partOf(part)));
  });
  ipcMain.handle(CH.setStudiedBefore, (_e, subject: unknown, section: unknown, studied: unknown) => {
    if (isText(subject, 4) && isText(section, 300) && typeof studied === "boolean") guarded(() => librarian.setStudiedBefore(subject, section, studied));
  });
  // A tick's save says whether it worked, so the box never shows a tick that was not kept. A plan's keys have no length of their own; the
  // default of 200 characters only turns away what is not a key.
  ipcMain.handle(CH.setConceptStudiedBefore, (_e, subject: unknown, key: unknown, studied: unknown): CompleteFirstRunResult => {
    if (!isText(subject, 4) || !isText(key) || typeof studied !== "boolean") return { ok: false, reason: "The tick was not sent as a course, a concept and a yes or no." };
    try {
      const reason = librarian.setConceptStudiedBefore(subject, key, studied);
      return reason === null ? { ok: true } : { ok: false, reason };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(CH.setInClass, (_e, subject: unknown, inClass: unknown) => {
    if (isText(subject, 4) && typeof inClass === "boolean") guarded(() => librarian.setInClass(subject, inClass));
  });
  ipcMain.handle(CH.approvePlan, (_e, subject: unknown, part: unknown): ApprovePlanResult => {
    if (!isText(subject, 4)) return { ok: false, reason: "The course could not be found." };
    try {
      librarian.approve(subject, partOf(part));
      return { ok: true };
    } catch (e) {
      coursesChanged();
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(CH.comparePlan, (_e, subject: unknown, part: unknown): RefinePlanResult => {
    if (!isText(subject, 4)) return { ok: false, reason: "The course could not be found." };
    try {
      return librarian.comparePlan(subject, partOf(part));
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(CH.planAgain, (_e, subject: unknown, part: unknown) => {
    if (isText(subject, 4)) guarded(() => librarian.planAgain(subject, partOf(part)));
  });
  ipcMain.handle(CH.dismissMore, (_e, subject: unknown) => {
    if (isText(subject, 4)) guarded(() => librarian.dismissMore(subject));
  });
  ipcMain.handle(CH.refinePlan, (_e, subject: unknown, part: unknown, text: unknown): RefinePlanResult => {
    if (!isText(subject, 4) || typeof text !== "string") return { ok: false, reason: "That refine could not be read." };
    const tooLong = refineTooLong(text);
    if (tooLong !== null) return { ok: false, reason: tooLong };
    try {
      return librarian.refine(subject, partOf(part), text);
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(CH.retryRefine, (_e, subject: unknown, part: unknown) => {
    if (isText(subject, 4)) guarded(() => librarian.retryRefine(subject, partOf(part)));
  });
  ipcMain.handle(CH.dismissRefine, (_e, subject: unknown, part: unknown) => {
    if (isText(subject, 4)) guarded(() => librarian.dismissRefine(subject, partOf(part)));
  });
  ipcMain.handle(CH.retryNote, (_e, subject: unknown, key: unknown) => {
    if (isText(subject, 4) && isText(key)) guarded(() => librarian.retryNote(subject, key));
  });
  ipcMain.handle(CH.dropNote, (_e, subject: unknown, key: unknown) => {
    if (isText(subject, 4) && isText(key)) guarded(() => librarian.dropNote(subject, key));
  });
  ipcMain.handle(CH.writeNow, (_e, subject: unknown, key: unknown) => {
    if (isText(subject, 4) && isText(key)) guarded(() => librarian.writeNow(subject, key));
  });
  ipcMain.handle(CH.writeMore, (_e, subject: unknown, count: unknown, atOnce: unknown) => {
    if (isText(subject, 4) && typeof count === "number" && Number.isInteger(count) && count >= 1 && isAtOnce(atOnce)) guarded(() => librarian.writeMore(subject, count, atOnce));
  });
  ipcMain.handle(CH.putBackMore, (_e, subject: unknown) => {
    if (isText(subject, 4)) guarded(() => void librarian.putBackMore(subject));
  });
  ipcMain.handle(CH.resumeWriting, () => librarian.resumeNow());

  ipcMain.handle(CH.getNoteClaims, (_e, id: unknown) => (isNoteId(id) ? noteClaimsView(studyDir, sources, notes, id) : null));
  ipcMain.handle(CH.getNoteLenses, (_e, id: unknown): NoteLensView[] =>
    isNoteId(id) ? lensesOf(db, id).map((l) => ({ subject: l.subject, subjectName: l.subjectName, depth: l.depth, whyHere: l.whyHere })) : [],
  );
  ipcMain.handle(CH.getClaimDetail, (_e, id: unknown, claimId: unknown) =>
    isNoteId(id) && typeof claimId === "string" && /^c\d+$/.test(claimId) ? claimDetail(studyDir, sources, notes, id, claimId) : null,
  );

  // Work that was in flight when the app last closed carries on now.
  librarian.start();
  return librarian;
}
