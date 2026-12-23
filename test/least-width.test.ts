// Every page fits the smallest window at every size (docs/design-rules.md, section 3). Large draws the page 1.15 times as big, so the
// smallest window then holds fewer of the page's pixels than it has on the screen. This test works out that least room from the app's own
// numbers, and reads every stylesheet for a width that no window can make smaller (a least width, a fixed width, the least widths of a
// grid's columns together) and that is wider than the room. It sees no words and no picture: what a long name does is measured on the
// screen (FIND_SIDEWAYS in scripts/design-rules-check.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SIZES } from "../src/renderer/size-prefs.ts";

const ROOT = "src/renderer";
const REM = 16;

const main = readFileSync("src/main/index.ts", "utf8");
const styles = readFileSync(join(ROOT, "styles.css"), "utf8");

/** The one number a pattern finds in a file. */
function numberIn(text: string, pattern: RegExp, what: string): number {
  const found = pattern.exec(text)?.[1];
  assert.ok(found !== undefined, `no ${what}`);
  return Number(found);
}

/** The app's own window is the first that src/main/index.ts makes; a pop-out has a least width of its own. */
const leastWindow = numberIn(main, /minWidth: (\d+)/, "least width of the window");
const zoom = Math.max(...Object.values(SIZES).map((s) => s.zoom));
/** The smallest window's width in the page's own pixels, at the largest size. */
const window_ = Math.floor(leastWindow / zoom);
/** A page's own margin, written as a sum of the steps of space. */
const margin = [...(/--page-pad-x: calc\(([^;]+)\);/.exec(styles)?.[1] ?? "").matchAll(/--s\d/g)].reduce((sum, [step]) => sum + numberIn(styles, new RegExp(`${step}: (\\d+)px`), step), 0);
/** What a page has of it beside the open side bar, inside its own margins. */
const page = window_ - numberIn(styles, /--sidebar-w-open: (\d+)px/, "width of the side bar") - 2 * margin;

interface Rule {
  file: string;
  selector: string;
  /** The @media and @container rules it stands in. */
  inside: string[];
  body: string;
}

function stylesheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? stylesheets(join(dir, e.name)) : e.name.endsWith(".css") ? [join(dir, e.name)] : []));
}

/** Every rule of a stylesheet with the at-rules around it. */
function rules(file: string, text: string, inside: string[] = []): Rule[] {
  const css = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: Rule[] = [];
  let at = 0;
  for (let open = css.indexOf("{"); open !== -1; open = css.indexOf("{", at)) {
    let depth = 1;
    let close = open + 1;
    for (; depth > 0 && close < css.length; close++) depth += css[close] === "{" ? 1 : css[close] === "}" ? -1 : 0;
    const selector = css.slice(at, open).trim().replace(/\s+/g, " ");
    const body = css.slice(open + 1, close - 1);
    if (selector.startsWith("@") && body.includes("{")) found.push(...rules(file, body, [...inside, selector]));
    else found.push({ file, selector, inside, body });
    at = close;
  }
  return found;
}

const px = (value: string, unit: string): number => Number(value) * (unit === "rem" ? REM : 1);

/** The least width a value asks for, in pixels: a length alone, or the least of each column of a grid. 0 when the room decides. */
function leastOf(property: string, value: string): number {
  if (property !== "grid-template-columns") {
    const length = /^([\d.]+)(px|rem)$/.exec(value);
    return length === null ? 0 : px(length[1] as string, length[2] as string);
  }
  // A row that wraps its columns asks for one of them.
  if (/auto-fi[lt]/.test(value)) return px(/minmax\(([\d.]+)(?:px|rem)/.exec(value)?.[1] ?? "0", "px");
  let sum = 0;
  for (const column of value.match(/(?:clamp|minmax|fit-content)\([^()]*(?:\([^()]*\)[^()]*)*\)|[^\s]+/g) ?? []) {
    const least = /^(?:(?:clamp|minmax)\()?([\d.]+)(px|rem)/.exec(column);
    if (least !== null) sum += px(least[1] as string, least[2] as string);
  }
  return sum;
}

/** True when a rule holds only on a page wider than the room, so it never meets the smallest window at Large. */
function onlyWider(rule: Rule): boolean {
  return rule.inside.some((at) => {
    const least = /\((?:min-width: |width >=? )([\d.]+)(px|rem)\)/.exec(at) ?? /\(([\d.]+)(px|rem) <=? width/.exec(at);
    return least !== null && px(least[1] as string, least[2] as string) > page;
  });
}

const all = stylesheets(ROOT).flatMap((file) => rules(file, readFileSync(file, "utf8")));

test("the page has no least width over what the smallest window holds at the largest size", () => {
  assert.ok(margin > 0 && page > 0 && page < window_);
  const wrong = all.filter((r) => /(^|[\s,])(html|body|#root)\b/.test(r.selector) && leastOf("min-width", /(?:^|;)\s*min-width:\s*([^;]+)/.exec(r.body)?.[1]?.trim() ?? "0") > window_);
  assert.deepEqual(wrong.map((r) => `${r.file}: ${r.selector}`), []);
});

test("nothing on a page asks for more width than a page has in the smallest window at the largest size", () => {
  const wrong: string[] = [];
  for (const rule of all) {
    if (onlyWider(rule)) continue;
    for (const [, property, value] of rule.body.matchAll(/(?:^|;)\s*(min-width|width|grid-template-columns):\s*([^;]+)/g)) {
      const least = leastOf(property as string, (value as string).trim());
      if (least > page) wrong.push(`${rule.file}: ${rule.selector} asks for ${least} of ${page} pixels (${property})`);
    }
  }
  assert.deepEqual(wrong, [], "let the part take less in a narrow page (a container query), or let its words wrap");
});

test("the check reads a least width in each form a stylesheet writes one", () => {
  assert.equal(leastOf("min-width", "20rem"), 320);
  assert.equal(leastOf("width", "340px"), 340);
  assert.equal(leastOf("width", "min(100%, 1040px)"), 0, "the room decides");
  assert.equal(leastOf("grid-template-columns", "minmax(300px, 1fr) minmax(360px, 1.15fr)"), 660);
  assert.equal(leastOf("grid-template-columns", "clamp(300px, var(--lib-left), calc(100% - 361px)) 1px minmax(0, 1fr)"), 301);
  assert.equal(leastOf("grid-template-columns", "repeat(auto-fit, minmax(260px, 1fr))"), 260);
  assert.equal(onlyWider({ file: "", selector: "", inside: ["@container (min-width: 864px)"], body: "" }), true);
  assert.equal(onlyWider({ file: "", selector: "", inside: ["@container (max-width: 1000px)"], body: "" }), false);
});
