// The two looks (Glass Workbench, Reading Room) share every size and every space (docs/design-rules.md, section 3). A look
// sets colour, type, shape, line weight and its own marks; a rule written for one look never sets how big a shared part is
// or how far apart things stand, so a page that fits in one look fits in the other. This test reads every stylesheet and
// fails on a size set for one look only, unless it is listed below with its reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "src/renderer";

/** Properties that set a size or a space. */
const SIZE = /^(width|height|min-width|min-height|max-width|max-height|padding(-\w+)?|margin(-\w+)?|gap|row-gap|column-gap|top|right|bottom|left|inset(-\w+)?|flex-basis|grid-template-(columns|rows))$/;

/** Tokens a look may set although their value is a length: its type, its corners, and the one space that is its surface. */
const LOOK_TOKENS = /^--(fs-\d|lh-\w+|theme-read-size|question-size|answer-size|problem-size|read-title-em|read-head-em|label-size|label-tracking|title-tracking|r-\w+|gap)$/;

/** The sizes a look does set, each with why. A mark that only one look draws has a size of its own. */
const ALLOWED: Record<string, string> = {
  ".mode-tile | width, height": "the tile behind a mode's icon is drawn in Reading Room only",
  ".mode-tile.large | width, height": "the same tile, large",
  ".lesson-outline-item[aria-current=\"location\"]::before | width, height, margin": "the dot that marks the place in a lesson's outline is drawn in Reading Room only",
  ".lesson-outline | padding-left": "room for that dot",
  ".sources-card | padding": "a note's sources are a box in Reading Room and a plain column in Glass Workbench",
  ".note-facts | padding": "a note's Metadata is a box under the Sources' box in Reading Room, and a plain column in Glass Workbench",
  ".excerpt-block | padding": "a source's own words are a box with a bar in Reading Room and a bar alone in Glass Workbench",
  ".skipped-bar | --skipped-drop": "the notice sits midway between the page's top and the question, and the title above it is this look's type",
};

interface Rule {
  file: string;
  selector: string;
  body: string;
}

function stylesheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? stylesheets(join(dir, e.name)) : e.name.endsWith(".css") ? [join(dir, e.name)] : [],
  );
}

/** Every rule of a stylesheet, those inside @media and the like included. */
function rules(file: string, text: string): Rule[] {
  const css = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: Rule[] = [];
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    if (open === -1) break;
    let depth = 1;
    let close = open + 1;
    while (depth > 0 && close < css.length) {
      if (css[close] === "{") depth += 1;
      else if (css[close] === "}") depth -= 1;
      close += 1;
    }
    const selector = css.slice(at, open).trim().replace(/\s+/g, " ");
    const body = css.slice(open + 1, close - 1);
    if (selector.startsWith("@") && body.includes("{")) found.push(...rules(file, body));
    else found.push({ file, selector, body });
    at = close;
  }
  return found;
}

function declarations(body: string): [string, string][] {
  return body
    .split(";")
    .map((d) => d.trim())
    .filter((d) => d.includes(":"))
    .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]);
}

const all = stylesheets(ROOT).flatMap((f) => rules(f, readFileSync(f, "utf8")));
const LOOK = /:root\[data-theme="[\w-]+"\]/;
/** A look's own block of tokens in styles.css. */
const TOKENS = /^(:root, )?:root\[data-theme="[\w-]+"\]$/;
const isLength = (value: string): boolean => /^(0|-?[\d.]+(px|rem|em)|var\(--s\d\))$/.test(value);

test("a rule written for one look sets no size and no space, but for the marks that only that look draws", () => {
  const seen = new Set<string>();
  const wrong: string[] = [];
  for (const rule of all) {
    if (!LOOK.test(rule.selector) || TOKENS.test(rule.selector)) continue;
    const part = rule.selector.replace(new RegExp(LOOK.source, "g"), "").trim();
    const sizes = declarations(rule.body)
      .filter(([name, value]) => SIZE.test(name) || (name.startsWith("--") && isLength(value)))
      .map(([name]) => name);
    if (sizes.length === 0) continue;
    const key = `${part} | ${sizes.join(", ")}`;
    if (key in ALLOWED) seen.add(key);
    else wrong.push(`${rule.file}: ${rule.selector} sets ${sizes.join(", ")}`);
  }
  assert.deepEqual(wrong, [], "give the size to both looks in the shared rule, or list it above with its reason");
  assert.deepEqual(Object.keys(ALLOWED).filter((k) => !seen.has(k)), [], "listed above, but no longer in a stylesheet");
});

test("a look's tokens never set a size that both looks share", () => {
  const blocks = all.filter((r) => r.file.endsWith("styles.css") && TOKENS.test(r.selector));
  assert.equal(blocks.length, 2, "one block of tokens for each look");
  const shared = all.find((r) => r.file.endsWith("styles.css") && r.selector === ":root");
  assert.ok(shared, "the block both looks share");
  const sharedNames = new Set(declarations(shared.body).map(([name]) => name));
  const wrong: string[] = [];
  for (const block of blocks) {
    for (const [name, value] of declarations(block.body)) {
      if (!name.startsWith("--")) continue;
      if (sharedNames.has(name)) wrong.push(`${block.selector} sets ${name}, which both looks share`);
      else if (isLength(value) && !LOOK_TOKENS.test(name)) wrong.push(`${block.selector} sets the length ${name}`);
    }
  }
  assert.deepEqual(wrong, []);
});
