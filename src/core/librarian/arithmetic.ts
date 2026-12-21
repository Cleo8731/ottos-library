// A "computed" claim (M30.4, M33) must be a result that code worked out, not one the model asserts. The model writes the
// working as arithmetic, "2^10 = 1024", and this file evaluates each side and compares them.
//
// It reads the forms a maths text uses, so that a right working is never refused for its form:
//   - exact results: fractions and roots ("1/3", "sqrt(3)/2"), pi and e;
//   - rounded results, judged by the digits they show: "1/3 = 0.3333" and "1/3 ≈ 0.333" hold, because 0.3333 is 1/3 to
//     the places it shows, and "2/3 = 0.6666" does not. A whole number after "=" must be exact; after "≈" its trailing
//     zeros do not count ("2^20 ≈ 1,000,000");
//   - vectors written (1, 2, 3) or [1, 2, 3]: added, scaled, and multiplied as a dot product;
//   - |x| and ‖v‖, % as a remainder ("12 % 5") or a percent sign ("75%"), ! as a factorial, ° as degrees;
//   - several workings in one claim, apart with ";" (or ", ", "and", "so"), and chains such as "a = b ≈ c": every
//     comparison is checked, not only the first;
//   - a name before the working and words after a result: "|u| = sqrt(1^2 + 2^2) ≈ 2.236 units".
// A form it cannot read is refused with a sentence that says what it does read, so the writer's rewrite can fix it.

/** A worked value: a number, or a vector of numbers. */
type Value = number | number[];

type Token = { t: "num"; v: number; text: string } | { t: "op"; v: string } | { t: "id"; v: string };

/** A form this file does not read, with the reason in plain words. */
class Unreadable extends Error {}

// ---- Reading the text -------------------------------------------------------------------------------------------------

/** One spelling for each sign: LaTeX and typographic signs a writer may use become the plain ones this file reads. */
function normalise(src: string): string {
  let s = src.toLowerCase();
  for (let before = ""; before !== s; ) {
    before = s;
    s = s.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "(($1)/($2))").replace(/\\sqrt\{([^{}]*)\}/g, "sqrt($1)");
  }
  s = s
    .replace(/\\(?:cdot|times)/g, "*")
    .replace(/\\div/g, "/")
    .replace(/\\pi\b/g, "pi")
    .replace(/\\approx/g, "≈")
    .replace(/\\%/g, "%")
    .replace(/\\(?:left|right)\b/g, "")
    .replace(/\\[,;! ]/g, " ")
    .replace(/[{}]/g, (b) => (b === "{" ? "(" : ")"));
  s = s
    .replace(/[−–]/g, "-")
    .replace(/[×·⋅∙]/g, "*")
    .replace(/÷/g, "/")
    .replace(/π/g, "pi")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/\|\|/g, "‖")
    .replace(/\\?[$€£¥]/g, "")
    .replace(/\bmath\./g, "");
  // A thousands comma: 1,000,000.
  return s.replace(/(\d),(?=\d{3}\b)/g, "$1");
}

const TOKEN = /\s*(?:((?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)|(\*\*|\/\/|<<|>>|[-+*/^()[\],|‖%°√!&~])|([a-z][a-z0-9_]*))/y;

/** The tokens of a text, as far as they go; `cut` is true when a character no token starts with ended them early. */
function tokenize(src: string): { tokens: Token[]; cut: boolean } {
  const tokens: Token[] = [];
  let at = 0;
  while (at < src.length) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(src);
    if (m === null) return { tokens, cut: !/^\s*$/.test(src.slice(at)) };
    if (m[1] !== undefined) tokens.push({ t: "num", v: Number(m[1]), text: m[1] });
    else if (m[2] !== undefined) tokens.push({ t: "op", v: m[2] === "**" ? "^" : m[2] });
    else tokens.push({ t: "id", v: m[3] as string });
    at = TOKEN.lastIndex;
  }
  return { tokens, cut: false };
}

// ---- Evaluating -------------------------------------------------------------------------------------------------------

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

