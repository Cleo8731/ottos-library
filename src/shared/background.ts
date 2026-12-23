// What the user says about themselves, on the page Background and at the first run (the user, 2026-12-23): three short texts. The first two go
// with every course plan, note, lesson, question and problem the app writes. The third goes only with lessons, questions and problems, where it
// may choose the setting of an example; it never changes which ideas a course holds or how deep they go.

export interface Background {
  /** What the user knows already. */
  known: string;
  /** How the user likes things explained. */
  style: string;
  /** What the user is working toward beyond any one course. */
  toward: string;
}

export const NO_BACKGROUND: Background = { known: "", style: "", toward: "" };

export interface BackgroundBox {
  key: keyof Background;
  /** The box's name, in the user's voice. */
  name: string;
  example: string;
  /** What the app does with it, where the name does not say it. */
  about: string;
}

export const BACKGROUND_BOXES: readonly BackgroundBox[] = [
  {
    key: "known",
    name: "What I already know",
    example: "For example: I am a nurse with a biology degree. I have never programmed, and I last did maths at school.",
    about: "Everything the app writes starts from here, and a course's plan may mark parts you have studied before.",
  },
  {
    key: "style",
    name: "How I like things explained",
    example: "For example: Start from a small example with real numbers, then give the rule. Short sentences.",
    about: "Every lesson, note, question and problem follows this.",
  },
  {
    key: "toward",
    name: "What I'm working toward",
    example: "For example: A job as a data analyst in a hospital.",
    about: "It only chooses the setting of examples and problems. It never changes which ideas a course holds or how deep they go.",
  },
];

/** The first two texts as one, for the calls that ask who the learner is; empty when neither is written. */
export function whoTheyAre(b: Pick<Background, "known" | "style">): string {
  const style = b.style.trim();
  return [b.known.trim(), style === "" ? "" : `How they like things explained: ${style}`].filter((t) => t !== "").join("\n");
}
