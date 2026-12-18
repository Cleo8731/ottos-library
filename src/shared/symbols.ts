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
  // The International Phonetic Alphabet's letters that are not on the keyboard (the IPA chart, 2020), then its marks. A mark that
  // stands on or under a letter (the tilde of a nasal vowel, the ring of a voiceless one) is a combining character: it goes in after
  // the letter it marks, and the picker shows it on a dotted circle.
  {
    name: "IPA consonants",
    symbols: [
      s("ʈ", null, "voiceless retroflex plosive"),
      s("ɖ", null, "voiced retroflex plosive"),
      s("ɟ", null, "voiced palatal plosive", "barred dotless j"),
      s("ɡ", null, "voiced velar plosive", "script g"),
      s("ɢ", null, "voiced uvular plosive", "small capital g"),
      s("ʔ", null, "glottal stop"),
      s("ɱ", null, "labiodental nasal"),
      s("ɳ", null, "retroflex nasal"),
      s("ɲ", null, "palatal nasal"),
      s("ŋ", null, "velar nasal", "eng", "ng sound"),
      s("ɴ", null, "uvular nasal", "small capital n"),
      s("ʙ", null, "bilabial trill", "small capital b"),
      s("ʀ", null, "uvular trill", "small capital r"),
      s("ⱱ", null, "labiodental flap"),
      s("ɾ", null, "alveolar tap", "flap", "fish-hook r"),
      s("ɽ", null, "retroflex flap"),
      s("ɸ", null, "voiceless bilabial fricative", "phi"),
      s("β", null, "voiced bilabial fricative", "beta"),
      s("θ", null, "voiceless dental fricative", "theta", "th sound unvoiced"),
      s("ð", null, "voiced dental fricative", "eth", "th sound voiced"),
      s("ʃ", null, "voiceless postalveolar fricative", "esh", "sh sound"),
      s("ʒ", null, "voiced postalveolar fricative", "ezh"),
      s("ʂ", null, "voiceless retroflex fricative"),
      s("ʐ", null, "voiced retroflex fricative"),
      s("ç", null, "voiceless palatal fricative", "c cedilla"),
      s("ʝ", null, "voiced palatal fricative", "curly-tail j"),
      s("ɣ", null, "voiced velar fricative", "gamma"),
      s("χ", null, "voiceless uvular fricative", "chi"),
      s("ʁ", null, "voiced uvular fricative", "inverted small capital r"),
      s("ħ", null, "voiceless pharyngeal fricative", "barred h"),
      s("ʕ", null, "voiced pharyngeal fricative"),
      s("ɦ", null, "voiced glottal fricative", "hooktop h"),
      s("ɬ", null, "voiceless alveolar lateral fricative", "belted l"),
      s("ɮ", null, "voiced alveolar lateral fricative", "lezh"),
      s("ʋ", null, "labiodental approximant"),
      s("ɹ", null, "alveolar approximant", "turned r"),
      s("ɻ", null, "retroflex approximant"),
      s("ɰ", null, "velar approximant"),
      s("ɭ", null, "retroflex lateral approximant"),
      s("ʎ", null, "palatal lateral approximant", "turned y"),
      s("ʟ", null, "velar lateral approximant", "small capital l"),
      s("ʍ", null, "voiceless labial-velar fricative", "turned w"),
      s("ɥ", null, "labial-palatal approximant", "turned h"),
      s("ʜ", null, "voiceless epiglottal fricative"),
      s("ʢ", null, "voiced epiglottal fricative"),
      s("ʡ", null, "epiglottal plosive"),
      s("ɕ", null, "voiceless alveolo-palatal fricative"),
      s("ʑ", null, "voiced alveolo-palatal fricative"),
      s("ɺ", null, "alveolar lateral flap"),
      s("ɧ", null, "simultaneous sh and x", "sj sound"),
      s("ʘ", null, "bilabial click"),
      s("ǀ", null, "dental click"),
      s("ǃ", null, "postalveolar click"),
      s("ǂ", null, "palatoalveolar click"),
      s("ǁ", null, "alveolar lateral click"),
      s("ɓ", null, "voiced bilabial implosive"),
      s("ɗ", null, "voiced alveolar implosive"),
      s("ʄ", null, "voiced palatal implosive"),
      s("ɠ", null, "voiced velar implosive"),
      s("ʛ", null, "voiced uvular implosive"),
    ],
  },
  {
    name: "IPA vowels",
    symbols: [
      s("ɨ", null, "close central unrounded vowel", "barred i"),
      s("ʉ", null, "close central rounded vowel", "barred u"),
      s("ɯ", null, "close back unrounded vowel", "turned m"),
      s("ɪ", null, "near-close front unrounded vowel", "small capital i"),
      s("ʏ", null, "near-close front rounded vowel", "small capital y"),
      s("ʊ", null, "near-close back rounded vowel", "upsilon", "horseshoe"),
      s("ø", null, "close-mid front rounded vowel", "o slash"),
      s("ɘ", null, "close-mid central unrounded vowel", "reversed e"),
      s("ɵ", null, "close-mid central rounded vowel", "barred o"),
      s("ɤ", null, "close-mid back unrounded vowel", "rams horns"),
      s("ə", null, "mid central vowel", "schwa"),
      s("ɛ", null, "open-mid front unrounded vowel", "epsilon", "open e"),
      s("œ", null, "open-mid front rounded vowel", "oe"),
      s("ɜ", null, "open-mid central unrounded vowel", "reversed epsilon"),
      s("ɞ", null, "open-mid central rounded vowel", "closed reversed epsilon"),
      s("ʌ", null, "open-mid back unrounded vowel", "turned v", "wedge"),
      s("ɔ", null, "open-mid back rounded vowel", "open o"),
      s("æ", null, "near-open front unrounded vowel", "ash"),
      s("ɐ", null, "near-open central vowel", "turned a"),
      s("ɶ", null, "open front rounded vowel", "small capital oe"),
      s("ɑ", null, "open back unrounded vowel", "script a"),
      s("ɒ", null, "open back rounded vowel", "turned script a"),
      s("ɚ", null, "r-coloured schwa", "rhotic schwa"),
      s("ɝ", null, "r-coloured open-mid central vowel", "rhotic reversed epsilon"),
    ],
  },
  {
    name: "IPA marks",
    symbols: [
      s("ˈ", null, "primary stress", "stress"),
      s("ˌ", null, "secondary stress"),
      s("ː", null, "long", "length mark"),
      s("ˑ", null, "half-long"),
      s("\u0306", null, "extra-short", "breve"),
      s("‖", null, "major intonation group"),
      s("‿", null, "linking", "no break"),
      s("\u0325", null, "voiceless", "ring below"),
      s("\u030A", null, "voiceless (ring above)", "ring above"),
      s("\u032C", null, "voiced", "caron below"),
      s("ʰ", null, "aspirated", "superscript h"),
      s("\u0339", null, "more rounded"),
      s("\u031C", null, "less rounded"),
      s("\u031F", null, "advanced", "plus below"),
      s("\u0320", null, "retracted", "minus below"),
      s("\u0308", null, "centralized", "diaeresis"),
      s("\u033D", null, "mid-centralized"),
      s("\u0329", null, "syllabic"),
      s("\u032F", null, "non-syllabic", "inverted breve below"),
      s("˞", null, "rhoticity", "r-coloured"),
      s("\u0324", null, "breathy voiced"),
      s("\u0330", null, "creaky voiced", "tilde below"),
      s("\u033C", null, "linguolabial"),
      s("ʷ", null, "labialized", "superscript w"),
      s("ʲ", null, "palatalized", "superscript j"),
      s("ˠ", null, "velarized", "superscript gamma"),
      s("ˤ", null, "pharyngealized"),
      s("\u0334", null, "velarized or pharyngealized", "tilde through"),
      s("\u031D", null, "raised"),
      s("\u031E", null, "lowered"),
      s("\u0318", null, "advanced tongue root"),
      s("\u0319", null, "retracted tongue root"),
      s("\u032A", null, "dental", "bridge below"),
      s("\u033A", null, "apical"),
      s("\u033B", null, "laminal"),
      s("\u0303", null, "nasalized", "tilde"),
      s("ⁿ", null, "nasal release"),
      s("ˡ", null, "lateral release"),
      s("\u031A", null, "no audible release"),
      s("\u0361", null, "tie bar", "affricate", "double articulation"),
      s("˥", null, "extra high tone letter"),
      s("˦", null, "high tone letter"),
      s("˧", null, "mid tone letter"),
      s("˨", null, "low tone letter"),
      s("˩", null, "extra low tone letter"),
      s("\u030B", null, "extra high tone", "double acute"),
      s("\u0301", null, "high tone", "acute"),
      s("\u0304", null, "mid tone", "macron"),
      s("\u0300", null, "low tone", "grave"),
      s("\u030F", null, "extra low tone", "double grave"),
      s("\u030C", null, "rising tone", "caron"),
      s("\u0302", null, "falling tone", "circumflex"),
      s("ꜜ", null, "downstep"),
      s("ꜛ", null, "upstep"),
      s("↗", null, "global rise"),
      s("↘", null, "global fall"),
    ],
  },
  {
    name: "Music",
    symbols: [s("♯", "\\sharp", "sharp"), s("♭", "\\flat", "flat"), s("♮", "\\natural", "natural")],
  },
];

