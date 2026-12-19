// The answer key (PD-5 check 1, fair judging: the user, 2026-12-18): what code may settle alone of a learner's final answer.
// Code is sure only of the answer that is the key as written, or the same plain number to the same decimal places; it calls an answer
// wrong only for two plain numbers that differ, on a problem with one right answer and no work shown. Every other answer goes to the
// judge, which decides it by meaning (`judge.ts`).

import { isStructured, keyAnswer, type AnswerEditor, type AnswerRecord } from "../../shared/answer-record.ts";
import type { AnswerKind, ItemContent } from "../../shared/practice-lists.ts";

/** What parts a final answer of several values: commas, semicolons, line breaks and "and". */
const SEPARATOR = /\s*(?:,|;|\n|\band\b)\s*/i;

/** A number as the writer's key may give one: a sign, digits, a point and digits, an exponent; a leading dollar sign and thousands commas allowed. */
const NUMBER_KEY = /^[+-]?\$?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[+-]?\d+)?$/i;

/** Whether a key is a number, which code can work out: every value of the key is one (the writer then works it out with run_code, PD-18). */
export function isNumericKey(key: readonly string[]): boolean {
  const keys = key.map((k) => k.trim()).filter((k) => k !== "");
  return keys.length > 0 && keys.every((k) => /\d/.test(k) && NUMBER_KEY.test(k));
}

/** The parts of an item's content that decide whether it asks for a final answer, and what code may settle of it alone. */
export interface FinalAnswerItem {
  workspace: ItemContent["workspace"];
  checks: readonly string[];
  answerKey: readonly string[] | null;
  answerKind?: AnswerKind | null;
  /** The box the final answer is given in; absent or null for the plain box of several lines. */
  answerEditor?: AnswerEditor | null;
}

/**
 * Whether an item asks the learner for a final answer, compared alone with the key: it is answered in the app by typing or on paper, its
 * checks include the answer key, and it has a key. The work (typed text, handwriting, photos) is then "show your work".
 */
export function asksFinalAnswer(content: FinalAnswerItem): boolean {
  return (content.workspace === "text_box" || content.workspace === "paper") && content.checks.includes("answer_key") && content.answerKey !== null && content.answerKey.length > 0;
}

// ---- Fair judging: what code may settle alone (the user, 2026-12-18) ----------------------------------------------------------

/** What code says of a final answer: right or wrong when it is sure, and otherwise that the judge decides. */
export type FinalByCode = "right" | "wrong" | "judge";

/**
 * The text compared for a sure match: each line trimmed, each run of spaces in a line made one space, and empty lines left out. The line
 * breaks that stay count, since in some answers a line carries meaning (a row, a step), so an answer split over lines never matches a key
 * on one line for sure: the judge reads it. Nothing else changes: capitals, marks and words count.
 */
function exact(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line !== "")
    .join("\n");
}

/** A plain number whose thousands are marked with commas ("1,000", "12,345.6"): one value, never values parted by its commas. */
const GROUPED_NUMBER = /^[+-]?\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;

/**
 * A plain decimal number as code compares it, or null for anything else: a sign, digits (thousands may be marked with commas), and a
 * point with digits after it. No exponent, unit, symbol or word: those are forms only the judge may weigh. `value` is the number with
 * its sign, leading zeros and thousands commas made one way, its decimal places kept as written, so two numbers written to the same
 * places are equal exactly when their values are, however long they are.
 */
function plainNumber(text: string): { value: string; places: number } | null {
  const m = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d+))?$/.exec(text);
  if (m === null || (m[2] === "" && m[3] === undefined)) return null;
  const whole = (m[2] as string).replace(/,/g, "").replace(/^0+(?=\d)/, "") || "0";
  const places = m[3] ?? "";
  const zero = /^0*$/.test(whole + places);
  return { value: `${m[1] === "-" && !zero ? "-" : ""}${whole}.${places}`, places: places.length };
}

/** The same answer for certain: the same text, or plain numbers written to the same decimal places with the same value. */
function sureSame(answer: string, key: string, numeric: boolean): boolean {
  if (answer === key) return true;
  if (!numeric) return false;
  const a = plainNumber(answer);
  const k = plainNumber(key);
  return a !== null && k !== null && a.places === k.places && a.value === k.value;
}

/**
 * Code's sure comparisons of a final answer with its key, made on the whole answer box. Right: the answer is the key as written (capitals,
 * marks and words count, so "CO" is not "Co" and "x'" is not "x"), or the same plain number written to the same decimal places (1,157.63
 * for 1157.63; not 0.5 for 0.500, which a problem may forbid), or the key's several values, each one so, in the key's order, or in any
 * order when they may come in any order. Wrong: only for a problem known to have one right answer, a number, with no work shown, when the
 * answer and the key are plain numbers to the same decimal places that differ (0.998 for 0.999). Everything else goes to the judge,
 * which decides it by meaning: an equation, a sentence, two answers, a hedge, another form, an item written before answer kinds.
 * An answer given in one of the app's own boxes is compared part by part with the key read the same way (`compareParts`), when both
 * can be read so.
 */
