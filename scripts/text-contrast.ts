// The contrast of the text a screen shows, measured in the page (scripts/look.ts, --check): each line of text that can be seen,
// its colour against what it is drawn on. Text is held to 4.5 to 1, and large text (24 px, or 18.66 px in bold) to 3 to 1, as
// WCAG sets them and docs/design-vision.md asks, in every look, light and dark. A control that cannot be used now is left out,
// as WCAG leaves it out.
//
// What text is drawn on is worked out by laying each ancestor's fill over the one under it, up to the page's own colour. A see-
// through panel is laid over the page's colour; the out-of-focus patches behind Glass Workbench's glass, a picture and a
// gradient are not seen, so text over them is measured against the colours around them.

/** One line of text whose contrast is under its least. */
export interface FaintText {
  where: string;
  sample: string;
  ink: string;
  ground: string;
  contrast: number;
  least: number;
}

/**
 * An expression for Runtime.evaluate (with awaitPromise): the faint text of the page once its animations have ended, one entry
 * for each kind of it. Text caught part-way through fading in would be measured as faint when it is not.
 */
export const MEASURE_CONTRAST = `(async () => {
  const ending = document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime));
  // At most 3 seconds: a page's own entrances take under one (the longest, 700 ms, measured 2026-12-14), and a slow animation
  // that runs on (a bar that fills over minutes) must not hold the check.
  await Promise.race([Promise.all(ending.map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, 3000))]);
  const parse = (value) => {
    let m = /^rgba?\\(([\\d.]+),? ([\\d.]+),? ([\\d.]+)(?:,? \\/? ?([\\d.]+))?\\)$/.exec(value);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    m = /^color\\(srgb ([\\d.e-]+) ([\\d.e-]+) ([\\d.e-]+)(?: \\/ ([\\d.]+))?\\)$/.exec(value);
    if (m) return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, m[4] === undefined ? 1 : Number(m[4])];
    return null;
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[3] * top[i] + (1 - top[3]) * under[i]).concat(1);
  const lum = (c) => { const l = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4); return 0.2126 * l(c[0]) + 0.7152 * l(c[1]) + 0.0722 * l(c[2]); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => "#" + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const page = parse(getComputedStyle(document.body).backgroundColor) ?? [255, 255, 255, 1];
  const ground = (el) => {
    const layers = [];
    for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
      const fill = parse(getComputedStyle(at).backgroundColor);
      if (fill && fill[3] > 0) { layers.push(fill); if (fill[3] >= 1) break; }
    }
    let under = [...page.slice(0, 3), 1];
    for (const layer of layers.reverse()) under = over(layer, under);
    return under;
  };
  const name = (el) => el.tagName.toLowerCase() + (el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : "");
  const seen = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent.trim();
    const el = node.parentElement;
    if (!text || !el) continue;
    if (el.closest("[aria-hidden='true'], script, style, svg, .katex-mathml, :disabled, [aria-disabled='true']")) continue;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0 || style.visibility !== "visible" || Number(style.opacity) === 0) continue;
    if (box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) continue;
    let faded = 1;
    for (let at = el; at; at = at.parentElement) faded *= Number(getComputedStyle(at).opacity);
    const ink = parse(style.color);
    if (!ink) continue;
    const under = ground(el);
    const drawn = over([ink[0], ink[1], ink[2], ink[3] * faded], under);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    const least = large ? 3 : 4.5;
    const got = ratio(drawn, under);
    if (got >= least) continue;
    const key = name(el) + hex(drawn) + hex(under);
    if (seen.has(key)) continue;
    seen.set(key, { where: name(el) + " in " + (el.parentElement ? name(el.parentElement) : "the page"), sample: text.slice(0, 40), ink: hex(drawn), ground: hex(under), contrast: Math.round(got * 100) / 100, least });
  }
  return [...seen.values()];
})()`;
