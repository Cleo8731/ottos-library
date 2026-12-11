import { test } from "node:test";
import assert from "node:assert/strict";
import { roleOf, rolesOf, styleInWords } from "../scripts/design-rules-check.ts";

const SANS = "Source Sans 3 Variable";
const use = (family: string, size: number, weight: number, also: { italic?: boolean; upper?: boolean } = {}) => ({ family, size, weight, italic: also.italic ?? false, upper: also.upper ?? false });

test("a measured text style fits a role when its font, size and weight are the role's in that theme", () => {
  assert.equal(roleOf(use(SANS, 28, 600), "workbench"), "page title");
  assert.equal(roleOf(use("Newsreader Variable", 32, 500), "reading-room"), "page title");
  assert.equal(roleOf(use(SANS, 28, 600), "reading-room"), null, "Reading Room's titles are not in the interface face");
  assert.equal(roleOf(use(SANS, 13, 600), "workbench"), "small text, status text");
  assert.equal(roleOf(use("IBM Plex Serif", 17, 400, { italic: true }), "workbench"), "reading text");
  // Sizes worked out from multiples: a lesson's title and heading, and problem text drawn larger than it looks.
  assert.equal(roleOf(use("IBM Plex Serif", 28.05, 600), "workbench"), "reading text's title");
  assert.equal(roleOf(use("Newsreader Variable", 43.7, 500), "reading-room"), "reading text's title");
  assert.equal(roleOf(use("IBM Plex Serif", 20.4, 600), "workbench"), "reading text's heading");
  assert.equal(roleOf(use("CM Serif", 19.96, 400), "workbench"), "problem text");
  assert.equal(roleOf(use("Cascadia Mono", 14.96, 400), "workbench"), "code");
  assert.equal(roleOf(use("KaTeX_Main", 20.57, 400), "workbench"), "maths", "a formula follows the text it stands in");
});

test("a style no role has fits none: a size off the scale, a font that is not the app's, capitals where the theme has none", () => {
  assert.equal(roleOf(use(SANS, 14.96, 600), "workbench"), null, "0.88 of the reading size is not the scale's 15");
  assert.equal(roleOf(use(SANS, 11.7, 600), "workbench"), null);
  assert.equal(roleOf(use("Arial", 13.33, 400), "workbench"), null);
  assert.equal(roleOf(use("IBM Plex Serif", 15, 500), "workbench"), null, "a button in the reading face");
  assert.equal(roleOf(use(SANS, 13, 600, { upper: true }), "workbench"), null, "Glass Workbench draws no capitals");
  assert.equal(roleOf(use(SANS, 12, 700, { upper: true }), "reading-room"), "label of a study box");
  assert.equal(roleOf(use(SANS, 12, 700), "reading-room"), null, "that label is capitals only");
});

test("each theme's set names every role once per look, and a style is put in words for a problem line", () => {
  for (const look of ["workbench", "reading-room"] as const) {
    const roles = rolesOf(look);
    assert.ok(roles.length >= 15, `${look} has its roles`);
    assert.ok(roles.every((r) => r.sizes === "any" || r.sizes.every((size) => size >= 12 && size <= 44)), "every size is one a person can read");
  }
  assert.equal(styleInWords(use(SANS, 14.96, 600, { upper: true })), "Source Sans 3 Variable 14.96px, weight 600, capitals");
  assert.equal(styleInWords(use("IBM Plex Serif", 17, 400, { italic: true })), "IBM Plex Serif 17px, weight 400, italic");
});
