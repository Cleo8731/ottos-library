// A search result's line of text comes from the note's file, where a formula is LaTeX ("O(\log n)", "\frac{K}{n+1}"). A result is one
// plain line, too small to draw a formula in, so the commands become the characters and words a reader knows: "O(log n)", "K/(n+1)".
// Only commands known here are changed. The note's own code can hold a backslash too, and what is not known stays as it was written.
import { SNIPPET_CLOSE, SNIPPET_OPEN } from "../../shared/notes.ts";
import { SYMBOL_GROUPS } from "../../shared/symbols.ts";

/** Other names LaTeX has for the characters of the symbol picker's table, and marks the picker does not need. */
const OTHER_NAMES: readonly (readonly [string, string])[] = [
  ["le", "≤"], ["ge", "≥"], ["ne", "≠"], ["to", "→"], ["epsilon", "ε"], ["phi", "φ"], ["iff", "⇔"], ["implies", "⇒"],
  ["ldots", "…"], ["cdots", "…"], ["mid", "|"], ["quad", " "], ["qquad", " "], ["sqrt", "√"],
];

const CHARACTERS: ReadonlyMap<string, string> = new Map([
  ...SYMBOL_GROUPS.flatMap((g) => g.symbols.flatMap((s): [string, string][] => (s.tex !== null && /^\\[a-zA-Z]+$/.test(s.tex) ? [[s.tex.slice(1), s.char]] : []))),
  ...OTHER_NAMES,
]);

/** Functions that read as their own name. */
const FUNCTIONS = new Set(["log", "ln", "lg", "exp", "sin", "cos", "tan", "sec", "csc", "cot", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "max", "min", "sup", "inf", "lim", "det", "dim", "gcd", "arg", "Pr"]);

/** Commands that only set the look of what is in their braces, or the size of a bracket. */
const LOOKS = new Set(["text", "textbf", "textit", "mathrm", "mathbf", "mathit", "mathsf", "mathtt", "mathcal", "mathbb", "boldsymbol", "operatorname", "bar", "hat", "vec", "overline", "left", "right", "big", "Big", "bigl", "bigr", "displaystyle"]);

const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const LOWERED = "₀₁₂₃₄₅₆₇₈₉";
const digits = (n: string, as: string): string => [...n].map((d) => as[Number(d)] ?? d).join("");

/** A search can mark a command's own name ("\\" then the marked "log"), so the marks are allowed around it and kept. */
const MARK = `[${SNIPPET_OPEN}${SNIPPET_CLOSE}]?`;
const COMMAND = new RegExp(`\\\\(${MARK})([a-zA-Z]+)(${MARK})`, "g");
const LOOK = new RegExp(`\\\\${MARK}(?:${[...LOOKS].join("|")})${MARK}\\{([^{}]*)\\}`, "g");
const FRACTION = new RegExp(`\\\\${MARK}[dt]?frac${MARK}\\{([^{}]*)\\}\\{([^{}]*)\\}`, "g");
/** A fraction the snippet's end cut through. */
const CUT_FRACTION = new RegExp(`\\\\${MARK}[dt]?frac${MARK}\\{([^{}]*)(?:\\}\\{?)?`, "g");

/** One side of a fraction written on a line: in brackets when it is a sum, so that "K/(n+1)" is not read as "K/n + 1". */
const side = (s: string): string => (/^\(.*\)$/.test(s.trim()) || !/[+\-−\s]/.test(s.trim()) ? s.trim() : `(${s.trim()})`);

const wordsOf = (name: string): string | null => CHARACTERS.get(name) ?? (FUNCTIONS.has(name) ? name : null);
const isFormula = (name: string): boolean => wordsOf(name) !== null || LOOKS.has(name) || /^[dt]?frac$/.test(name);

/** The snippet with its LaTeX as plain characters; the marks round the matched words stay. */
export function snippetWords(snippet: string): string {
  // Braces and low lines are a program's too, so they are only touched where a formula's own command stands beside them.
  if (![...snippet.matchAll(COMMAND)].some((m) => isFormula(m[2] ?? ""))) return snippet.replace(/\^(?:\{(\d+)\}|(\d+))/g, (_, a: string | undefined, b: string | undefined) => digits(a ?? b ?? "", RAISED));
  let out = snippet.replace(LOOK, "$1").replace(/([_^])\{([^{}]*)\}/g, (_, sign: string, inside: string) => `${sign}${side(inside)}`);
  // A fraction can hold another, so the inner one is written out before the outer.
  for (let i = 0; i < 2; i++) out = out.replace(FRACTION, (_, top: string, bottom: string) => `${side(top)}/${side(bottom)}`);
  return out
    .replace(CUT_FRACTION, (_, top: string) => `${side(top)}/`)
    .replace(COMMAND, (whole, open: string, name: string, close: string) => {
      const words = LOOKS.has(name) ? "" : wordsOf(name);
      return words === null ? whole : `${open}${words}${close}`;
    })
    .replace(/\^(\d+)/g, (_, n: string) => digits(n, RAISED))
    .replace(new RegExp(`(\\p{L}${MARK})_(\\d+)`, "gu"), (_, letter: string, n: string) => `${letter}${digits(n, LOWERED)}`)
    .replace(/\\[,;:! ]/g, " ")
    .replace(/\\([%&#_{}|])/g, "$1")
    .replace(/[{}]/g, "")
    .replace(/ {2,}/g, " ");
}
