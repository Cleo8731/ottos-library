// The measured list of text styles (milestone 5b, step 2): which fonts, sizes and weights the app really draws, read from the pages
// themselves so the design rules start from what is on screen and not from what the style files say.
//
//   capture-screens.ts runs MEASURE_TEXT in the page after every tour step and saves what it gives in the tour's report ("text").
//   design-shots.ts calls writeTextStyles once its tours are done: every report in the shots folder is merged into text-styles.json
//   (all of it) and text-styles.md (one table row per style, for a person to read).
//   node scripts/text-styles.ts <shots-folder> [workbench|reading-room]   merges the reports again without a new run.
// With the theme given, each style is put beside the role it fits (design-rules-check.ts), and the styles that fit none are listed first:
// that list is what the design rules have still to take in or to remove.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { roleOf, type Look } from "./design-rules-check.ts";

/** One style as one part of one screen draws it. */
export interface TextUse {
  /** The first font named for the text; the browser falls back to the next ones only for a letter this one lacks. */
  family: string;
  /** In pixels. */
  size: number;
  weight: number;
  /** Line height as a multiple of the size, or "normal". */
  line: number | "normal";
  italic: boolean;
  /** Drawn in capital letters by the style (text-transform), whatever the words are. */
  upper: boolean;
  /** Letter spacing in pixels; 0 for none. */
  spacing: number;
  /** The element that holds the text: its tag and first two classes, after its nearest classed parent when it has no class of its own. */
  where: string;
  /** True when the text is in a part of the page that follows the design rules (it carries data-design-rules), so its style is checked against the set. */
  ruled: boolean;
  /** The first words found in this style here. */
  sample: string;
  /** How many pieces of text (or formulas, or boxes) are drawn this way here. */
  count: number;
}

/** What one tour step's screen draws. */
export interface StepText {
  step: string;
  uses: TextUse[];
}

/**
 * Page code that gives the TextUse list of the page as it is now. It counts every piece of text that has a box on the page, on screen or
 * scrolled out of sight: text nodes, the words in a text box or a drop-down (which are not text nodes; a slider or a colour box has no words), and each formula once (KaTeX draws
 * one formula from many small pieces in sizes of its own, so a formula is measured at its root).
 */
export const MEASURE_TEXT = `(() => {
  const uses = new Map();
  const name = (el) => el.tagName.toLowerCase() + [...el.classList].slice(0, 2).map((c) => "." + c).join("");
  const whereOf = (el) => {
    if (el.classList.length > 0) return name(el);
    const classed = el.parentElement ? el.parentElement.closest("[class]") : null;
    return (classed ? name(classed) + " " : "") + name(el);
  };
  const add = (el, where, sample) => {
    const cs = getComputedStyle(el);
    if (cs.visibility !== "visible" || Number(cs.opacity) === 0) return;
    const size = Math.round(parseFloat(cs.fontSize) * 100) / 100;
    const line = cs.lineHeight === "normal" ? "normal" : Math.round((parseFloat(cs.lineHeight) / size) * 100) / 100;
    const use = {
      family: cs.fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, ""),
      size,
      weight: Number(cs.fontWeight),
      line,
      italic: cs.fontStyle !== "normal",
      upper: cs.textTransform === "uppercase",
      spacing: cs.letterSpacing === "normal" ? 0 : Math.round(parseFloat(cs.letterSpacing) * 100) / 100,
      where,
      ruled: el.closest("[data-design-rules]") !== null,
    };
    const key = JSON.stringify(use);
    const had = uses.get(key);
    if (had) had.count += 1;
    else uses.set(key, { ...use, sample: sample.slice(0, 60), count: 1 });
  };
  // A box of one pixel is how a page hides words that only a screen reader hears.
  const hasBox = (rects) => [...rects].some((r) => r.width > 1 && r.height > 1);
  const formulas = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.replace(/\\s+/g, " ").trim();
    const el = node.parentElement;
    if (text === "" || !el || el.closest("script, style, noscript, textarea, select")) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (!hasBox(range.getClientRects())) continue;
    const formula = el.closest(".katex");
    if (formula) {
      if (formulas.has(formula)) continue;
      formulas.add(formula);
      add(formula, "formula in " + whereOf(formula.parentElement ?? formula), formula.textContent ?? "");
      continue;
    }
    add(el, whereOf(el), text);
  }
  for (const box of document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]):not([type=range]):not([type=color]), textarea, select")) {
    if (!hasBox(box.getClientRects())) continue;
    const words = box.tagName === "SELECT" ? (box.selectedOptions[0] ? box.selectedOptions[0].textContent : "") : box.value || box.placeholder || "";
    add(box, whereOf(box), "(in the box) " + words);
  }
  return [...uses.values()];
})()`;

interface Report {
  text?: StepText[];
}

/** One style, with every place that draws it. */
interface Style {
  family: string;
  size: number;
  weight: number;
  italic: boolean;
  upper: boolean;
  /** The line heights and letter spacings it is drawn with. */
  lines: (number | "normal")[];
  spacings: number[];
  /** The tour steps whose screen draws it, as "<tour>/<step>". */
  screens: string[];
  /** Each place, with how many screens draw it there and the first words found. */
  /** Each place that draws it; `ruled` when the place is in a part of a page that follows the design rules. */
  places: { where: string; screens: number; sample: string; ruled: boolean }[];
}

