// What code checks in a note's maths. Notes write maths in LaTeX between dollar signs ($…$ in a sentence, $$…$$ on lines of its
// own), and the screens draw it with KaTeX. Two sets of checks use the same reading of the text (mathParts, the screens' own rules):
//
// - formulaProblems, for every note the writer gives and every note the formula pass rewrites: each formula draws in KaTeX without
//   an error, no citation anchor or note link sits inside a formula, and a formula holds no run of plain words outside \text{…}
//   (the sign of prose read as a formula).
// - keptProblems, for the formula pass only (formula-pass.ts): the rewrite changed nothing but the maths. The citation anchors and
//   the note links are the same and in the same order; code in a programming language is unchanged; the bold labels, headings and
//   list items are as many as before; no word was added outside a formula, and every word that left the prose is in a formula; and
//   the numbers and amounts of money are exactly the same, wherever they now sit.
//
// A word or a number is compared on a flat form of the text that both sides share. In a formula, a Greek letter's command becomes the
// letter (\beta is β), an operator's name stays (\ln is ln), \text{…} keeps its words, and the other commands, braces, subscripts and
// superscripts go (R_{F} is RF, 1.08^{2} is 1.082). In the old text, superscript and subscript characters become plain ones (1.08² is
// 1.082, βⱼ is βj), so the two sides meet.
import katex from "katex";
import { copyKey } from "../../shared/locate-quote.ts";
import { CLAIM_ANCHOR } from "../../shared/claims.ts";
import { figureMarks, withoutFigures } from "../../shared/figures.ts";
import { mathParts, type CodeBlock, type Formula } from "../../shared/markdown-dollars.ts";

/** Code blocks that hold plain text, so a formula pass may turn them into display maths. Any other info string names a language. */
export const PLAIN_BLOCKS = new Set(["", "text", "txt", "plaintext", "plain", "math", "latex", "tex"]);

const GREEK: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "θ",
  iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "π", rho: "ρ", varrho: "ρ", sigma: "σ", varsigma: "σ",
  tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ",
  Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω", sum: "Σ", prod: "Π",
};

/** Operators whose command name is shown as letters: \ln is drawn "ln". */
const OPERATORS = new Set(["ln", "log", "exp", "max", "min", "sin", "cos", "tan", "lim", "det", "sup", "inf", "Pr", "gcd", "arg", "deg", "dim", "mod", "bmod"]);

/** Commands whose braces hold text that is shown as it is: \text{Asset return} is drawn "Asset return". */
const TEXT_COMMANDS = /\\(?:text|textrm|textit|textbf|mathrm|mathit|mathbf|mathsf|mathtt|operatorname|boldsymbol)\b/g;

/** A formula's LaTeX as plain letters, digits and signs, so it can be compared with the plain text it came from. */
export function flatFormula(tex: string): string {
  return tex
    .replace(/\{\\char36\}|\\\$/g, "$")
    .replace(/\\%/g, "%")
    .replace(/\{,\}/g, ",")
    .replace(/\\\\|\\[,;:! ]/g, " ")
    .replace(TEXT_COMMANDS, "")
    .replace(/\\([A-Za-z]+)/g, (_m, name: string) => GREEK[name] ?? (OPERATORS.has(name) ? ` ${name} ` : " "))
    .replace(/\\(.)/g, "$1")
    .replace(/\}\s*\{/g, " ")
    .replace(/[{}_^&]/g, "");
}

const RAISED: Record<string, string> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "ⁿ": "n", "ⁱ": "i", "ᵗ": "t",
  "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9", "ₜ": "t", "ₙ": "n", "ᵢ": "i",
  "ⱼ": "j", "ₖ": "k", "ₘ": "m", "ₓ": "x", "ₐ": "a", "ₑ": "e", "ₒ": "o", "ₚ": "p", "ₛ": "s",
};

/** Plain text with its raised and lowered characters made plain, and ^ and _ taken out, as flatFormula does for a formula. */
export function flatText(text: string): string {
  return text.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿⁱᵗ₀₁₂₃₄₅₆₇₈₉ₜₙᵢⱼₖₘₓₐₑₒₚₛ]/g, (c) => RAISED[c] ?? c).replace(/[_^]/g, "");
}