const whole = (x: number, what: string): number => {
  if (!Number.isInteger(x)) throw new Unreadable(`${what} needs whole numbers`);
  return x;
};
const factorial = (n: number): number => {
  whole(n, "!");
  if (n < 0 || n > 170) throw new Unreadable("! needs a whole number from 0 to 170");
  let f = 1;
  for (let k = 2; k <= n; k += 1) f *= k;
  return f;
};
const gcd = (a: number, b: number): number => {
  let [x, y] = [Math.abs(whole(a, "gcd")), Math.abs(whole(b, "gcd"))];
  while (y !== 0) [x, y] = [y, x % y];
  return x;
};
/** A bitwise operation on two whole numbers, worked in big integers so no bit is lost past 32. */
const bits = (a: number, b: number, op: (x: bigint, y: bigint) => bigint): number => Number(op(BigInt(whole(a, "a bitwise operation")), BigInt(whole(b, "a bitwise operation"))));
const comb = (n: number, k: number): number => {
  whole(n, "comb");
  whole(k, "comb");
  if (k < 0 || k > n) return 0;
  let c = 1;
  for (let j = 1; j <= Math.min(k, n - k); j += 1) c = (c * (n - j + 1)) / j;
  return Math.round(c);
};

/** The functions of one or more numbers; abs, norm and dot also take vectors and are read on their own (`callFunction`). */
const FUNCTIONS: Record<string, { args: number | "some"; fn: (...xs: number[]) => number }> = {
  sqrt: { args: 1, fn: Math.sqrt },
  cbrt: { args: 1, fn: Math.cbrt },
  exp: { args: 1, fn: Math.exp },
  ln: { args: 1, fn: Math.log },
  log2: { args: 1, fn: Math.log2 },
  log10: { args: 1, fn: Math.log10 },
  sin: { args: 1, fn: Math.sin },
  cos: { args: 1, fn: Math.cos },
  tan: { args: 1, fn: Math.tan },
  asin: { args: 1, fn: Math.asin },
  acos: { args: 1, fn: Math.acos },
  atan: { args: 1, fn: Math.atan },
  arcsin: { args: 1, fn: Math.asin },
  arccos: { args: 1, fn: Math.acos },
  arctan: { args: 1, fn: Math.atan },
  floor: { args: 1, fn: Math.floor },
  ceil: { args: 1, fn: Math.ceil },
  round: { args: 1, fn: Math.round },
  min: { args: "some", fn: Math.min },
  max: { args: "some", fn: Math.max },
  gcd: { args: "some", fn: (...xs) => xs.reduce(gcd) },
  lcm: { args: "some", fn: (...xs) => xs.reduce((a, b) => (a === 0 || b === 0 ? 0 : Math.abs(a * b) / gcd(a, b))) },
  comb: { args: 2, fn: comb },
  choose: { args: 2, fn: comb },
  binom: { args: 2, fn: comb },
  perm: { args: 2, fn: (n, k) => comb(n, k) * factorial(whole(k, "perm")) },
  factorial: { args: 1, fn: factorial },
  xor: { args: 2, fn: (a, b) => bits(a, b, (x, y) => x ^ y) },
};
const VECTOR_FUNCTIONS = ["abs", "norm", "dot"];

/** Every function name a working may use, for the writer's instructions and for the refusal of an unreadable working. */
export const WORKING_FUNCTIONS: readonly string[] = [...Object.keys(FUNCTIONS), ...VECTOR_FUNCTIONS];

/** What the refusal of an unreadable working lists. */
const READS = `numbers, + - * / ^, // (whole division), % (a remainder, or a percent sign after a number), ! (a factorial), & | << >> ~ (bitwise), brackets, vectors such as (1, 2, 3), |x|, pi, e, ° (degrees) and the functions ${WORKING_FUNCTIONS.join(", ")} (angles in radians)`;

