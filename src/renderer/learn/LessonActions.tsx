// The parts every view of Learn shares: one look and one icon for each thing a lesson's button does (the user, 2026-12-15), the
// tick of a finished lesson, the tags for what a look cannot say, and the button a listed lesson shows for where it stands.
//   Start: a play mark, the accent's outline on its light wash. Write: a pencil, plain. Revisit: an open book, no box.
//   Resume: a bookmark, the accent's outline; solid accent where it is the page's one main action (Next lessons' unfinished tray).
import { BookOpen, Bookmark, Check, Pencil, Play, type LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, ReactElement, ReactNode } from "react";
import type { LearnEntry, OutlineLesson, PendingNote, WriteLessonResult } from "../../shared/learn.ts";
import { FloatTip, HoverNote, useHoverTip } from "../HoverNote.tsx";
import { RowState } from "../TableParts.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";

export type ActKind = "start" | "write" | "revisit" | "resume";

const ICONS: Record<ActKind, LucideIcon> = { start: Play, write: Pencil, revisit: BookOpen, resume: Bookmark };
const WORDS: Record<ActKind, string> = { start: "Start", write: "Write", revisit: "Revisit", resume: "Resume" };
/** The play mark and the bookmark are filled shapes; the pencil and the book are lines. */
const FILLED: Record<ActKind, boolean> = { start: true, write: false, revisit: false, resume: true };

export function ActIcon({ kind }: { kind: ActKind }): ReactElement {
  const Icon = ICONS[kind];
  return <Icon size={16} strokeWidth={FILLED[kind] ? 1.5 : 1.75} fill={FILLED[kind] ? "currentColor" : "none"} aria-hidden="true" />;
}

interface ActProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  kind: ActKind;
  /** The page's one main action: Resume in Next lessons' unfinished tray. */
  main?: boolean;
  /** Words in place of the kind's own word. */
  children?: ReactNode;
}

export function Act({ kind, main = false, children, className, ...rest }: ActProps): ReactElement {
  return (
    <button type="button" {...rest} className={`learn-act ${kind}${main ? " main" : ""}${className === undefined ? "" : ` ${className}`}`}>
      <ActIcon kind={kind} />
      <span className="learn-act-words">{children ?? WORDS[kind]}</span>
    </button>
  );
}

/** The mark after a finished lesson's name. */
export function FinishedTick(): ReactElement {
  return (
    <span className="learn-tick" role="img" aria-label="Finished">
      <Check size={16} strokeWidth={2.4} aria-hidden="true" />
    </span>
  );
}

const STUDIED_ABOUT = "You marked this concept Studied before. You can take the lesson as a refresher.";
const CLASS_ABOUT = "Your class has covered this concept. The lesson is optional.";
const EARLY_ABOUT = "You started this topic before your class. The lesson is optional.";

/** The explanation must clear the edge of the scrolling outline. */
function LessonTag({ about, children }: { about: string; children: string }) {
  return <HoverNote note={about}><RowState tone="wait">{children}</RowState></HoverNote>;
}

/** The tags after a lesson's name: how its concept is started already, or that its lesson is optional; and what it builds on. */
export function LessonTags({ startedBy, waitsForClass, buildsOn }: { startedBy: LearnEntry["startedBy"] | "split"; waitsForClass: string | null; buildsOn: readonly string[] }): ReactElement {
  return (
    <>
      {startedBy === "studied" && <LessonTag about={STUDIED_ABOUT}>Studied before</LessonTag>}
      {startedBy === "class" && <LessonTag about={CLASS_ABOUT}>Covered in class</LessonTag>}
      {startedBy === "early" && <LessonTag about={EARLY_ABOUT}>Started</LessonTag>}
      {waitsForClass !== null && <LessonTag about={`Your class has not covered “${waitsForClass}” yet.`}>Optional</LessonTag>}
      {/* Prerequisites are pointed out, never enforced (R2). */}
      {buildsOn.length > 0 && <FloatTip label="About: what this lesson builds on" tip={`It builds on ${buildsOn.join(", ")}, which you have not started.`} />}
    </>
  );
}

/** The target depth belongs to the lesson. It may serve courses asking different depths. */
export function DeeperTag({ entry }: { entry: LearnEntry }): ReactElement | null {
  const { deeper } = entry;
  if (deeper === null) return null;
  const before = `You know this at ${deeper.from}${deeper.fromCourse === null ? "" : ` from ${deeper.fromCourse}`}.`;
  return (
    <LessonTag about={`${before} This lesson takes it to ${deeper.to}.`}>
      Deeper
    </LessonTag>
  );
}

const NO_WRITE: Record<NonNullable<OutlineLesson["noteState"]>, string> = {
  waiting: "Its note hasn’t been written yet.",
  writing: "Its note is being written now.",
  failed: "Its note could not be written. You can try again on the course’s page in the Library.",
  unchecked: "Its note hasn’t been checked yet.",
};

