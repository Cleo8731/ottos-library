// The checks on a note's maths (formula-checks.ts): a rewrite that only writes the maths as formulas passes, and a rewrite that
// changes a word, a number, an anchor, a link, money or code is caught, as is a formula KaTeX cannot draw.
import { test } from "node:test";
import assert from "node:assert/strict";
import { flatFormula, formulaProblems, keptProblems } from "../src/core/librarian/formula-checks.ts";

test("a formula rewrite can reproduce printed words but still has to keep each word and value", () => {
  const original = "The ﬂow at Cafe\u0301 A is 20.";
  assert.deepEqual(keptProblems(original, "The flow at Café A is 20."), []);
  assert.ok(keptProblems(original, "The flow at Café B is 20.").length);
  assert.ok(keptProblems(original, "The flow at Café A is 21.").length);
});

// A shortened real note (bf-11, the CAPM), as the note writer wrote it before formulas: maths as plain text and in a text block.
const BEFORE = String.raw`The **capital asset pricing model (CAPM)** says that the return investors require equals the risk-free rate plus beta times the market risk premium: E(Rj) = RF + βj × [E(RM) − RF].⟦c1⟧ See [Beta](bf-10).

**Definition.**

` + "```text" + String.raw`
Asset return:   RA = RF + βA × [E(RM) − RF]
Equity return:  RE = RF + βE × [E(RM) − RF]
` + "```" + String.raw`

**Example.** A stock has β = 1.25, RF = 3.5% and E(RM) = 8%. The cost of equity is 3.5 + 1.25 × (8 − 3.5) = 9.125%.⟦c2⟧ A $1,000 bond costs $950. The discount factor is 1/1.08² ≈ 0.8573.

` + "```python\nprint(1.08 ** 2)\n```";

// The same note with its maths as formulas and nothing else changed.
const AFTER = String.raw`The **capital asset pricing model (CAPM)** says that the return investors require equals the risk-free rate plus beta times the market risk premium: $E(R_j) = R_F + \beta_j \times [E(R_M) - R_F]$.⟦c1⟧ See [Beta](bf-10).

**Definition.**

$$
\begin{aligned}
\text{Asset return:} \quad R_A &= R_F + \beta_A \times [E(R_M) - R_F] \\
\text{Equity return:} \quad R_E &= R_F + \beta_E \times [E(R_M) - R_F]
\end{aligned}
$$

**Example.** A stock has $\beta = 1.25$, $R_F = 3.5\%$ and $E(R_M) = 8\%$. The cost of equity is $3.5 + 1.25 \times (8 - 3.5) = 9.125\%$.⟦c2⟧ A $1,000 bond costs $950. The discount factor is $1/1.08^2 \approx 0.8573$.

` + "```python\nprint(1.08 ** 2)\n```";

test("a formula's LaTeX reads as the plain text it came from", () => {
  assert.equal(flatFormula(String.raw`E(R_j) = R_F + \beta_j`).replace(/\s+/g, " "), "E(Rj) = RF + βj");
  assert.equal(flatFormula(String.raw`\frac{1}{1.08^{2}}`).trim(), "1 1.082");
  assert.equal(flatFormula(String.raw`\$2{,}572.02`), "$2,572.02");
  assert.equal(flatFormula(String.raw`\text{WACC} = 9.5\%`), "WACC = 9.5%");
});

test("a rewrite that only writes the maths as formulas passes both checks", () => {
  assert.deepEqual(keptProblems(BEFORE, AFTER), []);
  assert.deepEqual(formulaProblems(AFTER), []);
  // A note with no maths, given back unchanged, passes too.
  assert.deepEqual(keptProblems("Plain words only.⟦c1⟧", "Plain words only.⟦c1⟧"), []);
});

test("the formula pass keeps each figure's line exactly, its words too", () => {
  const line = "![The sum 3 + 4 = 7 on a number line [0, 10]](figure:f1)";
  const before = `The sum is 3 + 4 = 7.⟦c1⟧\n\n${line}\n\nThat is all.`;
  assert.deepEqual(keptProblems(before, before.replace("3 + 4 = 7.", "$3 + 4 = 7$.")), [], "the figure's numbers and words are not the note's own");
  assert.match(keptProblems(before, before.replace(line, "![The sum $3 + 4 = 7$ on a number line [0, 10]](figure:f1)")).join("\n"), /figures' lines changed/);
  assert.match(keptProblems(before, before.replace(`${line}\n\n`, "")).join("\n"), /figures' lines changed.*now has none/);
});

test("a changed word, number, anchor, link, amount of money or line of code is caught", () => {
  const caught = (after: string, pattern: RegExp): void => {
    const problems = keptProblems(BEFORE, after);
    assert.ok(problems.some((p) => pattern.test(p)), `expected ${pattern} in ${JSON.stringify(problems)}`);
  };
  caught(AFTER.replace("says that", "states that"), /new in the text: states[\s\S]*|gone from the note: says/);
  caught(AFTER.replace("says that", "that"), /gone from the note: says/);
  caught(AFTER.replace("9.125\\%", "9.13\\%"), /numbers changed: these are gone or fewer, 9\.125; these are new or more, 9\.13/);
  caught(AFTER.replace(".⟦c2⟧", "."), /citation anchors changed/);
  caught(AFTER.replace("](bf-10)", "](bf-11)"), /note links changed/);
  caught(AFTER.replace("A $1,000 bond", "A 1,000 bond"), /amounts of money changed/);
  caught(AFTER.replace("print(1.08 ** 2)", "print(1.08**2)"), /programming language changed/);
  caught(AFTER.replace("**Definition.**", "Definition."), /bold parts/);
  // A word of the text block that went nowhere (not into \text{…} nor the prose) is caught.
  caught(AFTER.replace("\\text{Asset return:} \\quad ", ""), /gone from the note: Asset/);
});

test("a formula KaTeX cannot draw, an anchor inside a formula, or prose read as a formula is caught", () => {
  assert.match(formulaProblems(String.raw`So $\frac{1}{1.08^2$ is it.`).join(" "), /cannot be drawn/);
  assert.match(formulaProblems(String.raw`So $x = 2.⟦c1⟧$ here.`).join(" "), /citation anchor/);
  assert.match(formulaProblems(String.raw`So $\beta = slope over market$ here.`).join(" "), /plain words \(slope, over, market\)/);
  assert.deepEqual(formulaProblems(String.raw`So $\text{WACC} = w_E R_E + w_D R_D$ and $NPV > 0$.`), []);
});