const isVector = (v: Value): v is number[] => typeof v !== "number";
const asNumber = (v: Value, what: string): number => {
  if (isVector(v)) throw new Unreadable(`${what} needs a number, not a vector`);
  return v;
};
const sameLength = (a: number[], b: number[]): void => {
  if (a.length !== b.length) throw new Unreadable(`it combines vectors of ${a.length} and ${b.length} entries`);
};
function plus(a: Value, b: Value, sign: 1 | -1): Value {
  if (!isVector(a) && !isVector(b)) return a + sign * b;
  if (isVector(a) && isVector(b)) {
    sameLength(a, b);
    return a.map((x, k) => x + sign * (b[k] as number));
  }
  throw new Unreadable("it adds a number to a vector");
}
function times(a: Value, b: Value): Value {
  if (!isVector(a) && !isVector(b)) return a * b;
  if (isVector(a) && isVector(b)) {
    // Two vectors multiplied: their dot product, as u·v is read in linear algebra.
    sameLength(a, b);
    return a.reduce((sum, x, k) => sum + x * (b[k] as number), 0);
  }
  return isVector(a) ? a.map((x) => x * (b as number)) : (b as number[]).map((x) => x * a);
}
function divide(a: Value, b: Value): Value {
  const d = asNumber(b, "dividing");
  return isVector(a) ? a.map((x) => x / d) : a / d;
}
const remainder = (a: Value, b: Value): number => {
  const [x, m] = [asNumber(a, "%"), asNumber(b, "%")];
  // The remainder takes the divisor's sign, as in maths and Python: -1 % 26 = 25.
  return ((x % m) + m) % m;
};
const length = (v: number[]): number => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

