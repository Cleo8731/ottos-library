// What the user has put in a conversation question's form so far, and the reply it makes. A choice question is one radio group whose
// last row is "Other…", with a text box inline: the user picks an option or types their own answer. Picking an option never clears
// what was typed in Other, so a user who changes their mind back finds their words still there; typing in Other selects its row.
import type { ProbeReply } from "../../shared/probe.ts";

export interface ChoiceDraft {
  /** The option picked, or "other" when the Other row is the one selected; null before anything is chosen. */
  selected: string | "other" | null;
  /** What is typed in the Other row, kept while an option is picked. */
  other: string;
}

export const OTHER = "other";

export const emptyDraft: ChoiceDraft = { selected: null, other: "" };

// An option id is "o1", "o2" and so on, so it can never be the same string as OTHER.
export const pickOption = (draft: ChoiceDraft, optionId: string): ChoiceDraft => ({ ...draft, selected: optionId });
export const selectOther = (draft: ChoiceDraft): ChoiceDraft => ({ ...draft, selected: OTHER });
export const typeOther = (text: string): ChoiceDraft => ({ selected: OTHER, other: text });

/** The reply the draft makes, or null while it is not ready to send (nothing chosen, or Other chosen with nothing typed). */
export function choiceReply(draft: ChoiceDraft): ProbeReply | null {
  if (draft.selected === null) return null;
  if (draft.selected !== OTHER) return { kind: "choice", optionId: draft.selected };
  const text = draft.other.trim();
  return text === "" ? null : { kind: "other", text };
}
