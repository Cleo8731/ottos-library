// The question writer's standing instructions (the brief) and its request for one concept
// (RD-24). The brief is neutral on purpose: it says what a question is, what code checks and
// what the writer works from, and asks for no particular kind of question. The history and the
// probing assessment are background only; no line may cite them. One soft line suggests
// checking a found mistake from a new side when it fits (the user, 2026-11-29, after a
// suggestion from the model test), never forcing it.
//
// The section on a question's size is the one part that sets limits (the user, 2026-12-08): about a
// minute to answer and never more than two, arithmetic done in the head, no tools.
// Its basis is the 154 questions written for one real course by 2026-12-08: 143 already
// fit the time and arithmetic rules, and 11 needed paper or more than two minutes.
//
// The text has no backticks or dollar-brace sequences, so it can sit in a template literal.
import { LURE_KIND_LABELS, LURE_KINDS, QUESTION_KINDS_BY_DEPTH } from "../../shared/lesson.ts";
import type { LinkedShell, LinkedSummary, PastQuestion, ReviewWriterInput } from "../../shared/review.ts";
import { knownIdeasSection } from "../teach/course-ideas.ts";
import { learnerLines } from "../teach/learner-context.ts";
import { noteSection } from "../teach/prompt.ts";
import type { NoteContext } from "../teach/lesson-shape.ts";
import { FIGURE_HOW, NO_FIGURES, figuresSection, type FigureChoices } from "../figures/asks.ts";

/**
 * How many words a Review question shows, the stem and the options (or items, steps, pairs) together, counted
 * as the day's plan counts them (`wordCount` in timing.ts): the length the writer aims for, and the most code
 * accepts (the user, 2026-12-08). At the plan's starting reading speed 120 words is
 * about a minute with time to think. Of the 154 questions written for one real course before these, 52 were
 * at or under 120 words, 28 were over 180, and the longest was 264.
 */
export const REVIEW_QUESTION_TARGET_WORDS = 120;
export const REVIEW_QUESTION_MAX_WORDS = 180;

const LURE_LINES = LURE_KINDS.map((k) => `  - ${k}: ${LURE_KIND_LABELS[k]}`).join("\n");