/** Reads all of `tokens` as one expression. Throws Unreadable when it is not one this file reads. */
function readTokens(tokens: readonly Token[]): Value {
  let i = 0;
  const peek = (k = 0): Token | undefined => tokens[i + k];
  const isOp = (v: string, k = 0): boolean => {
    const t = peek(k);
    return t !== undefined && t.t === "op" && t.v === v;
  };
  // A "%" followed by one of these is a remainder ("12 % 5"); otherwise it is a percent sign ("75%", "50% * 2").
  const operandAfterPercent = (t: Token | undefined): boolean => t !== undefined && (t.t === "num" || t.t === "id" || (t.t === "op" && ["(", "[", "|", "‖", "√"].includes(t.v)));
  // What may follow a value with no sign between, as a multiplication: "2pi", "2(3 + 1)", "2sqrt(3)", "(1, 2)(3, 4)".
  const impliedTimes = (t: Token | undefined): boolean => t !== undefined && (t.t === "id" || (t.t === "op" && ["(", "[", "√"].includes(t.v)));
  const expect = (v: string): void => {
    if (!isOp(v)) throw new Unreadable(`a "${v}" is missing`);
    i += 1;
  };

  // The bitwise operations bind less tightly than arithmetic, as in Python: | below &, & below << and >>, and those below + and -.
  // Inside |x| only `sum` is read, so the closing bar is never taken for "or".
  const expression = (): Value => {
    let v = bitAnd();
    while (isOp("|")) {
      i += 1;
      v = bits(asNumber(v, "|"), asNumber(bitAnd(), "|"), (x, y) => x | y);
    }
    return v;
  };
  const bitAnd = (): Value => {
    let v = shift();
    while (isOp("&")) {
      i += 1;
      v = bits(asNumber(v, "&"), asNumber(shift(), "&"), (x, y) => x & y);
    }
    return v;
  };
  const shift = (): Value => {
    let v = sum();
    while (isOp("<<") || isOp(">>")) {
      const left = isOp("<<");
      i += 1;
      v = bits(asNumber(v, "a shift"), asNumber(sum(), "a shift"), (x, y) => (left ? x << y : x >> y));
    }
    return v;
  };
  const sum = (): Value => {
    let v = product();
    while (isOp("+") || isOp("-")) {
      const sign = isOp("+") ? 1 : -1;
      i += 1;
      v = plus(v, product(), sign);
    }
    return v;
  };
  const product = (): Value => {
    let v = unary();
    for (;;) {
      if (isOp("*") || isOp("/")) {
        const mul = isOp("*");
        i += 1;
        const r = unary();
        v = mul ? times(v, r) : divide(v, r);
      } else if (isOp("//")) {
        // Whole division, as in Python: it rounds down, so 7 // 2 is 3 and -7 // 2 is -4.
        i += 1;
        v = Math.floor(asNumber(v, "//") / asNumber(unary(), "//"));
      } else if (isOp("%") && operandAfterPercent(peek(1))) {
        i += 1;
        v = remainder(v, unary());
      } else if (impliedTimes(peek())) {
        v = times(v, unary());
      } else return v;
    }
  };
  // A minus sign binds less tightly than a power: -3^2 is -9.
  const unary = (): Value => {
    if (isOp("-")) {
      i += 1;
      return times(-1, unary());
    }
    if (isOp("+")) {
      i += 1;
      return unary();
    }
    if (isOp("~")) {
      // Bitwise not: ~5 is -6.
      i += 1;
      return -whole(asNumber(unary(), "~"), "~") - 1;
    }
    return power();
  };
  // power := postfix ("^" exponent)?, right to left: 2^3^2 is 2^9, and 2^-3 has a signed exponent.
  const power = (): Value => {
    const base = postfix();
    if (!isOp("^")) return base;
    i += 1;
    return asNumber(base, "a power") ** asNumber(unary(), "a power");
  };
  const postfix = (): Value => {
    let v = atom();
    for (;;) {
      if (isOp("!")) {
        i += 1;
        v = factorial(asNumber(v, "!"));
      } else if (isOp("°")) {
        i += 1;
        v = times(v, Math.PI / 180);
      } else if (isOp("%") && !operandAfterPercent(peek(1))) {
        i += 1;
        v = divide(v, 100);
      } else return v;
    }
  };
  // The entries of a bracket: one entry is a grouping, several a vector.
  const bracket = (close: string): Value => {
    const entries = [expression()];
    while (isOp(",")) {
      i += 1;
      entries.push(expression());
    }
    expect(close);
    if (entries.length === 1) return entries[0] as Value;
    return entries.map((e) => asNumber(e, "a vector's entry"));
  };
  const callFunction = (name: string): Value => {
    expect("(");
    const args = [expression()];
    while (isOp(",")) {
      i += 1;
      args.push(expression());
    }
    expect(")");
    if (VECTOR_FUNCTIONS.includes(name)) {
      if (name === "dot") {
        if (args.length !== 2 || !isVector(args[0] as Value) || !isVector(args[1] as Value)) throw new Unreadable("dot needs two vectors");
        return times(args[0] as Value, args[1] as Value);
      }
      if (args.length !== 1) throw new Unreadable(`${name} needs one value`);
      const x = args[0] as Value;
      return isVector(x) ? length(x) : Math.abs(x);
    }
    const f = FUNCTIONS[name] as (typeof FUNCTIONS)[string];
    const xs = args.map((a) => asNumber(a, name));
    if (f.args !== "some" && xs.length !== f.args) throw new Unreadable(`${name} needs ${f.args} ${f.args === 1 ? "value" : "values"}`);
    return f.fn(...xs);
  };
  const atom = (): Value => {
    const t = peek();
    if (t === undefined) throw new Unreadable("it ends too soon");
    i += 1;
    if (t.t === "num") return t.v;
    if (t.t === "id") {
      if (t.v in CONSTANTS) return CONSTANTS[t.v] as number;
      if ((t.v in FUNCTIONS || VECTOR_FUNCTIONS.includes(t.v)) && isOp("(")) return callFunction(t.v);
      throw new Unreadable(t.v === "log" ? 'it does not know "log", whose base differs between fields: write ln, log2 or log10' : `it does not know "${t.v}"`);
    }
    if (t.v === "(") return bracket(")");
    if (t.v === "[") return bracket("]");
    if (t.v === "|" || t.v === "‖") {
      const x = sum();
      expect(t.v);
      return isVector(x) ? length(x) : Math.abs(x);
    }
    if (t.v === "√") return Math.sqrt(asNumber(atom(), "√"));
    throw new Unreadable(`it does not expect "${t.v}" there`);
  };

  const v = expression();
  if (i < tokens.length) throw new Unreadable(`it does not expect "${describe(tokens[i] as Token)}" there`);
  if (!(isVector(v) ? v.every(Number.isFinite) : Number.isFinite(v))) throw new Unreadable("it has no real value");
  return v;
}

const describe = (t: Token): string => (t.t === "num" ? t.text : t.v);

