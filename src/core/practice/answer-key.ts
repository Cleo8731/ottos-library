// Answer key, PD-5 check 1: the user's typed answer compared with the item's key by code, all or nothing. The key is a value, a set of
// values or a short exact answer. A worked answer is read for its final answer: the whole text, its last line, or what follows the last "="
// or ":" on that line, whichever matches.

import type { ItemContent } from "../../shared/practice-lists.ts";

const SEPARATOR = /\s*(?:,|;|\n|\band\b)\s*/i;

/** The text compared: trimmed, lower case, spaces folded, quotes, dollar signs and a final full stop taken off. */
function plain(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^["'`$]+|["'`$]+$/g, "")
    .replace(/[.]+$/, "")
    .trim();
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/;

/** How many places a decimal key is written to; 0 for a whole number. */
function placesOf(key: string): number {
  const m = /^[+-]?\d*\.(\d+)/.exec(key);
  return m === null ? 0 : (m[1] as string).length;
}

/**
 * Two plain texts are the same answer when they are equal, or both numbers that agree. A whole-number key must be matched exactly; a
 * decimal key is matched to its own precision (a key of 0.33 takes 0.325 up to 0.335), which is the small tolerance for decimals that
 * rounding gives and no more.
 */
function same(answer: string, key: string): boolean {
  if (answer === key) return true;
  if (!NUMBER.test(answer) || !NUMBER.test(key)) return false;
  const places = placesOf(key);
  const tolerance = places === 0 ? 0 : 0.5 * 10 ** -places + 1e-9;
  return Math.abs(Number(answer) - Number(key)) <= tolerance;
}

/** The ways a worked answer may state its final answer: all of it, its last line, and the part of the last line after "=" or ":". */
function candidates(answer: string): string[] {
  const lines = answer.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  const last = lines.at(-1) ?? "";
  const after = /[=:]\s*([^=:]+)$/.exec(last)?.[1] ?? "";
  return [answer, last, after].map(plain).filter((c) => c !== "");
}

/** True when the answer matches the key: one key must be matched by a candidate, and a set of values must be matched as a set, in any order. */
export function matchesKey(answer: string, key: readonly string[]): boolean {
  const keys = key.map(plain).filter((k) => k !== "");
  if (keys.length === 0 || answer.trim() === "") return false;
  const options = candidates(answer);
  if (keys.length === 1) return options.some((c) => same(c, keys[0] as string));
  return options.some((c) => {
    const given = c.split(SEPARATOR).map((g) => g.trim()).filter((g) => g !== "");
    if (given.length !== keys.length) return false;
    const left = [...keys];
    for (const g of given) {
      const at = left.findIndex((k) => same(plain(g), k));
      if (at === -1) return false;
      left.splice(at, 1);
    }
    return true;
  });
}

/** Whether a key is a number, which code can work out: every value of the key, written as the key is compared. */
export function isNumericKey(key: readonly string[]): boolean {
  const keys = key.map(plain).filter((k) => k !== "");
  return keys.length > 0 && keys.every((k) => NUMBER.test(k));
}

/** The parts of an item's content that decide whether it asks for a final answer. */
export interface FinalAnswerItem {
  workspace: ItemContent["workspace"];
  checks: readonly string[];
  answerKey: readonly string[] | null;
}

/**
 * Whether an item asks the learner for a one-line final answer, compared alone with the key: it is answered in the app by typing or on
 * paper, its checks include the answer key, and it has a key. The work (typed text, handwriting, photos) is then "show your work".
 */
export function asksFinalAnswer(content: FinalAnswerItem): boolean {
  return (content.workspace === "text_box" || content.workspace === "paper") && content.checks.includes("answer_key") && content.answerKey !== null && content.answerKey.length > 0;
}

/**
 * Whether the learner's final answer matches the item's key, worked out by code: true or false for an item that asks for a final answer
 * and has one typed; undefined when the item asks for none, or none is typed yet.
 */
export function finalAnswerMatched(content: FinalAnswerItem, finalAnswer: string): boolean | undefined {
  if (!asksFinalAnswer(content) || finalAnswer.trim() === "") return undefined;
  return matchesKey(finalAnswer, content.answerKey as readonly string[]);
}
