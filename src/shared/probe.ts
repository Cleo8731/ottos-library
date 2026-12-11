// The probing conversation and the re-teach as the window shows them (RD-37 to RD-40, RD-48). The main process and the window
// both import these, so a change shows as a type error on both sides. Nothing here touches the disk or a model.
//
// What the window is never given: the key of a conversation's choice question and the wrong idea behind each wrong option.
// The user's answers are evidence for the Teacher, not grades, so no screen says which option was right.
import type { Byline } from "./byline.ts";
import type { Answers, Citation, ClaimRef, Lesson } from "./lesson.ts";

// ---- The conversation (RD-37) ---------------------------------------------------------

/** What the Teacher asks at the end of a turn, as the window shows it: the words only. A turn with no question ends with "Go on". */
export type ProbeQuestion =
  | { type: "choice"; question: string; options: { id: string; text: string }[] }
  | { type: "written"; question: string };

/**
 * What the user gave for a turn. "Go on" answers a turn that had no question. "other" answers a choice question in the user's own
 * words, with none of its options picked; "written" answers a written question.
 */
export type ProbeReply =
  | { kind: "choice"; optionId: string }
  | { kind: "other"; text: string }
  | { kind: "written"; text: string }
  | { kind: "idk" }
  | { kind: "go_on" };

/** A citation mark in an explanation: "[1]" standing alone, not an index in code (`items[1]`) and not a link's text. */
export const MARK = /(?<![\w\])])\[(\d+)\](?!\()/g;

/** One citation mark of an explanation: [n] stands for this claim of a note. */
export interface ProbeMark {
  n: number;
  ref: ClaimRef;
}

/** One turn: the Teacher's explanation and question, and the user's answer when there is one. */
export interface ProbeTurnView {
  number: number;
  /** Plain text (it may hold Markdown, maths and code) with [1] marks where it states a fact from a note. */
  explanation: string;
  marks: ProbeMark[];
  /** The passages the marks rest on, by citation key, as they were when the turn was written. */
  citations: Record<string, Citation>;
  noteTitles: Record<string, string>;
  question: ProbeQuestion | null;
  reply: ProbeReply | null;
  thinking: string;
}

/** A concept the user ticked, with the line they wrote on its row. */
export interface TickedConcept {
  noteId: string;
  title: string;
  note: string;
}

/** What is happening in the conversation now. */
export type ConversationNow =
  /** The last turn waits for the user's answer. */
  | { state: "reply" }
  /** The Teacher is writing the next turn; `text` is the explanation so far, word by word where the model streams it. */
  | { state: "writing"; text: string }
  /** A call failed for a reason trying again will not fix: the conversation is saved, and the notice says why (RD-48). */
  | { state: "stopped"; notice: string }
  /** Nothing is running and nothing waits for the user: the conversation was saved and the app started again. */
  | { state: "paused" };

export interface ConversationView {
  ticked: TickedConcept[];
  turns: ProbeTurnView[];
  now: ConversationNow;
  /**
   * What the head of the screen says about what the conversation is about, when it is not Review's "You marked these as unclear" (Practice's
   * conversation is about one item, PD-30). Absent for Review.
   */
  intro?: string;
  /** What leaving it for now does, when a call has stopped it: Practice's words, in place of Review's. Absent for Review. */
  leaveNote?: string;
}

// ---- The re-teach (RD-39, RD-40) ------------------------------------------------------

/** One unit of a re-teach: one cause, taught as a lesson. */
export interface ReteachUnitView {
  noteId: string;
  title: string;
  /** The ticked concepts this unit covers. */
  covers: TickedConcept[];
  lesson: Lesson;
  /** Who wrote the re-teach and when, for the line under the unit's title. */
  byline: Byline;
}

export type ReteachView =
  /** The conversation is finished and the re-teach is not written: "Write my re-teach", with why it stopped when it did. */
  | { state: "write"; notice: string | null; leaveNote?: string }
  /** "Writing your re-teach". */
  | { state: "writing" }
  /** Written and waiting to be read, or half-read: it opens at the unit the user stopped on. */
  | { state: "reading"; reteachId: number; units: ReteachUnitView[]; unitAt: number; answers: Record<number, Answers> };

// ---- What a re-teach keeps (RD-40) ---------------------------------------------------------

/** One unit as it is kept: the cause's concept, the ticked concepts it covers (by id), the assessment row it answers, and the lesson. */
export interface StoredUnit {
  noteId: string;
  title: string;
  covers: string[];
  assessmentId: number;
  lesson: Lesson;
}