/** Merges every tour report of a shots folder into the list of styles, the most used first within a font and size. */
export function mergeTextStyles(shots: string): { styles: Style[]; tours: string[]; screens: number } {
  const reports = join(shots, "reports");
  /** A style while its reports are read: each place with the screens that draw it there. */
  type Gathered = Style & { placeScreens: Map<string, { screens: Set<string>; sample: string; ruled: boolean }> };
  const styles = new Map<string, Gathered>();
  const tours: string[] = [];
  const screens = new Set<string>();
  for (const file of existsSync(reports) ? readdirSync(reports).sort() : []) {
    if (!file.endsWith(".json")) continue;
    const report = JSON.parse(readFileSync(join(reports, file), "utf8")) as Report;
    if (report.text === undefined) continue;
    const tour = file.replace(/-(light|dark)\.json$/, "");
    if (!tours.includes(tour)) tours.push(tour);
    for (const step of report.text) {
      const screen = `${tour}/${step.step}`;
      screens.add(screen);
      for (const use of step.uses) {
        const key = [use.family, use.size, use.weight, use.italic, use.upper].join("|");
        const style: Gathered = styles.get(key) ?? { family: use.family, size: use.size, weight: use.weight, italic: use.italic, upper: use.upper, lines: [], spacings: [], screens: [], places: [], placeScreens: new Map() };
        styles.set(key, style);
        if (!style.lines.includes(use.line)) style.lines.push(use.line);
        if (!style.spacings.includes(use.spacing)) style.spacings.push(use.spacing);
        if (!style.screens.includes(screen)) style.screens.push(screen);
        const place = style.placeScreens.get(use.where) ?? { screens: new Set<string>(), sample: use.sample, ruled: false };
        style.placeScreens.set(use.where, place);
        place.screens.add(screen);
        if (use.ruled === true) place.ruled = true;
      }
    }
  }
  const merged = [...styles.values()].map(({ placeScreens, ...style }) => ({
    ...style,
    places: [...placeScreens].map(([where, p]) => ({ where, screens: p.screens.size, sample: p.sample, ruled: p.ruled })).sort((a, b) => b.screens - a.screens || a.where.localeCompare(b.where)),
  }));
  merged.sort((a, b) => a.family.localeCompare(b.family) || b.size - a.size || b.weight - a.weight || Number(a.italic) - Number(b.italic) || Number(a.upper) - Number(b.upper));
  return { styles: merged, tours, screens: screens.size };
}

/**
 * Writes text-styles.json and text-styles.md into the shots folder, and gives the number of styles. With the theme given, each style is
 * put beside its role, and the styles with no role come first, those drawn on converted pages before the rest.
 */
export function writeTextStyles(shots: string, lookName?: string, look?: Look): number {
  const { styles, tours, screens } = mergeTextStyles(shots);
  const role = (s: Style): string => (look === undefined ? "" : (roleOf(s, look) ?? "none"));
  const place = (p: Style["places"][number]): string => `- \`${p.where}\` (${p.screens}): ${p.sample}`;
  const noRole = look === undefined ? [] : styles.filter((s) => roleOf(s, look) === null);
  const onConverted = noRole.filter((s) => s.places.some((p) => p.ruled));
  writeFileSync(join(shots, "text-styles.json"), `${JSON.stringify({ tours, screens, styles }, null, 1)}\n`);
  const title = (s: Style): string => `${s.family} ${s.size}px, weight ${s.weight}${s.italic ? ", italic" : ""}${s.upper ? ", capitals" : ""}`;
  const lines = [
    `# Text styles measured in the dummy app${lookName === undefined ? "" : ` (${lookName})`}`,
    "",
    `${styles.length} styles (a font, a size and a weight, with italics and capitals counted apart) on ${screens} screens of ${tours.length} tours.`,
    "A screen is one step of a tour. Only tours run since the measurement was added are counted.",
    "",
    ...(look === undefined
      ? []
      : [
          `${styles.length - noRole.length} of the styles fit a role of the design rules (docs/design-rules.md); ${noRole.length} fit none. ${onConverted.length} of those are drawn on a converted page, where the screenshot runs fail on them.`,
          "",
        ]),
    "| Font | Size (px) | Weight | Also | Line height | Letter spacing | Screens | Places | Role |",
    "|---|---|---|---|---|---|---|---|---|",
    ...styles.map((s) => `| ${s.family} | ${s.size} | ${s.weight} | ${[s.italic ? "italic" : "", s.upper ? "capitals" : ""].filter((x) => x !== "").join(", ")} | ${s.lines.join(", ")} | ${s.spacings.join(", ")} | ${s.screens.length} | ${s.places.length} | ${role(s)} |`),
    ...(look === undefined
      ? []
      : [
          "",
          "## Styles that fit no role",
          "",
          "Each is a font, size and weight that no role of the design rules has. A place marked (converted) is on a page that follows the rules.",
          ...noRole.flatMap((s) => ["", `### ${title(s)}`, "", ...s.places.map((p) => `${place(p)}${p.ruled ? " (converted)" : ""}`)]),
        ]),
    "",
    "## Where each style is drawn",
    "",
    "Each place is the element that holds the text, with the number of screens that draw it there and the first words found.",
    ...styles.flatMap((s) => ["", `### ${title(s)}`, "", ...s.places.map(place)]),
  ];
  writeFileSync(join(shots, "text-styles.md"), `${lines.join("\n")}\n`);
  return styles.length;
}

if (import.meta.filename === process.argv[1]) {
  const shots = process.argv[2];
  const look = process.argv[3];
  if (shots === undefined) throw new Error("Give the shots folder: node scripts/text-styles.ts <shots-folder> [workbench|reading-room]");
  if (look !== undefined && look !== "workbench" && look !== "reading-room") throw new Error(`"${look}" is not a theme: workbench or reading-room`);
  console.log(`${writeTextStyles(shots, undefined, look)} text styles: ${join(shots, "text-styles.md")}`);
}
