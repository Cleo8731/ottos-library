// The symbols a learner can put into typed work from the symbol picker over a Practice item's text box: each with the names it is found
// by and, where LaTeX has one, the command that writes it inside a formula. The groups only order the picker; a search looks through all
// of them. Adding a symbol is adding a line here.

export interface SymbolEntry {
  /** The character itself, put into ordinary words. */
  char: string;
  /** The LaTeX command that writes it inside a formula (between $ signs); null when the character itself is used there too. */
  tex: string | null;
  /** What it is called, for the search and for its tooltip; the first name is the one shown. */
  names: string[];
}

export interface SymbolGroup {
  name: string;
  symbols: SymbolEntry[];
}

const s = (char: string, tex: string | null, ...names: string[]): SymbolEntry => ({ char, tex, names });

export const SYMBOL_GROUPS: SymbolGroup[] = [
  {
    name: "Arithmetic and comparison",
    symbols: [
      s("±", "\\pm", "plus or minus", "plus minus"),
      s("∓", "\\mp", "minus or plus"),
      s("×", "\\times", "times", "multiply", "multiplication"),
      s("÷", "\\div", "divide", "division"),
      s("·", "\\cdot", "dot", "times dot", "centre dot"),
      s("−", null, "minus", "minus sign"),
      s("≈", "\\approx", "approximately equal", "about"),
      s("≠", "\\neq", "not equal"),
      s("≡", "\\equiv", "identical", "congruent", "equivalent"),
      s("≤", "\\leq", "less than or equal"),
      s("≥", "\\geq", "greater than or equal"),
      s("≪", "\\ll", "much less than"),
      s("≫", "\\gg", "much greater than"),
      s("∝", "\\propto", "proportional to"),
      s("∞", "\\infty", "infinity"),
      s("√", "\\sqrt{}", "square root", "root"),
      s("∛", "\\sqrt[3]{}", "cube root"),
      s("%", "\\%", "percent"),
      s("‰", null, "per mille", "per thousand"),
      s("½", "\\tfrac{1}{2}", "one half", "half"),
      s("¼", "\\tfrac{1}{4}", "one quarter", "quarter"),
      s("¾", "\\tfrac{3}{4}", "three quarters"),
      s("²", "^{2}", "squared", "superscript two"),
      s("³", "^{3}", "cubed", "superscript three"),
    ],
  },
  {
    name: "Greek letters",
    symbols: [
      s("α", "\\alpha", "alpha"),
      s("β", "\\beta", "beta"),
      s("γ", "\\gamma", "gamma"),
      s("δ", "\\delta", "delta"),
      s("ε", "\\varepsilon", "epsilon"),
      s("ζ", "\\zeta", "zeta"),
      s("η", "\\eta", "eta"),
      s("θ", "\\theta", "theta"),
      s("κ", "\\kappa", "kappa"),
      s("λ", "\\lambda", "lambda"),
      s("μ", "\\mu", "mu", "micro"),
      s("ν", "\\nu", "nu"),
      s("ξ", "\\xi", "xi"),
      s("π", "\\pi", "pi"),
      s("ρ", "\\rho", "rho"),
      s("σ", "\\sigma", "sigma"),
      s("τ", "\\tau", "tau"),
      s("φ", "\\varphi", "phi"),
      s("χ", "\\chi", "chi"),
      s("ψ", "\\psi", "psi"),
      s("ω", "\\omega", "omega"),
      s("Γ", "\\Gamma", "capital gamma"),
      s("Δ", "\\Delta", "capital delta", "change"),
      s("Θ", "\\Theta", "capital theta"),
      s("Λ", "\\Lambda", "capital lambda"),
      s("Π", "\\Pi", "capital pi"),
      s("Σ", "\\Sigma", "capital sigma"),
      s("Φ", "\\Phi", "capital phi"),
      s("Ψ", "\\Psi", "capital psi"),
      s("Ω", "\\Omega", "capital omega", "ohm"),
    ],
  },
  {
    name: "Arrows",
    symbols: [
      s("→", "\\rightarrow", "right arrow", "to", "yields"),
      s("←", "\\leftarrow", "left arrow"),
      s("↔", "\\leftrightarrow", "left right arrow"),
      s("⇒", "\\Rightarrow", "implies", "double right arrow"),
      s("⇐", "\\Leftarrow", "implied by", "double left arrow"),
      s("⇔", "\\Leftrightarrow", "if and only if", "iff", "double left right arrow"),
      s("↦", "\\mapsto", "maps to"),
      s("↑", "\\uparrow", "up arrow", "increase"),
      s("↓", "\\downarrow", "down arrow", "decrease"),
      s("⇌", "\\rightleftharpoons", "equilibrium", "reversible reaction"),
    ],
  },
  {
    name: "Sets and logic",
    symbols: [
      s("∈", "\\in", "element of", "in"),
      s("∉", "\\notin", "not an element of", "not in"),
      s("⊂", "\\subset", "subset"),
      s("⊆", "\\subseteq", "subset or equal"),
      s("⊃", "\\supset", "superset"),
      s("∪", "\\cup", "union"),
      s("∩", "\\cap", "intersection"),
      s("∅", "\\emptyset", "empty set"),
      s("∀", "\\forall", "for all"),
      s("∃", "\\exists", "there exists", "exists"),
      s("∄", "\\nexists", "there does not exist"),
      s("∧", "\\land", "and", "logical and"),
      s("∨", "\\lor", "or", "logical or"),
      s("¬", "\\neg", "not", "negation"),
      s("⊕", "\\oplus", "exclusive or", "xor", "direct sum"),
      s("ℕ", "\\mathbb{N}", "natural numbers"),
      s("ℤ", "\\mathbb{Z}", "integers"),
      s("ℚ", "\\mathbb{Q}", "rational numbers"),
      s("ℝ", "\\mathbb{R}", "real numbers"),
      s("ℂ", "\\mathbb{C}", "complex numbers"),
      s("∴", "\\therefore", "therefore"),
      s("∵", "\\because", "because"),
    ],
  },
  {
    name: "Calculus and statistics",
    symbols: [
      s("∑", "\\sum", "sum", "sigma sum"),
      s("∏", "\\prod", "product"),
      s("∫", "\\int", "integral"),
      s("∬", "\\iint", "double integral"),
      s("∮", "\\oint", "contour integral"),
      s("∂", "\\partial", "partial", "partial derivative"),
      s("∇", "\\nabla", "nabla", "del", "gradient"),
      s("′", "'", "prime", "derivative"),
      s("x̄", "\\bar{x}", "x bar", "mean", "sample mean"),
      s("p̂", "\\hat{p}", "p hat", "estimate"),
      s("∠", "\\angle", "angle"),
      s("⊥", "\\perp", "perpendicular"),
      s("∥", "\\parallel", "parallel"),
      s("△", "\\triangle", "triangle"),
    ],
  },
  {
    name: "Units and science",
    symbols: [
      s("°", "^{\\circ}", "degree", "degrees"),
      s("℃", "^{\\circ}\\mathrm{C}", "degrees celsius"),
      s("µ", "\\mu", "micro"),
      s("Å", "\\text{Å}", "angstrom"),
      s("ℏ", "\\hbar", "h bar", "reduced planck constant"),
      s("†", "\\dagger", "dagger"),
    ],
  },
  {
    name: "Accents and punctuation",
    symbols: [
      s("á", null, "a acute"),
      s("é", null, "e acute"),
      s("è", null, "e grave"),
      s("ê", null, "e circumflex"),
      s("ç", null, "c cedilla"),
      s("ñ", null, "n tilde"),
      s("ü", null, "u umlaut"),
      s("ö", null, "o umlaut"),
      s("ø", null, "o slash"),
      s("æ", null, "ae"),
      s("ß", null, "sharp s", "eszett"),
      s("¿", null, "inverted question mark"),
      s("¡", null, "inverted exclamation mark"),
      s("«", null, "left guillemet"),
      s("»", null, "right guillemet"),
      s("—", null, "em dash", "dash"),
      s("–", null, "en dash"),
      s("…", "\\dots", "ellipsis", "dots"),
      s("§", "\\S", "section"),
      s("¶", "\\P", "paragraph"),
    ],
  },
  {
    name: "Phonetics",
    symbols: [
      s("ə", null, "schwa"),
      s("ʃ", null, "esh", "sh sound"),
      s("ʒ", null, "ezh"),
      s("ŋ", null, "eng", "ng sound"),
      s("θ", null, "theta", "th sound unvoiced"),
      s("ð", null, "eth", "th sound voiced"),
      s("ɪ", null, "small capital i"),
      s("ʊ", null, "upsilon"),
      s("æ", null, "ash"),
      s("ɑ", null, "script a"),
      s("ː", null, "length mark", "long"),
      s("ˈ", null, "primary stress", "stress"),
    ],
  },
  {
    name: "Music",
    symbols: [s("♯", "\\sharp", "sharp"), s("♭", "\\flat", "flat"), s("♮", "\\natural", "natural")],
  },
];

