// What a card of Practice says beside its name, and the one thing it lets the learner do, each as an icon alone (the user, 2026-12-22).
// So a card is its name, then its course with its rungs and minutes, whatever its state. The icon's tip has the whole message, with the
// cause of a failure, and the same words are the icon's name for a screen reader.
//
// - A mark is a state or a kind: a bare icon at the right end of the name's line, which answers no press.
// - An act is a button: a framed icon at the card's right edge, which turns while its work runs.
//
// They lie beside the card's own button and never inside it, so a press on one never opens the card. The columns, All mastered skills,
// Waiting to join New and a schedule's days all draw them, so one state looks one way on each.
import { CalendarCheck, CircleDashed, CirclePause, Hourglass, ListX, LoaderCircle, MessageCircle, Puzzle, TriangleAlert, type LucideIcon } from "lucide-react";
import { useLayoutEffect, useRef, type ReactElement, type RefObject } from "react";
import { notOpenReason, type PracticeRow, type PracticeWaitingRow } from "../../shared/practice-lists.ts";
import { useIconTip } from "../HoverNote.tsx";
import { ICON } from "../icons.tsx";
import "./practice-page.css";

/** The colour says which: bad (failed), due (waits for the learner, or held), wait (nothing for the learner to do), kind (what the card is), next (the shown schedule's colour). */
type Tone = "bad" | "due" | "wait" | "kind" | "next";

export interface Mark {
  icon: LucideIcon;
  tone: Tone;
  /** The whole message, in one or two sentences. */
  tip: string;
}

export interface Act {
  icon: LucideIcon;
  /** What a press does; while the work runs, what is happening. */
  tip: string;
  working?: boolean;
  onPress: () => void;
}

/** A failure with its cause: "This problem could not be written: the skill's note could not be read." A cause that starts with a name keeps its capital. */
export function withCause(what: string, cause: string | null | undefined): string {
  if (!cause) return `${what}.`;
  const joined = /^(?:An?|It|Its|Planning|That|The|These|This|Your?) /.test(cause) ? cause.charAt(0).toLowerCase() + cause.slice(1) : cause;
  return `${what}: ${joined}${/[.!?]$/.test(joined) ? "" : "."}`;
}

const working = (tip: string): Mark => ({ icon: LoaderCircle, tone: "wait", tip });

/** What a press on a card, or on Start, is waiting for. */
export const OPENING = working("The problem is being opened.");
export const CHECKING = working("Looking whether the problem can be opened.");

/** How a schedule's next skill stands, and whether its Start waits for that. */
export interface Standing {
  mark: Mark | null;
  blocked: boolean;
}

export const CAPSTONE: Mark = { icon: Puzzle, tone: "kind", tip: "A capstone: it pulls several skills together." };

export const nextOn = (goal: string): Mark => ({ icon: CalendarCheck, tone: "next", tip: `Next on your schedule for ${goal}.` });

/** How a skill stands, or null when its problem is there to open. `reteach`: what waits is the re-teach at the end of its conversation. */
export function stateMark(row: Pick<PracticeRow, "state" | "note" | "ladderFailed">, { error = null, reteach = false }: { error?: string | null; reteach?: boolean } = {}): Mark | null {
  const paused = (tip: string): Mark => ({ icon: CirclePause, tone: "due", tip });
  switch (row.state) {
    case "ready":
      return null;
    case "write_failed":
      return { icon: TriangleAlert, tone: "bad", tip: withCause("This problem could not be written", row.note) };
    case "in_conversation":
      return { icon: MessageCircle, tone: "due", tip: reteach ? "A re-teach of this skill waits for you to read it. The card opens it." : "You left a conversation about this skill partway. The card opens it again." };
    case "being_written":
      return working("Its problem is being written.");
    case "ladder_planning":
      return working("Its ladder is being planned. This can take a few minutes.");
    case "paused":
      return paused(notOpenReason("paused") ?? "");
    case "waiting_for_skill":
      return { icon: Hourglass, tone: "wait", tip: row.note ?? notOpenReason("waiting_for_skill") ?? "" };
    default:
      if (error !== null || row.ladderFailed) return { icon: ListX, tone: "bad", tip: withCause("Its ladder could not be planned", error ?? row.note) };
      if (row.state === "ladder_paused") return paused("The usage stop has paused the planning of its ladder. It goes on by itself when the usage window resets, or press Resume now.");
      return { icon: CircleDashed, tone: "wait", tip: "Its ladder is not planned yet." };
  }
}

