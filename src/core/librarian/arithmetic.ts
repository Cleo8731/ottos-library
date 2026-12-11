// A "computed" claim (M30.4, M33) must be a result that code worked out, not one the model
// asserts. The model writes the working as arithmetic, "2^10 = 1024", and this file
// evaluates the left side and compares it with the right. It handles numbers, + - * / ^,
// brackets, and sqrt, log2, log10 and ln.

type Token = { t: "num"; v: number } | { t: "op"; v: string } | { t: "id"; v: string };

function tokenize(src: string): Token[] | null {
  const out: Token[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?)|(\*\*|[-+*/^()×÷·])|([a-z][a-z0-9]*))/gy;
  let at = 0;
  while (at < src.length) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (m === null) return /^\s*$/.test(src.slice(at)) ? out : null;
    if (m[1] !== undefined) out.push({ t: "num", v: Number(m[1]) });
    else if (m[2] !== undefined) out.push({ t: "op", v: m[2] === "×" || m[2] === "·" ? "*" : m[2] === "÷" ? "/" : m[2] === "**" ? "^" : m[2] });
    else out.push({ t: "id", v: m[3] as string });
    at = re.lastIndex;
  }
  return out;
}

const FUNCTIONS: Record<string, (x: number) => number> = { sqrt: Math.sqrt, log2: Math.log2, log10: Math.log10, ln: Math.log };

/** Evaluates arithmetic; null when the text is not arithmetic this file understands. */
export function evaluate(src: string): number | null {
  const tokens = tokenize(src.replace(/(\d),(?=\d{3}\b)/g, "$1"));
  if (tokens === null || tokens.length === 0) return null;
  let i = 0;
  const peek = (): Token | undefined => tokens[i];
  const isOp = (v: string): boolean => {
    const t = peek();
    return t !== undefined && t.t === "op" && t.v === v;
  };
  // sum := product (("+" | "-") product)*
  const sum = (): number => {
    let v = product();
    while (isOp("+") || isOp("-")) {
      const plus = isOp("+");
      i += 1;
      const r = product();
      v = plus ? v + r : v - r;
    }
    return v;
  };
  const product = (): number => {
    let v = power();
    while (isOp("*") || isOp("/")) {
      const times = isOp("*");
      i += 1;
      const r = power();
      v = times ? v * r : v / r;
    }
    return v;
  };
  // power := unary ("^" power)?   (right to left)
  const power = (): number => {
    const base = unary();
    if (isOp("^")) {
      i += 1;
      return base ** power();
    }
    return base;
  };
  const unary = (): number => {
    if (isOp("-")) {
      i += 1;
      return -unary();
    }
    if (isOp("+")) {
      i += 1;
      return unary();
    }
    return atom();
  };
  const atom = (): number => {
    const t = peek();
    if (t === undefined) throw new Error("end");
    i += 1;
    if (t.t === "num") return t.v;
    if (t.t === "id") {
      const fn = FUNCTIONS[t.v];
      if (fn === undefined || !isOp("(")) throw new Error("name");
      i += 1;
      const x = sum();
      if (!isOp(")")) throw new Error("bracket");
      i += 1;
      return fn(x);
    }
    if (t.v === "(") {
      const x = sum();
      if (!isOp(")")) throw new Error("bracket");
      i += 1;
      return x;
    }
    throw new Error("operator");
  };
  try {
    const v = sum();
    return i === tokens.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Checks a computed claim's working, such as "2^10 = 1024" or "log2(1000000) ≈ 19.93".
 * Returns null when the working holds, else a sentence saying what is wrong.
 */
export function checkWorking(detail: string): string | null {
  const m = /^(.+?)\s*(=|≈|~)\s*(-?\d[\d,]*(?:\.\d+)?)\s*(?:[^\d=].*)?$/s.exec(detail.trim());
  if (m === null) return `The working "${detail}" is not arithmetic of the form "expression = result" that code can check.`;
  const left = evaluate(m[1] as string);
  const right = Number((m[3] as string).replace(/,/g, ""));
  if (left === null) return `Code cannot evaluate "${m[1]}"; write it with numbers, + - * / ^, brackets, sqrt, log2, log10 or ln.`;
  const close = m[2] === "=" ? Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(right)) : Math.abs(left - right) <= 0.01 * Math.max(1, Math.abs(right));
  return close ? null : `The working "${detail}" is wrong: the left side comes to ${Number(left.toPrecision(10))}.`;
}
