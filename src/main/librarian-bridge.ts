// The Librarian's side of the bridge: the first run, the course plans, the writing
// progress and the note claims. It owns the one Librarian of the app and tells the
// window when a note is committed or the courses' state changes.
import { ipcMain } from "electron";
import { handlePress, notifier } from "./press-bridge.ts";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { StudyDb } from "../core/db.ts";
import { addSubject, background, completeFirstRun, firstRunDone, firstRunGoalOf, firstRunProblem, renameSubject, setBackground, setPurpose } from "../core/learner.ts";
import { claimDetail, noteClaimsView } from "../core/librarian/claim-view.ts";
import { isAtOnce } from "../core/librarian/at-once.ts";
import { Librarian, type LibrarianOptions } from "../core/librarian/librarian.ts";
import { lensesOf } from "../core/librarian/lenses.ts";
import { devPlanSize } from "../core/librarian/planner.ts";
import { coursesView, type SortingNow } from "../core/librarian/view.ts";
import { ownPagesOf } from "../core/sources/own-pages.ts";
import type { NoteStore } from "../core/notes/store.ts";
import type { SourceStore } from "../core/sources/store.ts";
import { studyDayOf } from "../core/study-day.ts";
import { DEPTHS, type Depth, type NoteLensView, type PlanPart } from "../shared/courses.ts";
import { purposeProblem, type FirstRunGoal, type FirstRunInput, type FirstRunState, type NewSubject } from "../shared/first-run.ts";
import type { Background } from "../shared/background.ts";
import { isGoalKind, type GoalFields } from "../shared/goals.ts";
import { GOAL_LEVELS, type GoalLevel } from "../shared/review.ts";
import { backgroundTooLong, firstRunTooLong, refineTooLong } from "../shared/input-caps.ts";
import { LIBRARIAN_CHANNELS as CH, type ApprovePlanResult, type CompleteFirstRunResult, type RefinePlanResult } from "../shared/librarian-api.ts";
import { isNoteId } from "../shared/notes.ts";

const isText = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
/** The keys of the concepts a change on the yes page is for: one row, or the rows the user has picked. */
const isKeys = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((k) => isText(k));
/** A subject as the window sent it; the learner module checks the rest (a name of more than 60 characters is refused there, not cut). */
const subjectOf = (v: Partial<NewSubject> | null): NewSubject => ({ code: String(v?.code ?? ""), name: String(v?.name ?? ""), mode: v?.mode as NewSubject["mode"], inClass: v?.inClass === true, purpose: String(v?.purpose ?? "") });
/** What the user prepares for in a new course, as the window sent it; the learner module checks what each holds. */
const preparesOf = (v: unknown): GoalFields[] =>
  (Array.isArray(v) ? v : []).map((n: unknown): GoalFields => {
    const f = (n ?? {}) as Record<string, unknown>;
    return {
      name: String(f["name"] ?? ""),
      description: String(f["description"] ?? ""),
      dueDate: typeof f["dueDate"] === "string" && f["dueDate"] !== "" ? f["dueDate"] : null,
      level: (GOAL_LEVELS as readonly unknown[]).includes(f["level"]) ? (f["level"] as GoalLevel) : "strong",
      ...(isGoalKind(f["kind"]) ? { kind: f["kind"] } : {}),
    };
  });
/** The three boxes of Background, as the window sent them; null when they are not three texts. */
const backgroundOf = (v: unknown): Background | null => {
  const b = (v ?? {}) as Partial<Record<keyof Background, unknown>>;
  return typeof b.known === "string" && typeof b.style === "string" && typeof b.toward === "string" ? { known: b.known, style: b.style, toward: b.toward } : null;
};
/** Which plan a click is about: the course's own, unless the window says the plan for pages added later. */
const partOf = (v: unknown): PlanPart => (v === "more" ? "more" : "course");

