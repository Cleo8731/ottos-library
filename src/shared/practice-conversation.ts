// Probing and re-teaching in Practice, and contests, as the window sees them (milestone 3, slice 3: PD-28, PD-30, PD-31). The conversation and the
// re-teach are Review's own screens, given one practice item; what is new here is how a result screen starts one, what the end of one says, and
// how a verdict is contested. The main process and the window both import this, so a change shows as a type error on both sides. Nothing here
// touches the disk or a model.
import type { ConversationView, ProbeReply, ReteachView } from "./probe.ts";
import type { PracticeOk, ResultView } from "./practice-item.ts";

/** The name of the button that starts the conversation: "Find what went wrong" after a miss, "Teach me" after Give up (PD-30, P-14). */
export type ConversationLabel = "Find what went wrong" | "Teach me";

/** What a result screen offers for the conversation (PD-30, P-5, P-14). */
export interface ConversationOffer {
  /** The button's name; null when the result offers none (a clean pass, a result that counts for nothing). */
  label: ConversationLabel | null;
  /** The conversation's button comes before "Next item" (a miss, Give up) rather than after it (a pass with hints). */
  first: boolean;
  /** A conversation about this result was started: it is waiting ("open") or over ("ended"). */
  started: "none" | "open" | "ended";
}

/** One contest of a verdict, with what came of it (PD-28). */
export interface ContestView {
  argument: string;
  outcome: "kept" | "changed";
  reason: string;
}

/** What the end of a conversation and its re-teach says: the ladder's next step, and the one click a mastered skill may be offered. */
export interface ConversationEnd {
  /** The skill or capstone the conversation was about, and its subject. */
  title: string;
  subject: string;
  entryId: number;
  /** How it ended: the re-teach was finished, or the user left. */
  how: "finished" | "left";
  /** What the ladder does next, in the assessment's words ("You step down to rung 2, and ..."); null when there was no assessment. */
  stepLine: string | null;
  /** More than a slip on a mastered skill: Back to rung N is one click; the user takes it or leaves it. */
  back: { conversationId: number; rung: number; rungCount: number; taken: boolean } | null;
  /** Earlier skills the assessment named weak, each with the one sentence why and whether it is on the Practice lists (PD-39). */
  weak: { title: string; why: string; listed: boolean }[];
}

/** What the Practice conversation screen shows now. */
export type PracticeConversationView =
  /** No conversation is open. */
  | { kind: "none" }
  | { kind: "conversation"; sessionId: number; title: string; label: ConversationLabel; conversation: ConversationView }
  | { kind: "reteach"; sessionId: number; title: string; label: ConversationLabel; reteach: ReteachView }
  /** A conversation just ended; the end card is shown once. */
  | { kind: "end"; end: ConversationEnd };

export type PracticeConversationResult =
  | { ok: true; view: PracticeConversationView }
  /** `otherOpen`: a conversation about another skill is open, so the refusal offers the way to that one. */
  | { ok: false; reason: string; otherOpen?: true };

/** The answer to a contest: the verdict stood or changed, why, and the result screen as it is now. */
export type ContestResult = { ok: true; outcome: "kept" | "changed"; reason: string; result: ResultView } | { ok: false; reason: string };

/** The Practice conversation as a waiting thing, for Home's Practice card (RD-43's line, for Practice). */
export interface SavedConversation {
  /** Which part waits: the conversation, the re-teach to be written, or the re-teach to be read. */
  step: "conversation" | "write_reteach" | "reteach";
  title: string;
}

export interface PracticeConversationApi {
  /** "Find what went wrong" / "Teach me" on a result (or on a weak skill a capstone's result named, with its finding): starts the conversation, or reopens the one started. */
  startPracticeConversation(attemptId: number, findingId: number | null): Promise<PracticeConversationResult>;
  /** The open conversation as it is now (also the way back to one left waiting). */
  getPracticeConversation(): Promise<PracticeConversationView>;
  replyPracticeConversation(sessionId: number, turnNumber: number, reply: ProbeReply, thinking: string): Promise<PracticeConversationView>;
  continuePracticeConversation(sessionId: number): Promise<PracticeConversationView>;
  teachMeNowPractice(sessionId: number): Promise<PracticeConversationView>;
  writePracticeReteach(sessionId: number): Promise<PracticeConversationView>;
  /** "End conversation", or "Skip the re-teach": the conversation ends, and the entry's next item is written. */
  leavePracticeConversation(sessionId: number): Promise<PracticeConversationView>;
  /** The end of the re-teach: the conversation ends and the entry's next item is written with the assessment. */
  finishPracticeReteach(reteachId: number): Promise<PracticeConversationView>;
  /** Back to rung N, offered when a mastered skill's assessment found more than a slip. */
  takePracticeBack(conversationId: number): Promise<PracticeOk>;
  /** Contests a verdict: one live call reads the argument and the item (PD-28). */
  contestPracticeVerdict(attemptId: number, argument: string): Promise<ContestResult>;
}

export const PRACTICE_CONVERSATION_CHANNELS = {
  startPracticeConversation: "otto:start-practice-conversation",
  getPracticeConversation: "otto:get-practice-conversation",
  replyPracticeConversation: "otto:reply-practice-conversation",
  continuePracticeConversation: "otto:continue-practice-conversation",
  teachMeNowPractice: "otto:teach-me-now-practice",
  writePracticeReteach: "otto:write-practice-reteach",
  leavePracticeConversation: "otto:leave-practice-conversation",
  finishPracticeReteach: "otto:finish-practice-reteach",
  takePracticeBack: "otto:take-practice-back",
  contestPracticeVerdict: "otto:contest-practice-verdict",
} as const;
