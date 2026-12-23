// What is checked of the design rules (docs/design-rules.md), on one screen (look.ts --check) or on every screen of a full-app
// audit (capture-screens.ts, where a tour step fails). A part of a page that follows the rules carries data-design-rules; the
// check reports when such a part
//   - draws text in a style no role has: each role is a kind of text with one look in each theme (a font, a size, the weights it may take);
//   - holds a fold inside another fold;
//   - does not fit the window's width (this one is asked of every part of the page, converted or not).
// Pages not yet converted are measured but not judged, so each step of the conversion can be released.
//
// The sizes are worked out from the same numbers the style files hold (src/renderer/styles.css: the scale --fs-1 to --fs-7, the reading
// size, the problem sizes), so a change there is made here too.
import type { TextUse } from "./text-styles.ts";

export type Look = "workbench" | "reading-room";

const SANS = "Source Sans 3 Variable";
const MONO = "Cascadia Mono";
const TASK = "CM Serif";
/** Problem text is drawn this much larger than its named size, so that it looks as big as the interface face at that size (--task-scale). */
const TASK_SCALE = 1.109;

/** One theme's numbers, in pixels at the default text size. */
interface Scale {
  /** --fs-1 to --fs-7. */
  fs: readonly [number, number, number, number, number, number, number];
  /** The face of page titles and section headings (--serif). */
  titleFont: string;
  /** Their weight (--w-title). */
  titleWeight: number;
  /** The face and size of reading text (--read-font, --read-size). */
  readFont: string;
  read: number;
  /** A reading text's title and its headings, as multiples of the reading size (--read-title-em, --read-head-em). */
  readTitle: number;
  readHead: number;
  /** Problem text as big as it looks: Review's question, its answers, a Practice statement (--question-size, --answer-size, --problem-size). */
  question: number;
  answer: number;
  problem: number;
}

const SCALES: Record<Look, Scale> = {
  workbench: { fs: [13, 15, 15, 17, 20, 28, 28], titleFont: SANS, titleWeight: 600, readFont: "IBM Plex Serif", read: 17, readTitle: 1.65, readHead: 1.2, question: 18, answer: 15, problem: 14 },
  "reading-room": { fs: [13, 15, 17, 19, 24, 32, 44], titleFont: "Newsreader Variable", titleWeight: 500, readFont: "Newsreader Variable", read: 19, readTitle: 2.3, readHead: 1.27, question: 19, answer: 17, problem: 15 },
};

/** One role's look in one theme. A use fits it when the font matches, the size is one of `sizes` and the weight one of `weights`. */
export interface RoleLook {
  /** The role's name, as docs/design-rules.md lists it. */
  role: string;
  family: string;
  /** In pixels; "any" for text whose size follows the text it sits in (a formula). */
  sizes: readonly number[] | "any";
  weights: readonly number[];
  /** Whether the role is drawn in capital letters; left out, it is not. */
  upper?: boolean;
  /** Whether italics are part of the role (emphasis in reading text, a quoted passage); left out, they are not. */
  italic?: boolean;
}

/** Every role's look in a theme. */
export function rolesOf(look: Look): RoleLook[] {
  const s = SCALES[look];
  const [small, control, body, sub, section, title] = s.fs;
  const roles: RoleLook[] = [
    // ---- Interface text ----
    { role: "page title", family: s.titleFont, sizes: [title], weights: [s.titleWeight] },
    { role: "section heading", family: s.titleFont, sizes: [section], weights: [s.titleWeight] },
    { role: "sub-heading", family: SANS, sizes: [sub], weights: [600] },
    { role: "reading text's sub-heading", family: s.readFont, sizes: [s.read], weights: [600] },
    { role: "body", family: SANS, sizes: [body], weights: [400, 600, 700], italic: true },
    { role: "label, control text, link", family: SANS, sizes: [control], weights: [400, 500, 600, 700] },
    { role: "small text, status text", family: SANS, sizes: [small], weights: [400, 500, 600, 700] },
    { role: "figures", family: SANS, sizes: [section], weights: [700] },
    // ---- Study text ----
    { role: "reading text", family: s.readFont, sizes: [s.read], weights: [400, 600, 700], italic: true },
    { role: "reading text's title", family: s.readFont, sizes: [s.read * s.readTitle], weights: [s.titleWeight] },
    { role: "reading text's heading", family: s.readFont, sizes: [s.read * s.readHead], weights: [600] },
    { role: "problem text", family: TASK, sizes: [s.question * TASK_SCALE, s.problem * TASK_SCALE], weights: [400, 700], italic: true },
    { role: "answer text, in a test", family: TASK, sizes: [s.answer * TASK_SCALE], weights: [400, 600, 700], italic: true },
    { role: "answer text and your own writing, in teaching", family: SANS, sizes: [s.read], weights: [400, 600], italic: true },
    // Code in interface text is the small or the control size (the code box). In study text it follows the text it stands in:
    // 0.82 of it inside a sentence, 0.88 as a block.
    { role: "code", family: MONO, sizes: [small, control, ...[body, s.read, s.question * TASK_SCALE, s.answer * TASK_SCALE, s.problem * TASK_SCALE].flatMap((size) => [size * 0.82, size * 0.88])], weights: [400, 600, 700] },
    { role: "maths", family: "KaTeX_Main", sizes: "any", weights: [400, 700] },
  ];
  // A study box's label ("Question", "Key idea", the speaker of a turn): Reading Room draws it as small capitals of its own size.
  if (look === "reading-room") roles.push({ role: "label of a study box", family: SANS, sizes: [12], weights: [700], upper: true });
  return roles;
}