/** Evaluates arithmetic to a number; null when the text is not arithmetic this file reads, or comes to a vector. */
export function evaluate(src: string): number | null {
  const { tokens, cut } = tokenize(normalise(src));
  if (cut || tokens.length === 0) return null;
  try {
    const v = readTokens(tokens);
    return isVector(v) ? null : v;
  } catch {
    return null;
  }
}

// ---- One side of a working ----------------------------------------------------------------------------------------------

/** A result written as a number (or a vector of numbers), whose shown digits say how close it must be. */
interface Shown {
  /** The power of ten of its last digit: -4 for 0.3333, 0 for 19, 6 for 1,000,000 (where trailing zeros do not count). */
  lastDigit: number;
  /** True for a whole number with no decimals, which must be exact after "=". */
  whole: boolean;
  /** A percent sign or a degree sign after it: the number may be read with it or without it. */
  unit: "" | "%" | "°";
}

interface Side {
  value: Value;
  /** For a result written as a number, entry by entry for a vector; null for a worked expression. */
  shown: Shown[] | null;
}

/** The shown digits of a number literal, from its text: "0.3333", "1060", "9.54e-7". */
function shownOf(text: string, unit: Shown["unit"]): Shown {
  const [mantissa = "", exponent = "0"] = text.split("e");
  const decimals = (mantissa.split(".")[1] ?? "").length;
  const trailing = decimals === 0 ? (/^(\d*?[1-9])(0+)$/.exec(mantissa)?.[2] ?? "").length : 0;
  const exp = Number(exponent);
  return { lastDigit: (decimals > 0 ? -decimals : trailing) + exp, whole: decimals - exp <= 0, unit };
}

/** A written number as it stands, before its unit is applied: "75%" is 75 here, so it can be read both ways. */
interface Written {
  raw: number;
  shown: Shown;
}

/** The tokens of a written result: a number with an optional minus sign and unit, or a vector of those; null for anything else. */
function writtenOf(tokens: readonly Token[]): Written[] | null {
  const literal = (from: number, to: number): Written | null => {
    let k = from;
    const negative = tokens[k]?.t === "op" && (tokens[k] as { v: string }).v === "-";
    if (negative) k += 1;
    const n = tokens[k];
    if (n === undefined || n.t !== "num") return null;
    const after = tokens[k + 1];
    const unit = after !== undefined && after.t === "op" && (after.v === "%" || after.v === "°") ? (after.v as Shown["unit"]) : "";
    if (k + 1 + (unit === "" ? 0 : 1) !== to) return null;
    return { raw: negative ? -n.v : n.v, shown: shownOf(n.text, unit) };
  };
  const one = literal(0, tokens.length);
  if (one !== null) return [one];
  const first = tokens[0];
  const last = tokens[tokens.length - 1];
  if (first?.t !== "op" || last?.t !== "op" || !((first.v === "(" && last.v === ")") || (first.v === "[" && last.v === "]"))) return null;
  // A vector of written numbers: its inside split at the commas (no entry of one holds a bracket).
  const entries: Written[] = [];
  let start = 1;
  for (let k = 1; k <= tokens.length - 1; k += 1) {
    const t = tokens[k] as Token;
    if (k === tokens.length - 1 || (t.t === "op" && t.v === ",")) {
      const w = literal(start, k);
      if (w === null) return null;
      entries.push(w);
      start = k + 1;
    }
  }
  return entries.length > 1 ? entries : null;
}

/**
 * Reads one side of a working. The first side must be all arithmetic; a later side, a result, may have words after it
 * ("19.93 steps", "0 (the vectors are orthogonal)"), which are left out. Throws Unreadable when no reading works.
 */
function readSide(text: string, withTail: boolean): Side {
  const { tokens, cut } = tokenize(text);
  if (tokens.length === 0) throw new Unreadable("it has no arithmetic");
  let firstProblem: Unreadable | null = null;
  for (let end = tokens.length; end >= 1; end -= 1) {
    const rest = tokens[end];
    if (end < tokens.length || cut) {
      if (!withTail) break;
      // Words after a result begin with a word or a bracket, never with a sign or a number.
      if (rest !== undefined && !(rest.t === "id" || (rest.t === "op" && (rest.v === "(" || rest.v === "[")))) continue;
    }
    const part = tokens.slice(0, end);
    try {
      const value = readTokens(part);
      const written = writtenOf(part);
      if (written === null) return { value, shown: null };
      return { value: written.length === 1 ? (written[0] as Written).raw : written.map((w) => w.raw), shown: written.map((w) => w.shown) };
    } catch (e) {
      if (!(e instanceof Unreadable)) throw e;
      firstProblem ??= e;
    }
  }
  throw firstProblem ?? new Unreadable("it has words code cannot read");
}