/** Write for a lesson whose note is not ready: grey, and why under the pointer. The keyboard reaches it, so that the words can be read there too. */
export function NoWriteYet({ noteState }: { noteState: NonNullable<OutlineLesson["noteState"]> }): ReactElement {
  const { owner, id, words } = useHoverTip(NO_WRITE[noteState]);
  return (
    <>
      <Act kind="write" aria-disabled="true" aria-describedby={id} {...owner} />
      {words}
    </>
  );
}

/** What a row needs to press a lesson's button, and to show how the press stands. */
export interface LessonHandlers {
  /** Why Write or Start failed on one concept, said under its button. */
  problem: { id: string; message: string } | null;
  onOpen: (id: string, title: string, courseCode?: string) => void;
  onWrite: (id: string) => Promise<WriteLessonResult>;
}

/**
 * A prerequisite another course is still writing uses the same work and retry as its Library page. Learn's table draws it as its
 * other actions, with an icon; `plain` draws it as Home's plain buttons.
 */
export function WriteNote({ id, note, plain = false }: { id: string; note: PendingNote; plain?: boolean }): ReactElement {
  const work = useWork(`write-now/${id}`);
  const retry = note.status === "failed";
  const write = () => void work.run(() => retry ? window.otto.retryNote(note.subject, note.key) : window.otto.writeNow(note.subject, note.key));
  return (
    <span className="learn-act-cell">
      <WorkButton className={plain ? "quiet" : "learn-act write"} working={work.working || note.status === "writing"} workingLabel="Writing note…" tick={false} failed={work.error !== null} onClick={write}>
        {!plain && <ActIcon kind="write" />}
        <span className={plain ? undefined : "learn-act-words"}>{retry ? "Try again" : "Write note"}</span>
      </WorkButton>
      {work.error !== null && <WorkError>{work.error}</WorkError>}
    </span>
  );
}

/**
 * The button of a lesson Learn lists, for where it stands: Resume an unfinished lesson, Start a written one, Write one not written
 * yet. A written lesson that waits for an unfinished one in its course offers that lesson. A failed press says why under the button.
 */
export function EntryAction({ entry, handlers, main = false }: { entry: LearnEntry; handlers: LessonHandlers; main?: boolean }): ReactElement {
  const lesson = useWork(`write-lesson/${entry.id}`);
  if (entry.noteToWrite !== undefined) return <WriteNote id={entry.id} note={entry.noteToWrite} />;
  const { problem, onOpen, onWrite } = handlers;
  const write = (): void => void lesson.run(() => onWrite(entry.id));
  const failed = problem?.id === entry.id ? problem.message : null;
  let button: ReactElement;
  if (entry.status === "in_progress") {
    button = <Act kind="resume" main={main} onClick={() => onOpen(entry.id, entry.title, entry.courseCode)} />;
  } else if (entry.status === "written" && entry.waitsForId !== null && entry.waitsFor !== null) {
    const { waitsForId, waitsFor } = entry;
    button = (
      <Act kind="resume" title={`Finish ${waitsFor} first`} onClick={() => onOpen(waitsForId, waitsFor, entry.courseCode)}>
        Resume {waitsFor}
      </Act>
    );
  } else if (entry.status === "written") {
    button = <Act kind="start" onClick={() => onOpen(entry.id, entry.title, entry.courseCode)} />;
  } else {
    button = (
      <WorkButton className="learn-act write" working={entry.status === "writing" || lesson.working} workingLabel="Writing lesson…" tick={false} failed={failed !== null} onClick={write}>
        <ActIcon kind="write" />
        <span className="learn-act-words">Write</span>
      </WorkButton>
    );
  }
  return (
    <span className="learn-act-cell">
      {button}
      {failed && <WorkError>{failed}</WorkError>}
    </span>
  );
}

/** A study day ("2026-12-08") as the calendar day it names, at the start of that day on this computer's clock. */
export function dayDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/**
 * Today's study day on this computer's clock: a day runs from 4 a.m. to 4 a.m. (R20, src/core/study-day.ts), so a time before
 * 4 a.m. belongs to the day before.
 */
export function todayStudyDay(now: Date = new Date()): string {
  const shifted = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() - 4, now.getMinutes());
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${shifted.getFullYear()}-${pad(shifted.getMonth() + 1)}-${pad(shifted.getDate())}`;
}

/** A study day as "Dec 8", or "Dec 8, 2025" for a day of another year. */
export function shortDate(day: string, now: Date = new Date()): string {
  const at = dayDate(day);
  const sameYear = at.getFullYear() === dayDate(todayStudyDay(now)).getFullYear();
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}