/** A measured size counts as a role's size within this many pixels: a size is measured to two decimal places, and one worked out from a multiple (19 x 1.27) has more. */
const NEAR = 0.011;

/** The first role a measured use fits, or null when it fits none. */
export function roleOf(use: Pick<TextUse, "family" | "size" | "weight" | "italic" | "upper">, look: Look): string | null {
  for (const r of rolesOf(look)) {
    if (r.family !== use.family) continue;
    if (r.sizes !== "any" && !r.sizes.some((size) => Math.abs(size - use.size) <= NEAR)) continue;
    if (!r.weights.includes(use.weight)) continue;
    if (use.upper !== (r.upper ?? false)) continue;
    if (use.italic && r.italic !== true) continue;
    return r.role;
  }
  return null;
}

/** A style in words, for a problem line: "Source Sans 3 Variable 14.96px, weight 600, capitals". */
export function styleInWords(use: Pick<TextUse, "family" | "size" | "weight" | "italic" | "upper">): string {
  return `${use.family} ${use.size}px, weight ${use.weight}${use.italic ? ", italic" : ""}${use.upper ? ", capitals" : ""}`;
}

/**
 * Page code that lists the folds that sit inside another fold, in the parts of the page that follow the rules. A fold is the app's own
 * (Fold.tsx, class "fold") or the browser's (a details element). Each is named with the fold around it.
 */
export const FIND_NESTED_FOLDS = `(() => {
  const name = (el) => el.tagName.toLowerCase() + [...el.classList].slice(0, 2).map((c) => "." + c).join("");
  const outer = (el) => (el.parentElement ? el.parentElement.closest("details, .fold") : null);
  return [...document.querySelectorAll("[data-design-rules] details, [data-design-rules] .fold")].filter((el) => outer(el) !== null).map((el) => name(el) + " inside " + name(outer(el)));
})()`;

/**
 * What may scroll sideways in a box of its own: lines that cannot be made shorter (code, a formula, a terminal's), a table that a model or
 * the user made, and the row of schedules, which grows with their number. Everything else wraps, stacks or gives up room as the page
 * grows narrower.
 */
export const SIDEWAYS_BY_DESIGN = "pre, .codebox-editor, .term, .katex-display, :is(.lesson-prose, .prose) table, .table-lane, .typed-table-lane, .answer-matrix-lane, .schedule-tabs";

/**
 * Page code that lists what does not fit the window's width: the page when it scrolls sideways, a box in it that does and is not one of
 * those above, and a box that hides what passes its edge. A name cut with three dots on purpose is not one: its whole words are at the
 * pointer. Each is named with the pixels it is short of. The narrowest case is the smallest window at the size Large.
 */
export const FIND_SIDEWAYS = `(() => {
  const name = (el) => el.tagName.toLowerCase() + [...el.classList].slice(0, 2).map((c) => "." + c).join("");
  const page = document.documentElement;
  const found = [];
  if (page.scrollWidth > page.clientWidth + 1) found.push("the page scrolls sideways by " + (page.scrollWidth - page.clientWidth) + " pixels");
  for (const el of document.body.querySelectorAll("*")) {
    const over = el.scrollWidth - el.clientWidth;
    // A box of a few pixels is how a page hides words that only a screen reader hears. Words typed into a one-line field move with the caret.
    if (over <= 1 || el.clientWidth < 24 || el.tagName === "INPUT" || el.closest(${JSON.stringify(SIDEWAYS_BY_DESIGN)}) || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const style = getComputedStyle(el);
    if (style.overflowX === "auto" || style.overflowX === "scroll") found.push(name(el) + " scrolls sideways by " + over + " pixels");
    else if (style.overflowX !== "visible" && style.textOverflow !== "ellipsis") found.push(name(el) + " hides " + over + " pixels at its right");
  }
  return found;
})()`;