/** True for a name before a working ("x", "|u|", "u · w", "the angle"): no number in it outside a name. */
function isName(text: string): boolean {
  return !/\d/.test(text.replace(/[a-z_][a-z0-9_]*/g, ""));
}

// ---- Comparing ----------------------------------------------------------------------------------------------------------

const fmt = (x: number): string => String(Number(x.toPrecision(10)));

/** How far a value may be from the truth: a written number by its shown digits, a worked expression by floating point alone (or 0.1% after "≈"). */
function allowance(shown: Shown | null, value: number, approx: boolean): number {
  if (shown === null) return approx ? 1e-3 * Math.abs(value) : 0;
  if (shown.whole && !approx) return 0;
  return 0.5 * 10 ** shown.lastDigit;
}

/** The ways a written number may be read: with its unit or without it ("75%" is 75 or 0.75; "30°" is 30 or π/6). */
function readings(value: number, shown: Shown | null): { value: number; scale: number }[] {
  if (shown?.unit === "%") return [{ value, scale: 1 }, { value: value / 100, scale: 0.01 }];
  if (shown?.unit === "°") return [{ value, scale: 1 }, { value: (value * Math.PI) / 180, scale: Math.PI / 180 }];
  return [{ value, scale: 1 }];
}

/** True when two numbers agree within what each side's form allows. */
function agree(a: number, sa: Shown | null, b: number, sb: Shown | null, approx: boolean): boolean {
  for (const x of readings(a, sa))
    for (const y of readings(b, sb)) {
      const slack = 1e-9 * Math.max(1, Math.abs(x.value), Math.abs(y.value));
      if (Math.abs(x.value - y.value) <= allowance(sa, x.value, approx) * x.scale + allowance(sb, y.value, approx) * y.scale + slack) return true;
    }
  return false;
}

/** Why a written result does not match a worked value, with the rounded value when the result is a decimal. */
function mismatch(worked: number, written: number, shown: Shown | null, approx: boolean): string {
  if (shown === null) return `comes to ${fmt(worked)} and the other side to ${fmt(written)}`;
  if (shown.unit === "" && written !== 0 && Math.abs((worked * 180) / Math.PI - written) <= 0.005 * Math.abs(written)) {
    return `comes to ${fmt(worked)} in radians; for an angle in degrees, write ° after it ("${fmt(written)}°")`;
  }
  const places = -shown.lastDigit;
  if (!shown.whole && places > 0 && places <= 12) return `comes to ${fmt(worked)}, which is ${worked.toFixed(places)} to ${places} decimal ${places === 1 ? "place" : "places"}`;
  if (!approx && Math.abs(worked - written) < 1) return `comes to ${fmt(worked)}, not ${fmt(written)}; for a rounded result, write ≈ and the digits you round to`;
  return `comes to ${fmt(worked)}, not ${fmt(written)}`;
}

/** Null when `b` agrees with `a`, else what is wrong. `a` is the working's first side. */
function compareSides(a: Side, b: Side, approx: boolean): string | null {
  // The message speaks of the worked side and the written one; a working may be written either way round ("12 = 3 * 4").
  const [worked, written] = a.shown !== null && b.shown === null ? [b, a] : [a, b];
  const role = worked === a ? "the left side" : "the right side";
  if (isVector(worked.value) !== isVector(written.value)) return `${role} is ${isVector(worked.value) ? "a vector" : "a number"} and the result is ${isVector(written.value) ? "a vector" : "a number"}`;
  const ws = isVector(worked.value) ? worked.value : [worked.value];
  const rs = isVector(written.value) ? written.value : [written.value];
  if (ws.length !== rs.length) return `${role} has ${ws.length} entries and the result ${rs.length}`;
  for (let k = 0; k < ws.length; k += 1) {
    const [w, r] = [ws[k] as number, rs[k] as number];
    const [sw, sr] = [worked.shown?.[k] ?? null, written.shown?.[k] ?? null];
    if (!agree(w, sw, r, sr, approx)) return `${ws.length > 1 ? `entry ${k + 1} of ${role}` : role} ${mismatch(w, r, sr, approx)}`;
  }
  return null;
}