/** The groups' names, which an item writer may name for a problem whose learner needs them (practice-lists.ts, ItemContent.symbols). */
export const SYMBOL_GROUP_NAMES = SYMBOL_GROUPS.map((g) => g.name);

/** Whether a symbol is a mark that combines with the letter before it (an accent, the tilde of a nasal vowel). */
export const combines = (sym: SymbolEntry): boolean => /^\p{M}+$/u.test(sym.char);

/** A symbol as the picker shows it: a combining mark on a dotted circle, which stands for the letter it marks. */
export const shownSymbol = (sym: SymbolEntry): string => (combines(sym) ? `\u25CC${sym.char}` : sym.char);

/**
 * The symbols whose names, LaTeX or character match the search, in the groups' order, with the groups named in `first` (the ones the
 * problem's learner needs) ahead of the rest; every symbol for an empty search. None is ever left out.
 */
export function findSymbols(search: string, first: readonly string[] = []): SymbolGroup[] {
  const ordered = [...SYMBOL_GROUPS].sort((a, b) => rank(a.name, first) - rank(b.name, first));
  const q = search.trim().toLowerCase().replace(/^\\/, "");
  if (q === "") return ordered;
  const fits = (sym: SymbolEntry): boolean =>
    sym.char === search.trim() || sym.names.some((n) => n.includes(q)) || (sym.tex !== null && sym.tex.toLowerCase().replace(/^\\/, "").startsWith(q));
  return ordered.map((g) => ({ name: g.name, symbols: g.symbols.filter(fits) })).filter((g) => g.symbols.length > 0);
}

/** A group's place: the groups named first in their own order, then the rest in the table's order (a stable sort keeps it). */
const rank = (name: string, first: readonly string[]): number => {
  const at = first.indexOf(name);
  return at === -1 ? first.length : at;
};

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