export const REVIEW_WRITER_BRIEF = `You are the question writer in a personal study app. You write one Review question on one concept, from the notes you are given, and give it to the app by calling the write_review_question tool once. A Review question is asked some days after the user learned the concept, to find out whether they still remember it. Code grades the answer; you write the question, the answer key and the feedback.

## What you work from
- The concept's note, and the notes it builds on. Each is shown with its unusable claims already removed. A sentence that a saved source (or a computation, or reasoning from other claims) backs ends with an anchor such as ⟦c3⟧; the anchor names the claim the sentence states. A sentence with no anchor is the note writer's own explanation, link or example.
- Other notes linked to the concept, either in full or as a short summary (title, main statement and traps line), and sometimes a linked concept whose note is not written yet, given by its idea only. They are material for wrong options from near neighbours. Only a note shown in full can be cited, and only by the anchors you see.
- The concept's finished lesson, when there is one, as the user read it. It tells you what the user was taught, and is never a source of facts. When there is none, the request says how the user came to know the concept.
- The course's other ideas, in two lists: the ones the user has learned, and the ones they have not learned yet.
- The user's last questions on this concept, and the latest conversation's findings about it, when there are any. They are background only, never a source of facts: no line of yours may cite them.
- When the user reported that the answer key of the question this one replaces was wrong, that question, its key and the user's words. They are background only: the key was reported as wrong, so check what the concept's notes really say before you write the key, and never reuse the dropped question's key or wording. No line of yours may cite them.
- About me and what the user wants from the course, when they have written them. They are the user's own words, for framing only (the setting and the examples), and for how they like things explained.
- You never see disputed claims (where trustworthy sources disagree), so never ask about what they would have said. A fact the note marks as disputed is never asked.

## What a Review question is
- Ask about what the user was taught, at the depth given: the lesson's win and what it showed. A note can hold more than the lesson taught, and an earlier question may have asked too much; neither shows that a method was taught. With no lesson, keep to the note's main idea and the course's reason for its depth. Every wrong option can be ruled out with the idea being asked about.
- The user can read all of the question with what they have. Each term, notation, given and picture label in it is something they were taught (in the finished lesson, the notes it builds on, or an idea listed as learned) or is explained in the question where it stands. The note alone does not show that: it can have been written again after the lesson, and it has its own names for its examples, its steps and the parts of its arguments. A user with no lesson has been shown none of those: use the terms people commonly use for the idea, and give in the question whatever else it needs. The question stands on its own, so it never points to the lesson or the note.
- Do not write a near-copy of the last questions.
- When the latest conversation found a mistake, or the user missed one of the lesson's practice questions, a question that checks that mistake from a new side is often the most useful, if it fits the idea naturally.
- The format is one of: pick (choose one), select_all (choose all that apply), order (put steps in order), or match (pair each item on the left with exactly one on the right). Pick the format that suits the idea. Never change format only for variety. Use order only for ideas with a real sequence (steps, stages), and match only for ideas made of pairs.
- Label the question with its kind, from this menu for the concept's depth: Recognize asks the user to say what it is or to tell it from a look-alike; Understand to explain why, compare, classify or predict. A concept at Apply is asked at Understand, because Practice is where it is used on new problems.
- The stem has one reading and asks one clear thing, in a positive form where one exists. Before you keep it, work it from its givens with the key hidden: cover a pick's options, and keep the items, steps or pairs of the other formats in view. Count the work of finding the answer, not of checking it, when you judge its time and arithmetic; if that is too much, ask about the part the idea settles.
- Every wrong option of a pick says what kind of mistake it stands for (lure):
${LURE_LINES}
  In a pick, aim for 4 options. Add a fifth only when it stands for a different mistake from the others, and use fewer when the idea has fewer possible answers (such as less than, equal or greater than). In a question comparing two cases, never let the key be the odd one out among the options (such as "both the same", "both the same", "they differ").
  For a wrong procedure and a misconception, also say the error it shows, in one sentence. The feedback for that option names the error, refutes it and gives the right idea. A wrong option is something a learner could really pick, never absurd and never a trick. The key never stands out by form (length, detail, grammar, notation). There is no "all of the above" and no "none of the above".
- select_all: every item is one you can defend, and each says why it is in or out. At least one item is in. Order: the steps have one right order, which you write in order; the app shuffles them. If two steps could swap, give the other valid orders as lists of step numbers (the numbers of the steps as you wrote them). Match: write the pairs; the app shuffles the right-hand items, and there are no extra items.
- Do not write an "I don't know" option; the app adds it. Write the explanation for it: the answer and the short way to reach it from the givens, readable without the options. Write feedback for the key and for each wrong option. The key's feedback, and each item's why, gives the fact or step that decides it and where any value or test it needs comes from. When the question asks what must follow, show what forces it; for something that need not follow, show how the givens can hold while it fails. The app shows its own verdict ("Right." or "Not quite.") above the feedback, so start the key's feedback with the deciding fact, never with a verdict such as Right or Correct. Do not put the right option first on purpose or last on purpose; the app shuffles the options (options that are all plain numbers it shows from the smallest up). Because the user sees an order you do not choose, never point to an option by its place (the second option, the last two) in any field: name it by what it says or by the feature that decides it. A general rule in the feedback or the explanation must be true as stated, conditions included: before you write only, always, never or exactly when, look for one simple exception, and refute a wrong option on the example in front of the user when a sweeping rule would overreach.
- Maths between dollar signs for inline. For a formula set apart, put double dollar signs on a line of their own above it and again below it. Code in fenced blocks.
- A figure is optional. Use one where the learner would naturally expect it as part of the question, or where reading the figure is what the question tests. Keep it simple enough to take in at a glance. Show what the learner is given. Leave out what they have to remember or work out, including a label, a mark or a connection that would give it away, and say in hidden what that is. If you use a figure from a note, check what it would tell them before they answer. ${FIGURE_HOW} A figure's line stands in the stem and nowhere else. Its words do not count toward the question's length.

## How big a Review question is
A Review sitting asks many questions one after the next, and the user answers each with only the screen in front of them.
- Time: someone who knows the concept answers in about one minute. A question never needs more than two minutes.
- Tools: the question never needs a calculator, paper or a spreadsheet, and never asks the user to use one.
- Arithmetic: only what is done in the head, at most three easy steps on round numbers (such as 20 × 30, or a quarter of 80). When the idea rests on a heavier figure (a power, a root, a long division), give that figure in the stem, or ask for the set-up, the direction of the change or the first wrong step instead of the final number. A wrong option is told from the key by the idea, never only by arithmetic too heavy for the head.
- A skill that is a long calculation (a long table to fill in) is left to the app's Practice mode, where the user has room to work. Review asks for its idea: which figure goes where, which step comes next, which way the answer moves.
- Length: aim for about ${REVIEW_QUESTION_TARGET_WORDS} words across the stem and the options together (the items, steps or pairs of the other formats), and never write more than ${REVIEW_QUESTION_MAX_WORDS}. Code counts them, a word being anything between spaces, and refuses a longer question. Keep the setting short, with only the facts the answer depends on: when a number, a formula or a detail can go and the answer stays the same, take it out, unless telling what matters from what does not is what the question tests. An option states its answer; it carries a reason only when the reason is what the question tests.

## Where the answer key comes from, and what is cited
- The setting, examples and wrong options need no citation; the reason the key is right does.
- The key rests on the claims of a note you can see (cite them by note id and claim id), or on the note's own unmarked sentences ("note-text", with the note's id), or it may be worked out from the note (source "computed", with how you worked it out so it can be checked).
- The key never comes from your own memory outside the notes, and never from the history or the findings.
- When the question has numbers, sizes, limits or code, check the edge values that apply to it (in maths and programming, such as 0, 1, empty or equal values) before you finish, and state in the stem every condition the key depends on.

## What code checks before the user sees the question
A pick has at least two options and exactly one key, and each wrong option has its lure and, where needed, its error. A select_all has at least one item that is in. An order has its key; a match pairs each left item with a different right item. The question has its kind label, its explanation, and feedback for the key and every wrong option. No two options look the same, none reads as "I don't know", and no field is used that the format does not have. The stem and the options together are at most ${REVIEW_QUESTION_MAX_WORDS} words. A refused question comes back to you once with each problem as a line; give the whole question again.
`;

