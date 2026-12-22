// Turns a page's MathML (the web's own markup for formulas) into LaTeX, for a page that gives no LaTeX of its own beside it.
// MathML says what a formula is made of (a fraction, a power, a table), and its bare letters do not: read alone, "a T(n/b)" would
// become "aT(nb)", which is another formula. Letters and signs stay as the page wrote them (≤, ∈, λ), since LaTeX renderers read them.
import type { DefaultTreeAdapterMap } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

const isElement = (n: Node): n is Element => "tagName" in n;
const childrenOf = (n: Node): Node[] => ("childNodes" in n ? (n.childNodes as Node[]) : []);
const partsOf = (n: Node): Element[] => childrenOf(n).filter(isElement);
const lettersOf = (n: Node): string => ("value" in n && n.nodeName === "#text" ? n.value : childrenOf(n).map(lettersOf).join(""));

/** Signs that only tell a screen reader what is meant (function application, invisible times, comma and plus). */
const UNSEEN = /[\u2061-\u2064\u200B]/g;
/** Names that LaTeX sets upright by a command of their own. */
const FUNCTIONS = new Set(["arccos", "arcsin", "arctan", "arg", "cos", "cosh", "cot", "csc", "deg", "det", "dim", "exp", "gcd", "inf", "ker", "lim", "ln", "log", "max", "min", "sec", "sin", "sinh", "sup", "tan", "tanh"]);
/** Marks over a letter, as MathML writes them. */
const ACCENTS: Record<string, string> = { "¯": "\\overline", "‾": "\\overline", "^": "\\hat", "ˆ": "\\hat", "\u0302": "\\hat", "\u0303": "\\tilde", "\u0304": "\\bar", "\u0305": "\\overline", "~": "\\tilde", "˜": "\\tilde", "→": "\\vec", "⃗": "\\vec", "˙": "\\dot", "¨": "\\ddot", "⏞": "\\overbrace" };
/** Characters LaTeX would read as commands. */
const escaped = (s: string): string => s.replace(/[{}%#&_]/g, "\\$&").replace(/\\(?![{}%#&_])/g, "\\backslash ");

/** Several parts one after another. A command such as \log needs a space before a letter that follows it. */
function joined(parts: string[]): string {
  let out = "";
  for (const p of parts) out += /\\[a-zA-Z]+$/.test(out) && /^[a-zA-Z]/.test(p) ? ` ${p}` : p;
  return out;
}

/** What a power or an index stands on: braces around it when it is more than one sign. */
const base = (tex: string): string => ([...tex].length <= 1 || /^\\[a-zA-Z]+$/.test(tex) || /^\\(?:mathrm|text|vec|hat|overline)\{[^{}]*\}$/.test(tex) ? tex : `{${tex}}`);

/** The LaTeX of one MathML element. */
export function mathmlToTex(el: Element): string {
  const parts = partsOf(el);
  const at = (i: number): string => (parts[i] === undefined ? "" : mathmlToTex(parts[i]));
  const all = (): string => joined(parts.map(mathmlToTex));
  const letters = (): string => lettersOf(el).replace(UNSEEN, "").replace(/\s+/g, " ").trim();
  switch (el.tagName) {
    case "mi": {
      const name = letters();
      if (FUNCTIONS.has(name)) return `\\${name}`;
      return [...name].length > 1 ? `\\mathrm{${escaped(name)}}` : escaped(name);
    }
    case "mn":
      return escaped(letters());
    case "mo": {
      const sign = letters();
      if (FUNCTIONS.has(sign)) return `\\${sign}`;
      return /^[a-z]{2,}$/i.test(sign) ? `\\operatorname{${sign}}` : escaped(sign);
    }
    case "mtext":
    case "ms": {
      const words = lettersOf(el).replace(UNSEEN, "").replace(/\s+/g, " ");
      return words.trim() === "" ? " " : `\\text{${escaped(words)}}`;
    }
    case "mspace":
      return " ";
    case "mphantom":
    case "annotation":
    case "annotation-xml":
    case "none":
      return "";
    case "semantics":
      return at(0);
    case "mfrac":
      return `\\frac{${at(0)}}{${at(1)}}`;
    case "msqrt":
      return `\\sqrt{${all()}}`;
    case "mroot":
      return `\\sqrt[${at(1)}]{${at(0)}}`;
    case "msup":
      return `${base(at(0))}^{${at(1)}}`;
    case "msub":
    case "munder":
      return `${base(at(0))}_{${at(1)}}`;
    case "msubsup":
    case "munderover":
      return `${base(at(0))}_{${at(1)}}^{${at(2)}}`;
    case "mover": {
      const accent = ACCENTS[at(1)];
      return accent === undefined ? `${base(at(0))}^{${at(1)}}` : `${accent}{${at(0)}}`;
    }
    case "mfenced": {
      const side = (name: string, usual: string): string => escaped(el.attrs.find((a) => a.name === name)?.value ?? usual);
      return `${side("open", "(")}${parts.map(mathmlToTex).join(", ")}${side("close", ")")}`;
    }
    case "mtable":
      return `\\begin{matrix} ${parts.map(mathmlToTex).join(" \\\\ ")} \\end{matrix}`;
    case "mtr":
    case "mlabeledtr":
      return parts.map(mathmlToTex).join(" & ");
    default:
      // A plain group (math, mrow, mstyle, mpadded, mtd and any other): its parts, or its letters when it has none.
      return parts.length > 0 ? all() : escaped(letters());
  }
}