const words = (text: string): string[] => text.match(/\p{L}+/gu) ?? [];
const numbers = (text: string): string[] => text.match(/\d+(?:[.,]\d+)*/g) ?? [];
const money = (text: string): string[] => (text.match(/\$\s?\d+(?:[.,]\d+)*/g) ?? []).map((m) => m.replace(/\s/g, ""));

/** What `a` has more of than `b`, each with how many more, such as "9.125 (2 more)". */
function excess(a: readonly string[], b: readonly string[]): string[] {
  const count = new Map<string, number>();
  for (const x of a) count.set(x, (count.get(x) ?? 0) + 1);
  for (const x of b) if (count.has(x)) count.set(x, (count.get(x) as number) - 1);
  return [...count].filter(([, n]) => n > 0).map(([x, n]) => (n === 1 ? x : `${x} (${n} times)`));
}

/** A formula as it appears in a problem sentence: short, on one line. */
function shown(f: Formula): string {
  const tex = f.tex.replace(/\s+/g, " ").trim();
  return `${f.display ? "$$" : "$"}${tex.length > 80 ? `${tex.slice(0, 77)}…` : tex}${f.display ? "$$" : "$"}`;
}

/** Everything wrong with a note's formulas, one plain sentence each; empty when every formula is right. */
export function formulaProblems(body: string): string[] {
  const problems: string[] = [];
  for (const f of mathParts(body).formulas) {
    if (/⟦c\d+⟧/.test(f.tex)) problems.push(`The formula ${shown(f)} holds a citation anchor. An anchor goes after its sentence's full stop, outside any formula.`);
    if (/\]\([^)]*\)/.test(f.tex)) problems.push(`The formula ${shown(f)} holds a note link. Links go in the text, outside formulas.`);
    try {
      katex.renderToString(f.tex, { displayMode: f.display, throwOnError: true });
    } catch (e) {
      problems.push(`The formula ${shown(f)} cannot be drawn: ${e instanceof Error ? e.message.replace(/^KaTeX parse error: /, "") : String(e)}. Write it in LaTeX that KaTeX reads.`);
    }
    // Plain words outside \text{…}: two or more runs of four letters or more are prose, not symbols (WACC alone is a symbol). The
    // name of an environment, as in \begin{aligned}, is not a word.
    const bare = f.tex.replace(/\\(?:begin|end)\{[^{}]*\}/g, " ").replace(/\\(?:text|textrm|textit|textbf|mathrm|operatorname)\{[^{}]*\}/g, " ").replace(/\\[A-Za-z]+/g, " ");
    const runs = bare.match(/[A-Za-z]{4,}/g) ?? [];
    if (runs.length >= 2) problems.push(`The formula ${shown(f)} holds plain words (${runs.join(", ")}). Put words in \\text{…}, or keep them in the sentence outside the formula.`);
  }
  return problems;
}

/** The parts of a note's text that the formula pass compares. */
interface Reading {
  anchors: string[];
  links: string[];
  /** Each figure's line, exactly as written, in order. */
  figures: string[];
  /** Code in a programming language, which no pass may change. */
  code: CodeBlock[];
  /** The words outside formulas, in the prose and in plain code blocks. */
  words: string[];
  /** The letters of every formula, lower case, run together. */
  mathLetters: string;
  /** Every number, in the prose, the plain code blocks and the formulas. */
  numbers: string[];
  money: string[];
  bold: number;
  headings: number;
  items: number;
}

