// The maths in lessons and notes is drawn by the KaTeX copy that rehype-katex loads, and styled by the
// stylesheet of the KaTeX this project lists. When the two versions differ, the stylesheet's class
// names stop matching (0.19 renamed "base" to "katex-base"), and a formula can break across lines.
// package.json's "overrides" keeps a single copy; this test fails if a second copy comes back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const versionOf = (packageJson: string): string => (JSON.parse(readFileSync(packageJson, "utf8")) as { version: string }).version;

test("the KaTeX that draws the maths is the one whose stylesheet the window loads", () => {
  const own = createRequire(import.meta.url);
  // Resolved from inside each package's folder, as its own import of "katex" is.
  const from = (name: string) => createRequire(join(process.cwd(), "node_modules", name, "index.js"));
  const fromRehype = from("rehype-katex");
  const fromRemarkMath = from("micromark-extension-math");
  const listed = versionOf(own.resolve("katex/package.json"));
  assert.equal(versionOf(fromRehype.resolve("katex/package.json")), listed);
  assert.equal(versionOf(fromRemarkMath.resolve("katex/package.json")), listed);
});