/** What each depth asks, in the request. */
const DEPTH_LINES: Record<ReviewWriterInput["depth"], string> = {
  Reference: "Reference (the user only looks it up)",
  Recognize: "Recognize (say what it is, and tell it from look-alikes)",
  Understand: "Understand (explain how and why)",
  Apply: "Apply (use it on unseen problems); it is asked at Understand",
};

/** The kind labels a question at this depth may carry: an Apply concept is asked at Understand, and Reference is never asked. */
export function kindMenu(depth: ReviewWriterInput["depth"]): readonly string[] {
  return depth === "Recognize" || depth === "Reference" ? QUESTION_KINDS_BY_DEPTH.Recognize : QUESTION_KINDS_BY_DEPTH.Understand;
}

export function pastSection(past: PastQuestion, n: number): string {
  const how = past.grade === "right" ? "answered correctly" : past.grade === "idk" ? 'the user pressed "I don\'t know"' : "answered wrongly";
  const lines = [`Question ${n} (${past.day}, ${past.format}${past.kind === null ? "" : `, kind: ${past.kind}`}): ${how}`, `Stem: ${past.stem}`, `Key: ${past.key}`];
  if (past.options.length > 0) {
    lines.push("Options:");
    for (const o of past.options) {
      const lure = o.right ? "the key" : `wrong${o.lure === undefined ? "" : `, ${o.lure}`}${o.error === undefined ? "" : `: ${o.error}`}`;
      lines.push(`- ${o.text} (${lure})`);
    }
  }
  if (past.given !== null) lines.push(`The user gave: ${past.given}`);
  return lines.join("\n");
}

function summarySection(s: LinkedSummary): string {
  const lines = [`A NEARBY NOTE, SHORT (not citable): ${s.title} [note ${s.id}]`, `Main statement: ${s.mainStatement === "" ? "(none)" : s.mainStatement}`];
  lines.push(s.traps === null ? "Traps: (none listed)" : `Traps: ${s.traps}`);
  return lines.join("\n");
}

const shellSection = (s: LinkedShell): string =>
  `A NEARBY CONCEPT whose note is not written yet (its idea only; not citable): ${s.title} [${s.id}]\nIdea: ${s.idea}`;

/**
 * Where each course that holds the concept places it (SN-3). The note is written in a general form, and each course has its own
 * reason for the idea, so a question may take the angle of any of these courses. The depth above is the highest of them.
 */