function read(body: string): Reading {
  const parts = mathParts(body);
  // A figure's line is compared whole (figures, below), so its words are not among the note's words, numbers or links.
  const proseText = withoutFigures(parts.prose);
  // Anchors and the ids of note links are not part of the words or numbers.
  const prose = proseText.replace(CLAIM_ANCHOR, " ").replace(/\]\([^)\s]*\)/g, "] ");
  const plain = parts.code.filter((c) => PLAIN_BLOCKS.has(c.info.toLowerCase())).map((c) => c.text);
  const textSide = flatText([prose, ...plain].join("\n"));
  const mathSide = parts.formulas.map((f) => flatFormula(f.tex));
  return {
    anchors: [...body.matchAll(CLAIM_ANCHOR)].map((m) => m[1] as string),
    links: [...proseText.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1] as string),
    figures: figureMarks(body).filter((m) => !m.inCode).map((m) => body.slice(m.at, m.end)),
    code: parts.code.filter((c) => !PLAIN_BLOCKS.has(c.info.toLowerCase())),
    words: words(copyKey(textSide)),
    mathLetters: words(copyKey(mathSide.join(" "))).join("").toLowerCase(),
    numbers: [...numbers(textSide), ...mathSide.flatMap(numbers)],
    money: [...money(textSide), ...mathSide.flatMap(money)],
    bold: (parts.prose.match(/\*\*/g) ?? []).length,
    headings: (parts.prose.match(/^#{1,6}\s/gm) ?? []).length,
    items: (parts.prose.match(/^\s*(?:[-*+]|\d+[.)])\s/gm) ?? []).length,
  };
}

const list = (xs: readonly string[]): string => xs.join(", ");

/** Everything the formula pass changed that is not maths, one plain sentence each; empty when only the maths changed. */
export function keptProblems(before: string, after: string): string[] {
  const problems: string[] = [];
  const a = read(before);
  const b = read(after);
  if (a.anchors.join(" ") !== b.anchors.join(" ")) problems.push(`The citation anchors changed: the note had ${list(a.anchors.map((id) => `⟦${id}⟧`)) || "none"}, in that order, and now has ${list(b.anchors.map((id) => `⟦${id}⟧`)) || "none"}. Keep every anchor where it was.`);
  if (a.links.join(" ") !== b.links.join(" ")) problems.push(`The note links changed: the note linked to ${list(a.links) || "nothing"}, in that order, and now links to ${list(b.links) || "nothing"}. Keep every link as it was.`);
  if (a.figures.join("\n") !== b.figures.join("\n")) problems.push(`The figures' lines changed: the note had ${a.figures.length === 0 ? "none" : a.figures.join(" and ")}, in that order, and now has ${b.figures.length === 0 ? "none" : b.figures.join(" and ")}. Keep every figure's line exactly as it was.`);
  if (JSON.stringify(a.code) !== JSON.stringify(b.code)) problems.push("A code block in a programming language changed. Keep such code exactly as it was; only blocks of plain text that hold formulas may become display maths.");
  if (a.bold !== b.bold) problems.push(`The note had ${a.bold / 2} bold parts outside formulas and now has ${b.bold / 2}. Keep every bold label and bold term.`);
  if (a.headings !== b.headings) problems.push(`The note had ${a.headings} headings and now has ${b.headings}. Keep every heading.`);
  if (a.items !== b.items) problems.push(`The note had ${a.items} list items and now has ${b.items}. Keep every list item.`);
  const added = excess(b.words, a.words);
  if (added.length > 0) problems.push(`These words are new in the text: ${list(added)}. Add no words; change only how the maths is written.`);
  const gone = excess(a.words, b.words).filter((w) => !b.mathLetters.includes(w.replace(/ \(\d+ times\)$/, "").toLowerCase()));
  if (gone.length > 0) problems.push(`These words are gone from the note: ${list(gone)}. Keep every word; a word that is part of a formula goes inside it, in \\text{…} if it is a word.`);
  const lostNumbers = excess(a.numbers, b.numbers);
  const newNumbers = excess(b.numbers, a.numbers);
  if (lostNumbers.length > 0 || newNumbers.length > 0) {
    problems.push(`The numbers changed${lostNumbers.length > 0 ? `: these are gone or fewer, ${list(lostNumbers)}` : ""}${newNumbers.length > 0 ? `${lostNumbers.length > 0 ? ";" : ":"} these are new or more, ${list(newNumbers)}` : ""}. Keep every number with the same digits. In a formula write a thousands comma as {,} and a percent sign as \\%.`);
  }
  const lostMoney = excess(a.money, b.money);
  if (lostMoney.length > 0 || excess(b.money, a.money).length > 0) problems.push(`The amounts of money changed${lostMoney.length > 0 ? ` (${list(lostMoney)} lost its dollar sign or is gone)` : ""}. Keep each amount's dollar sign: as plain text in a sentence, written \\$ inside a formula.`);
  return problems;
}