/**
 * What a skill or a capstone that has not joined New waits for. A skill that waits for its lesson says so on the button that takes the
 * lesson, and one that waits for its class in ClassWait.tsx.
 */
export function waitMark(row: Pick<PracticeWaitingRow, "waitsFor" | "noteId" | "needs">): Mark | null {
  const wait = (tip: string): Mark => ({ icon: Hourglass, tone: "wait", tip });
  if (row.waitsFor === "note") return wait("Joins New once its note is written.");
  if (row.waitsFor === "lesson") return row.noteId === null ? wait("Joins New after its lesson.") : null;
  return wait(row.needs.length === 0 ? "Joins New once its skills are mastered." : `Joins New once you have mastered ${new Intl.ListFormat("en").format(row.needs)}.`);
}

/** The marks of one card, each in its own place: the state is always the last, so the states of a list stand in one column. */
export interface Marks {
  next?: Mark | null;
  kind?: Mark | null;
  state?: Mark | null;
}

export function CardMarks({ marks, act = null }: { marks: Marks; act?: Act | null }): ReactElement | null {
  const shown = (["next", "kind", "state"] as const).flatMap((place) => (marks[place] ? [{ place, mark: marks[place] }] : []));
  if (shown.length === 0 && act === null) return null;
  return (
    <span className="card-marks">
      {shown.map(({ place, mark }) => (
        <MarkIcon key={place} place={place} mark={mark} />
      ))}
      {act !== null && <ActButton act={act} />}
    </span>
  );
}

function MarkIcon({ place, mark }: { place: string; mark: Mark }): ReactElement {
  const { owner, words } = useIconTip(mark.tip);
  return (
    <span className="card-mark" data-mark={place} data-tone={mark.tone} role="img" aria-label={mark.tip} tabIndex={0} data-arrow-item="" {...owner}>
      <mark.icon {...ICON} size={17} strokeWidth={1.9} className={mark.icon === LoaderCircle ? "spin" : undefined} />
      {words}
    </span>
  );
}

/** `opener`: the button's place for a question that takes its place and gives the keyboard back (RemoveAsk.tsx). */
export function ActButton({ act, opener }: { act: Act; opener?: RefObject<HTMLButtonElement | null> }): ReactElement {
  const { owner, words } = useIconTip(act.tip);
  const own = useRef<HTMLButtonElement>(null);
  const button = opener ?? own;
  // A press is often answered by the card's new state, which has no button. The keyboard then moves to the mark that says the state.
  useLayoutEffect(() => {
    const el = button.current;
    return () => {
      if (el === null || document.activeElement !== el || !el.matches(":focus-visible")) return;
      const marks = el.closest(".card-marks");
      requestAnimationFrame(() => marks?.querySelector<HTMLElement>('[data-mark="state"]')?.focus());
    };
  }, [button]);
  // While it works the button is not `disabled`, which would take away its tip and the keyboard's place; a press then does nothing.
  return (
    <>
      <button
        ref={button}
        type="button"
        className="card-act"
        data-arrow-item=""
        aria-label={act.tip}
        aria-busy={act.working === true}
        aria-disabled={act.working === true}
        onClick={() => {
          if (act.working !== true) act.onPress();
        }}
        {...owner}
      >
        {act.working === true ? <span className="work-spinner" aria-hidden="true" /> : <act.icon {...ICON} size={16} strokeWidth={1.9} />}
      </button>
      {words}
    </>
  );
}