/** What the rest of the app does when the Librarian reaches a point (see LibrarianOptions for each). */
export type LibrarianHooks = Pick<LibrarianOptions, "onChange" | "sortFiles" | "onPlanReady" | "onCourseApproved" | "onConceptsAdded" | "onDepthsChanged" | "onConceptsStarted" | "onNoteCommitted"> & {
  /** Whether a course's files are being sorted now, and why the last sorting did not work out: for what each course's materials wait for. */
  sorting?: SortingNow;
  /** Courses were made, with what the user prepares for in them: each gets its schedule. */
  onGoalsAdded?: () => void;
  /** What the user wants from a course has changed: its files that wait for the user's look are sorted by it again. */
  onWantsChanged?: (subject: string) => void;
};

export function registerLibrarianBridge(db: StudyDb, notes: NoteStore, sources: SourceStore, studyDir: string, usage?: PlanUsage, hooks: LibrarianHooks = {}): Librarian {
  const coursesChanged = notifier(CH.coursesChanged);
  const notesChanged = notifier(CH.notesChanged, 300);
  const dev = devPlanSize(process.env["OTTO_DEV_PLAN_SIZE"]);
  const librarian = new Librarian({
    db,
    notes,
    sources,
    ...(dev === undefined ? {} : { planSize: dev }),
    ...(usage === undefined ? {} : { usage }),
    ...hooks,
    onChange: () => {
      coursesChanged();
      hooks.onChange?.();
    },
    onNoteCommitted: (noteId) => {
      notesChanged();
      hooks.onNoteCommitted?.(noteId);
    },
  });

  ipcMain.handle(CH.getFirstRun, (): FirstRunState => ({ done: firstRunDone(db) }));

  // The window is not trusted to send only what the bridge promises.
  handlePress(CH.completeFirstRun, (_event, input: unknown): CompleteFirstRunResult => {
    const i = input as Partial<FirstRunInput> | null;
    if (i === null || typeof i !== "object" || !Array.isArray(i.goals) || !Array.isArray(i.subjects)) return { ok: false, reason: "The first-run form is not complete." };
    const said = backgroundOf(i.background);
    if (said === null) return { ok: false, reason: "The first-run form is not complete." };
    // Too much text is refused with a plain message, never cut.
    const tooLong = firstRunTooLong({ background: said, goals: i.goals, subjects: i.subjects });
    if (tooLong !== null) return { ok: false, reason: tooLong };
    const checked: FirstRunInput = {
      background: said,
      goals: i.goals.map((g: Partial<FirstRunGoal> | null) => firstRunGoalOf(g)),
      subjects: i.subjects.map(subjectOf),
      minutes: i.minutes ?? null,
    };
    if (firstRunDone(db)) return { ok: false, reason: "The first run is already done." };
    // A subject made from the user's pages needs at least one page taken before the yes.
    const problem = firstRunProblem(checked, studyDayOf(new Date()), (code) => ownPagesOf(sources, code).length) ?? checked.subjects.map(purposeProblem).find((p) => p !== null) ?? null;
    if (problem !== null) return { ok: false, reason: problem };
    completeFirstRun(db, checked);
    hooks.onGoalsAdded?.();
    librarian.coursesAdded(checked.subjects.map((s) => s.code));
    return { ok: true };
  });

  ipcMain.handle(CH.getBackground, (): Background => background(db));
  ipcMain.handle(CH.setBackground, (_event, sent: unknown): CompleteFirstRunResult => {
    const said = backgroundOf(sent);
    if (said === null) return { ok: false, reason: "Your background was not sent as text." };
    const tooLong = backgroundTooLong(said);
    if (tooLong !== null) return { ok: false, reason: tooLong };
    setBackground(db, said);
    return { ok: true };
  });

  // Home's "Add a subject": the same rules as at the first run.
  handlePress(CH.addSubject, (_event, input: unknown, prepares: unknown): CompleteFirstRunResult => {
    if (!firstRunDone(db)) return { ok: false, reason: "Finish the first run first." };
    const subject = subjectOf(input as Partial<NewSubject> | null);
    const unsaid = purposeProblem(subject);
    if (unsaid !== null) return { ok: false, reason: unsaid };
    try {
      if (subject.mode === "course" && ownPagesOf(sources, subject.code).length === 0) return { ok: false, reason: `Give ${subject.name.trim()} at least one of your pages, or let the app plan it.` };
      addSubject(db, subject, preparesOf(prepares));
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
    hooks.onGoalsAdded?.();
    librarian.coursesAdded([subject.code]);
    return { ok: true };
  });

  // A course's three dots, "What you want from it".
  handlePress(CH.setCoursePurpose, (_event, subject: unknown, words: unknown): CompleteFirstRunResult => {
    if (!isText(subject, 4) || typeof words !== "string") return { ok: false, reason: "Your words were not sent as text." };
    const result = setPurpose(db, subject, words);
    if (result.ok) {
      hooks.onWantsChanged?.(subject);
      coursesChanged();
    }
    return result;
  });

  // A course's three dots, Rename. The notes' files stay as they are (notes/store.ts), so the search index is filled again
  // with the new name, and the windows that show notes read them again.
  handlePress(CH.renameCourse, (_event, subject: unknown, name: unknown): CompleteFirstRunResult => {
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
  handlePress(CH.setConceptDepth, (_e, subject: unknown, keys: unknown, depth: unknown, part: unknown) => {
    if (isText(subject, 4) && isKeys(keys) && DEPTHS.includes(depth as Depth)) guarded(() => librarian.setDepth(subject, keys, depth as Depth, partOf(part)));
  });
  handlePress(CH.setConceptDropped, (_e, subject: unknown, keys: unknown, dropped: unknown, part: unknown) => {
    if (isText(subject, 4) && isKeys(keys) && typeof dropped === "boolean") guarded(() => librarian.setDropped(subject, keys, dropped, partOf(part)));
  });
  handlePress(CH.setSectionDropped, (_e, subject: unknown, section: unknown, dropped: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(section, 300) && typeof dropped === "boolean") guarded(() => librarian.setSectionDropped(subject, section, dropped, partOf(part)));
  });
  handlePress(CH.setAdditionTicked, (_e, subject: unknown, keys: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && isKeys(keys) && typeof ticked === "boolean") guarded(() => librarian.setAdded(subject, keys, ticked, partOf(part)));
  });
  handlePress(CH.setUnsureTicked, (_e, subject: unknown, key: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(key) && typeof ticked === "boolean") guarded(() => librarian.setUnsureTicked(subject, key, ticked, partOf(part)));
  });
  handlePress(CH.setStudiedTicked, (_e, subject: unknown, section: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && isText(section, 300) && typeof ticked === "boolean") guarded(() => librarian.setStudiedTicked(subject, section, ticked, partOf(part)));
  });
  handlePress(CH.setConceptStudiedTicked, (_e, subject: unknown, keys: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && isKeys(keys) && typeof ticked === "boolean") guarded(() => librarian.setConceptStudiedTicked(subject, keys, ticked, partOf(part)));
  });
  handlePress(CH.setAllStudiedTicked, (_e, subject: unknown, ticked: unknown, part: unknown) => {
    if (isText(subject, 4) && typeof ticked === "boolean") guarded(() => librarian.setAllStudiedTicked(subject, ticked, partOf(part)));
  });
  handlePress(CH.setStudiedBefore, (_e, subject: unknown, section: unknown, studied: unknown) => {
    if (isText(subject, 4) && isText(section, 300) && typeof studied === "boolean") guarded(() => librarian.setStudiedBefore(subject, section, studied));
  });
  // A tick's save says whether it worked, so the box never shows a tick that was not kept. A plan's keys have no length of their own; the
  // default of 200 characters only turns away what is not a key.
  handlePress(CH.setConceptStudiedBefore, (_e, subject: unknown, key: unknown, studied: unknown): CompleteFirstRunResult => {
    if (!isText(subject, 4) || !isText(key) || typeof studied !== "boolean") return { ok: false, reason: "The tick was not sent as a course, a concept and a yes or no." };
    try {
      const reason = librarian.setConceptStudiedBefore(subject, key, studied);
      return reason === null ? { ok: true } : { ok: false, reason };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  });
  handlePress(CH.setInClass, (_e, subject: unknown, inClass: unknown) => {
    if (isText(subject, 4) && typeof inClass === "boolean") guarded(() => librarian.setInClass(subject, inClass));
  });
  handlePress(CH.approvePlan, (_e, subject: unknown, part: unknown): ApprovePlanResult => {
    if (!isText(subject, 4)) return { ok: false, reason: "The course could not be found." };
    try {
      librarian.approve(subject, partOf(part));
      return { ok: true };
    } catch (e) {
      coursesChanged();
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  });
  // A row can move on while its button is still shown. Even a request that has nothing left to start
  // needs the current view to replace that button. The press sends at most one courses message.
  const start = (action: () => void): void => {
    guarded(action);
    coursesChanged();
  };
  handlePress(CH.planAgain, (_e, subject: unknown, part: unknown) => {
    if (isText(subject, 4)) start(() => librarian.planAgain(subject, partOf(part)));
  });
  handlePress(CH.planFiles, (_e, subject: unknown, part: unknown) => {
    if (isText(subject, 4)) start(() => librarian.planFiles(subject, partOf(part)));
  });
  handlePress(CH.dismissMore, (_e, subject: unknown) => {
    if (isText(subject, 4)) guarded(() => librarian.dismissMore(subject));
  });
  handlePress(CH.refinePlan, (_e, subject: unknown, part: unknown, text: unknown): RefinePlanResult => {
    if (!isText(subject, 4) || typeof text !== "string") return { ok: false, reason: "That refine could not be read." };
    const tooLong = refineTooLong(text);
    if (tooLong !== null) return { ok: false, reason: tooLong };
    try {
      return librarian.refine(subject, partOf(part), text);
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  });
  handlePress(CH.retryRefine, (_e, subject: unknown, part: unknown) => {
    if (isText(subject, 4)) start(() => librarian.retryRefine(subject, partOf(part)));
  });
  handlePress(CH.dismissRefine, (_e, subject: unknown, part: unknown) => {
    if (isText(subject, 4)) guarded(() => librarian.dismissRefine(subject, partOf(part)));
  });
  handlePress(CH.goOverDepths, (_e, subject: unknown): RefinePlanResult => {
    if (!isText(subject, 4)) return { ok: false, reason: "The course could not be read." };
    return librarian.goOverDepths(subject);
  });
  handlePress(CH.takeDepths, (_e, subject: unknown, keys: unknown) => {
    if (isText(subject, 4) && Array.isArray(keys) && keys.every((k) => typeof k === "string")) start(() => librarian.takeDepths(subject, keys));
  });
  handlePress(CH.dismissDepths, (_e, subject: unknown) => {
    if (isText(subject, 4)) start(() => librarian.dismissDepths(subject));
  });
  handlePress(CH.retryNote, (_e, subject: unknown, key: unknown) => {
    if (isText(subject, 4) && isText(key)) start(() => librarian.retryNote(subject, key));
  });
  // A press always tells the window, so its button gets the view that shows the press even when another press got there first.
  handlePress(CH.retryFailedNotes, (_e, subject: unknown) => {
    if (isText(subject, 4)) start(() => librarian.retryFailedNotes(subject));
  });
  handlePress(CH.retryPrerequisites, (_e, subject: unknown, key: unknown) => {
    if (isText(subject, 4) && isText(key)) start(() => librarian.retryPrerequisites(subject, key));
  });
  handlePress(CH.dropNote, (_e, subject: unknown, key: unknown) => {
    if (isText(subject, 4) && isText(key)) guarded(() => librarian.dropNote(subject, key));
  });
  handlePress(CH.writeNow, (_e, subject: unknown, key: unknown) => {
    if (isText(subject, 4) && isText(key)) start(() => librarian.writeNow(subject, key));
  });
  handlePress(CH.writeMore, (_e, subject: unknown, count: unknown, atOnce: unknown) => {
    if (isText(subject, 4) && typeof count === "number" && Number.isInteger(count) && count >= 1 && isAtOnce(atOnce)) start(() => librarian.writeMore(subject, count, atOnce));
  });
  handlePress(CH.putBackMore, (_e, subject: unknown) => {
    if (isText(subject, 4)) guarded(() => void librarian.putBackMore(subject));
  });
  handlePress(CH.resumeWriting, () => librarian.resumeNow());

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