// ---- A whole working --------------------------------------------------------------------------------------------------

/** Splits `text` at the places where `at` matches, outside brackets. `at` is given the text from there and before there, and returns the length of the separator there, or 0. */
function splitOutside(text: string, at: (rest: string, before: string) => number): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let k = 0; k < text.length; ) {
    const c = text[k] as string;
    if (c === "(" || c === "[") depth += 1;
    else if ((c === ")" || c === "]") && depth > 0) depth -= 1;
    const n = depth === 0 ? at(text.slice(k), text.slice(0, k)) : 0;
    if (n > 0) {
      parts.push(text.slice(start, k));
      k += n;
      start = k;
    } else k += 1;
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p !== "");
}

/** The workings of one claim, apart with ";", ", " or a joining word: "2 + 2 = 4; 4 * 3 = 12", "16/20 = 0.8, so 0.8 * 4 = 3.2". */
const pieces = (text: string): string[] => splitOutside(text, (rest) => /^(?:;|,\s+(?:(?:and|so|then|thus|hence|giving)\s+)?|\s+(?:and|so|then|thus|hence|giving)\s+)/.exec(rest)?.[0].length ?? 0);

const RELATION = /^(?:==|=|≈|~|≃|≅)/;

/**
 * Checks a computed claim's working, such as "2^10 = 1024", "log2(1000000) ≈ 19.93" or "1/3 = 0.3333; (1, 2) * (3, 4) = 11".
 * Returns null when every comparison in it holds, else a sentence saying what is wrong and how to write it.
 */
export function checkWorking(detail: string): string | null {
  const text = normalise(detail.trim());
  let compared = 0;
  let related = false;
  for (const whole of pieces(text)) {
    // A label before a colon is left out: "dot product: 1*3 + 2*4 = 11".
    const piece = whole.replace(/^[^:\d]*:\s*/, "");
    // The sides of a chain, each with the sign before it.
    const signs: string[] = [];
    const sides = splitOutside(piece, (rest, before) => {
      const m = RELATION.exec(rest);
      if (m === null) return 0;
      // "~" means "about" only after a value; after a sign or at the start it is bitwise not ("3 & ~6", "~5 = -6").
      if (m[0] === "~" && !/[0-9a-z)\]|‖%°!]\s*$/.test(before)) return 0;
      signs.push(m[0]);
      return m[0].length;
    });
    if (signs.length === 0 || sides.length < 2) continue;
    related = true;
    let first: Side | null = null;
    let approx = false;
    let sideIndex = 0;
    for (const sideText of sides) {
      const sign = sideIndex === 0 ? "" : (signs[sideIndex - 1] ?? "");
      sideIndex += 1;
      if (first !== null && sign !== "=" && sign !== "==") approx = true;
      let side: Side;
      try {
        side = readSide(sideText, first !== null);
      } catch (e) {
        if (!(e instanceof Unreadable)) throw e;
        // A name before the working is left out; anything else that code cannot read refuses the working.
        if (first === null && isName(sideText)) continue;
        return `Code cannot evaluate "${sideText}" in the working "${detail.trim()}" (${e.message}). It reads ${READS}.`;
      }
      if (first === null) {
        first = side;
        continue;
      }
      const wrong = compareSides(first, side, approx);
      compared += 1;
      if (wrong !== null) return `The working "${detail.trim()}" is wrong: ${wrong}.`;
    }
  }
  if (compared > 0) return null;
  if (related) return `The working "${detail.trim()}" states values but works nothing out. Write the calculation that gives the sentence's number, as "expression = result", for example "2^10 = 1024".`;
  return `The working "${detail.trim()}" is not arithmetic of the form "expression = result" that code can check. Write the calculation itself, for example "2^10 = 1024"; several workings in one claim go apart with ";".`;
}