/** The symbols whose names, LaTeX or character match the search, in the groups' order; every symbol for an empty search. */
export function findSymbols(search: string): SymbolGroup[] {
  const q = search.trim().toLowerCase().replace(/^\\/, "");
  if (q === "") return SYMBOL_GROUPS;
  const fits = (sym: SymbolEntry): boolean =>
    sym.char === search.trim() || sym.names.some((n) => n.includes(q)) || (sym.tex !== null && sym.tex.toLowerCase().replace(/^\\/, "").startsWith(q));
  return SYMBOL_GROUPS.map((g) => ({ name: g.name, symbols: g.symbols.filter(fits) })).filter((g) => g.symbols.length > 0);
}

/**
 * What a picked symbol puts in at the cursor: inside a formula its LaTeX, elsewhere the character. A command that takes an argument
 * ("\sqrt{}") takes the selection as it, or leaves the cursor between its braces; a command made of letters ("\alpha") gets a space after
 * it, so the next letter typed does not run into its name.
 */
export function symbolText(sym: SymbolEntry, inFormula: boolean, chosen: string): { text: string; back: number } {
  const tex = sym.tex;
  if (!inFormula || tex === null) return { text: sym.char, back: 0 };
  if (tex.endsWith("{}")) return { text: `${tex.slice(0, -1)}${chosen}}`, back: chosen === "" ? 1 : 0 };
  return { text: `${tex}${/^\\[a-zA-Z]+$/.test(tex) ? " " : ""}`, back: 0 };
}
