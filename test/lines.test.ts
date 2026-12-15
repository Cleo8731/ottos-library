// A line that parts two things can be seen at a glance (docs/design-rules.md, section 4). Each look, light and dark, has three line colours,
// by what the line is for, and each is held here to a least contrast against every surface a line is drawn on: 1.3 to 1
// between like rows, 1.6 to 1 at the edge of a part or a box, 1.85 to 1 at the edge of a control. The contrast is the one
// WCAG defines, of the line's colour as drawn on the surface against the surface itself. Text is held to 4.5 to 1 in the same
// looks (docs/design-vision.md, section 4), on every surface a line is held on: the ink, the captions' grey, the accent and
// the colours of right, wrong and a warning, and the accent's own words on a filled button.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

type Rgb = readonly [number, number, number];
interface Colour {
  rgb: Rgb;
  alpha: number;
}
type Tokens = Map<string, string>;

const css = readFileSync("src/renderer/styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** A look's tokens, by name, from the block that starts with the given selector. */
function tokens(start: string): Tokens {
  const from = css.indexOf(start);
  assert.notEqual(from, -1, `no block ${start}`);
  const body = css.slice(css.indexOf("{", from) + 1, css.indexOf("\n}", from));
  const found: Tokens = new Map();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    if (m[1] !== undefined && m[2] !== undefined) found.set(m[1], m[2].trim());
  }
  return found;
}

/** A token's colour: a hex colour, an rgb() with or without a strength, or another token. */
function colour(look: Tokens, name: string): Colour {
  const value = look.get(name);
  assert.ok(value !== undefined, `no ${name}`);
  const other = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (other !== undefined) return colour(look, other);
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex !== undefined) {
    const n = parseInt(hex, 16);
    return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], alpha: 1 };
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(value);
  assert.ok(rgb !== null, `${name} is not a colour this test reads: ${value}`);
  return { rgb: [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])], alpha: Number(rgb[4] ?? "1") };
}

/** A colour as it looks when drawn on a solid one. */
function over(top: Colour, under: Rgb): Rgb {
  const mix = (t: number, u: number): number => top.alpha * t + (1 - top.alpha) * u;
  return [mix(top.rgb[0], under[0]), mix(top.rgb[1], under[1]), mix(top.rgb[2], under[2])];
}

function luminance(rgb: Rgb): number {
  const linear = (c: number): number => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}

function contrast(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const glass = tokens(':root[data-theme="workbench"] {');
const reading = tokens(':root[data-theme="reading-room"] {');
// A dark block sets only colours, over its light block's tokens.
const glassDark: Tokens = new Map([...glass, ...tokens(':root[data-theme="workbench"][data-scheme="dark"] {')]);
const readingDark: Tokens = new Map([...reading, ...tokens(':root[data-theme="reading-room"][data-scheme="dark"] {')]);

// The surfaces a line is drawn on, as solid colours. Glass Workbench's panel is see-through, so it is worked out over the
// field and over the field's colour patch that differs most from it (the darkest in the light look, the lightest in the dark).
function glassLook(name: string, look: Tokens): { name: string; look: Tokens; main: Rgb; surfaces: [string, Rgb][] } {
  const field = colour(look, "--field").rgb;
  const panel = over(colour(look, "--panel-bg"), field);
  return {
    name,
    look,
    main: panel,
    surfaces: [
      ["the panel", panel],
      ["the panel over the strongest patch", over(colour(look, "--panel-bg"), over(colour(look, "--blob-1"), field))],
      ["a box on the panel", over(colour(look, "--well"), panel)],
      ["a pop-up", colour(look, "--pop").rgb],
    ],
  };
}

function readingLook(name: string, look: Tokens): { name: string; look: Tokens; main: Rgb; surfaces: [string, Rgb][] } {
  return {
    name,
    look,
    main: colour(look, "--paper").rgb,
    surfaces: [
      ["the canvas", colour(look, "--canvas").rgb],
      ["the paper", colour(look, "--paper").rgb],
      ["raised paper", colour(look, "--raised").rgb],
    ],
  };
}

const LOOKS = [glassLook("Glass Workbench", glass), readingLook("Reading Room", reading), glassLook("Glass Workbench, dark", glassDark), readingLook("Reading Room, dark", readingDark)];

const LEAST: { token: string; what: string; least: number }[] = [
  { token: "--hair", what: "a line between like rows", least: 1.3 },
  { token: "--edge", what: "the edge of a part or a box", least: 1.6 },
  { token: "--hair-strong", what: "the edge of a control", least: 1.85 },
];

/** How much a line colour stands out from a surface it is drawn on. */
const strength = (look: Tokens, token: string, solid: Rgb): number => contrast(over(colour(look, token), solid), solid);

test("each line colour stands out from every surface by at least its strength, in both looks, light and dark", () => {
  const faint: string[] = [];
  for (const { name, look, surfaces } of LOOKS) {
    for (const { token, what, least } of LEAST) {
      for (const [surface, solid] of surfaces) {
        const got = strength(look, token, solid);
        if (got < least) faint.push(`${name}: ${token} (${what}) on ${surface} is ${got.toFixed(2)} to 1, under ${least}`);
      }
    }
  }
  assert.deepEqual(faint, []);
});

test("the three strengths rise in order, and a strength is the same in every look", () => {
  const each = LOOKS.map(({ look, main }) => LEAST.map(({ token }) => strength(look, token, main)));
  for (const [i, got] of each.entries()) {
    assert.deepEqual(got, [...got].sort((a, b) => a - b), `${LOOKS[i]?.name}: ${got.map((n) => n.toFixed(2)).join(", ")}`);
  }
  for (const [i, { token }] of LEAST.entries()) {
    const got = each.map((look) => look[i] ?? 0);
    assert.ok(Math.max(...got) - Math.min(...got) < 0.1, `${token}: ${got.map((n, j) => `${n.toFixed(2)} in ${LOOKS[j]?.name}`).join(", ")}`);
  }
});

/** The text colours that are written as plain colours in every look, each with the surfaces it is read on. */
const TEXT: string[] = ["--ink", "--ink-soft", "--ink-2", "--blue", "--link", "--good", "--bad", "--warn"];

test("text can be read on every surface, in every look: 4.5 to 1 or better", () => {
  const faint: string[] = [];
  for (const { name, look, surfaces } of LOOKS) {
    for (const token of TEXT) {
      // A look may set a colour as a mix of others (Reading Room's tints); only plain colours are read here.
      if (!/^(#|rgb\(|var\()/.test(look.get(token) ?? "")) continue;
      const ink = colour(look, token);
      for (const [surface, solid] of surfaces) {
        const got = contrast(over(ink, solid), solid);
        if (got < 4.5) faint.push(`${name}: ${token} on ${surface} is ${got.toFixed(2)} to 1`);
      }
    }
    const button = contrast(over(colour(look, "--on-blue"), colour(look, "--blue").rgb), colour(look, "--blue").rgb);
    if (button < 4.5) faint.push(`${name}: a filled button's words are ${button.toFixed(2)} to 1`);
  }
  assert.deepEqual(faint, []);
});