export function compareFinal(content: FinalAnswerItem, finalAnswer: string, workShown: boolean, record?: AnswerRecord | null): FinalByCode {
  const editor = content.answerEditor ?? null;
  // Code cannot read a drawing: the judge holds it to the key's words.
  if (editor?.kind === "drawing") return "judge";
  if (isStructured(editor) && record != null && record.kind === editor.kind) {
    const keyRecord = keyAnswer(editor, content.answerKey ?? []);
    if (keyRecord !== null) return compareParts(record, keyRecord, content.answerKind ?? null, workShown);
  }
  const key = (content.answerKey ?? []).map(exact).filter((k) => k !== "");
  const kind = content.answerKind ?? null;
  const answer = exact(finalAnswer);
  if (key.length === 0 || answer === "") return "judge";
  // Numbers compare as numbers for a number or values; text, quantities, expressions and meanings only as written.
  const numeric = kind === null || kind.kind === "number" || kind.kind === "values_in_order" || kind.kind === "values_any_order";
  if (key.length === 1) {
    if (sureSame(answer, key[0] as string, numeric)) return "right";
  } else {
    // Several values: in the key's order always; in any order unless the kind says the order matters (an item from before the kinds was
    // told "in any order"). An empty entry ("2,,3") is kept, so it never matches.
    const given = GROUPED_NUMBER.test(answer) ? [answer] : answer.split(SEPARATOR).map((g) => g.trim());
    const anyOrder = kind === null || kind.kind === "values_any_order";
    const same = (a: string, k: string): boolean => sureSame(a, k, numeric);
    if (given.length === key.length && (given.every((g, i) => same(g, key[i] as string)) || (anyOrder && pairsUpWith(given, key, same)))) return "right";
  }
  const oneAnswer = kind !== null && kind.kind === "number" && !kind.several && key.length === 1;
  if (oneAnswer && !workShown) {
    const a = plainNumber(answer);
    const k = plainNumber(key[0] as string);
    if (a !== null && k !== null && a.places === k.places && a.value !== k.value) return "wrong";
  }
  return "judge";
}

/**
 * Code's sure comparisons of an answer given in one of the app's own boxes with the key read as the same kind of record, by the same
 * rules as `compareFinal`: right when every part is the key's (a number to the same decimal places, the unit as written; each value in its
 * place, or paired off once each when the order does not matter; a grid of the same size, headings and dividing line, each cell the key's);
 * wrong only for one plain number in a number box, on a problem with one right answer and no work shown, that differs from the key's at
 * the same decimal places. Everything else goes to the judge: a unit written another way, a cell in another form, a matrix of another size.
 */
function compareParts(given: AnswerRecord, key: AnswerRecord, kind: AnswerKind | null, workShown: boolean): FinalByCode {
  const numeric = kind === null || kind.kind !== "text";
  const same = (a: string, k: string): boolean => sureSame(exact(a), exact(k), numeric);
  if (given.kind === "number" && key.kind === "number") {
    if (same(given.value, key.value) && exact(given.unit) === exact(key.unit)) return "right";
    const oneAnswer = kind !== null && kind.kind === "number" && !kind.several;
    const a = plainNumber(exact(given.value));
    const k = plainNumber(exact(key.value));
    if (oneAnswer && !workShown && exact(given.unit) === exact(key.unit) && a !== null && k !== null && a.places === k.places && a.value !== k.value) return "wrong";
    return "judge";
  }
  if (given.kind === "values" && key.kind === "values") {
    // An empty box at the end of a list the learner grows is no value; one in a list of set places stays, and never matches.
    const values = given.values.length === key.values.length ? given.values : given.values.filter((v) => v.trim() !== "");
    if (values.length !== key.values.length) return "judge";
    if (values.every((v, i) => same(v, key.values[i] as string))) return "right";
    return kind?.kind === "values_any_order" && pairsUpWith(values, key.values, same) ? "right" : "judge";
  }
  if (given.kind === "formula" && key.kind === "formula") return sameLatex(given.latex, key.latex) ? "right" : "judge";
  if (given.kind === "grid" && key.kind === "grid") {
    const fits = given.headings === key.headings && given.divider === key.divider && given.cells.length === key.cells.length;
    const cell = (a: string, k: string): boolean => same(a.replace(/\$/g, ""), k.replace(/\$/g, ""));
    return fits && given.cells.every((row, r) => row.length === key.cells[r]?.length && row.every((c, i) => cell(c, key.cells[r]?.[i] as string))) ? "right" : "judge";
  }
  return "judge";
}

/**
 * Whether two formulas are the same LaTeX once what only spaces it out is left out: spaces, thin spaces, \left and \right, and braces
 * around one character ("x^{2}" and "x^2"). Anything else, an equal formula written another way included, is the judge's to decide.
 */
export function sameLatex(a: string, b: string): boolean {
  const plain = (t: string): string =>
    t
      .replace(/\$/g, "")
      .replace(/\\(?:left|right)(?![a-zA-Z])/g, "")
      .replace(/\\[,;:! ]/g, "")
      .replace(/\s+/g, "")
      .replace(/([\^_])\{([^{}\\])\}/g, "$1$2");
  return plain(a) !== "" && plain(a) === plain(b);
}

/** Whether each given value can be paired with its own key value by `same`, every pairing tried. */
function pairsUpWith(given: readonly string[], keys: readonly string[], same: (a: string, k: string) => boolean): boolean {
  if (given.length === 0) return true;
  const [first, ...rest] = given;
  return keys.some((k, i) => same(first as string, k) && pairsUpWith(rest, [...keys.slice(0, i), ...keys.slice(i + 1)], same));
}

/** Two plain numbers that differ, as the judge is told: the answer and a one-value key both plain numbers, of different value. */
export function numbersDiffer(content: FinalAnswerItem, finalAnswer: string): boolean {
  const key = (content.answerKey ?? []).map(exact).filter((k) => k !== "");
  const a = plainNumber(exact(finalAnswer));
  const k = key.length === 1 ? plainNumber(key[0] as string) : null;
  return a !== null && k !== null && Number(a.value) !== Number(k.value);
}