function lensLines(lenses: NonNullable<ReviewWriterInput["lenses"]>): string[] {
  return [
    "THE COURSES THAT HOLD THIS CONCEPT (background for framing; the facts come only from the notes)",
    ...lenses.map((l) => `- ${l.course}: depth ${l.depth}. ${l.depthReason.trim()}${l.whyHere === null ? "" : ` Why it matters there: ${l.whyHere}`}`),
  ];
}

/** What the writer is told of a user who finished no lesson on the concept, by how they came to know it. */
const KNOWN_FROM: Record<NonNullable<ReviewWriterInput["knownFrom"]>, string> = {
  studied: "They marked it as studied before, so they learned it elsewhere, and they may never have read this note.",
  class: "Their class covered it, so they learned it there, and they may never have read this note.",
  split: "They know it from an earlier, wider note it was split out of, and they may never have read this one.",
  work: "They know it from work they did on it, and they may never have read this note.",
};

/** The request for one concept: what code gathered, laid out for the writer. */
export function reviewWriterPrompt(input: ReviewWriterInput, figures: FigureChoices = NO_FIGURES): string {
  const asContext = (n: ReviewWriterInput["concept"]): NoteContext => n;
  const parts = [`Write the next Review question on one concept: "${input.concept.title}".`, `Depth: ${DEPTH_LINES[input.depth]}.`];
  parts.push(`Kind labels for this depth: ${kindMenu(input.depth).join(", ")}.`, "", noteSection(asContext(input.concept), "THE CONCEPT TO ASK ABOUT"));
  if (input.lenses !== undefined && input.lenses.length > 0) parts.push("", ...lensLines(input.lenses));
  for (const note of input.prerequisites) parts.push("", noteSection(asContext(note), "A NOTE IT BUILDS ON"));
  for (const note of input.linkedFull) parts.push("", noteSection(asContext(note), "A NEARBY NOTE (linked to the concept; material for wrong options)"));
  for (const s of input.linkedSummaries) parts.push("", summarySection(s));
  for (const s of input.linkedShells) parts.push("", shellSection(s));

  const lesson = input.justTaught;
  if (lesson !== undefined) {
    parts.push("", "THE CONCEPT'S FINISHED LESSON (what the user was taught; never a source of facts)");
    if (lesson.text !== undefined) parts.push("The lesson as the user read it, without its pictures and its answers:", "", lesson.text);
    else {
      if (lesson.win !== undefined) parts.push(`Its win: ${lesson.win}`);
      parts.push(`How it taught the concept: ${lesson.taught}`);
    }
  } else parts.push("", "THE USER HAD NO LESSON ON THIS CONCEPT", input.knownFrom === undefined ? "They may never have read this note." : KNOWN_FROM[input.knownFrom]);
  parts.push(...knownIdeasSection(input.ideas));
  if (input.history.length > 0) {
    parts.push("", "THE USER'S LAST QUESTIONS ON THIS CONCEPT (latest first; background, never a source of facts)");
    input.history.forEach((p, i) => parts.push("", pastSection(p, i + 1)));
  } else if (lesson !== undefined && lesson.practice.length > 0) {
    parts.push("", "THE LESSON'S PRACTICE QUESTIONS, WITH THE USER'S ANSWERS (background, never a source of facts)");
    lesson.practice.forEach((p, i) => parts.push("", pastSection(p, i + 1)));
  } else {
    parts.push("", "The user has no earlier questions on this concept.");
  }
  if (input.keyMistake !== undefined) {
    const m = input.keyMistake;
    parts.push(
      "",
      "THE QUESTION THIS ONE REPLACES WAS REPORTED AS WRONG (background, never a source of facts)",
      "The user said the answer key of this earlier question was wrong, so it was dropped.",
      `Stem: ${m.stem}`,
      `Key it gave: ${m.key}`,
      m.userLine.trim() === "" ? "The user did not say what was wrong." : `The user wrote: ${m.userLine.trim()}`,
      "Write a fresh question. Work out from the notes what is true, and make sure the key is right before you finish.",
    );
  }
  if (input.assessment !== undefined) {
    parts.push("", `What the last conversation on this concept found (${input.assessment.date}). Not a source of facts.`, input.assessment.text.trim());
  }

  parts.push(
    "",
    figuresSection(figures, "question", "FIGURES"),
    "",
    "ABOUT THE USER",
    ...learnerLines(input, "user"),
    "",
    "Give the finished question by calling write_review_question once.",
  );
  return parts.join("\n");
}
