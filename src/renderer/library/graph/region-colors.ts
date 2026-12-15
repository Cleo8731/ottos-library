// Colours for the graph's regions (M36.2). Each course takes one colour of the theme's palette (the CSS variables
// `--graph-region-0` and on, set for each theme in styles.css) by the order the courses were made; each of its sections is a
// slightly different shade of it, so a course reads as one family. A region's colour depends only on its course's place in that
// order and on its own key, so it stays the same when other notes or courses come and go.
import { courseColourSlots, hash01, type RegionModel } from "./regions.ts";

export interface RegionColor {
  /** The shade painted behind the region. */
  fill: string;
  /** The shade its name is written in, so it reads against the page: darker than the fill on a light page, lighter on a dark one. */
  ink: string;
}

function rgbOf(hex: string): [number, number, number] {
  return [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];
}

/** Hue (0 to 360), saturation and lightness (0 to 1) of a #rrggbb colour. */
export function hslOf(hex: string): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

/** The #rrggbb colour of a hue (any number of degrees), saturation and lightness (0 to 1). */
export function hexOfHsl(hue: number, s: number, l: number): string {
  const h = (((hue % 360) + 360) % 360) / 360;
  const f = (n: number): number => {
    const k = (n + h * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return `#${[f(0), f(8), f(4)].map((v) => Math.round(Math.min(Math.max(v, 0), 1) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * How far a section's hue may lie from its course's, in degrees, and how far its lightness may. The hue stays well inside the gap
 * between two courses' colours, so a section never looks like another course's.
 */
const HUE_SPREAD = 9;
const LIGHTNESS_SPREAD = 0.06;
/** How much darker than its fill a region's name is on a light page, as a share of the fill's lightness: dark enough to be 4.5 to 1 or better on its own shading at the default strength, for every colour of both themes. */
const INK_LIGHTNESS = 0.4;
/** On a dark page a region's name is this share of the way from its fill's lightness to white: 4.98 to 1 or better on its own shading at the default strength, for every colour of both dark looks (measured 2026-12-14). */
const INK_LIFT = 0.5;

/**
 * The colour of every course and section of the model. `palette` is the theme's list of region colours; the
 * courses take them by `courseColourSlots`, and a section is its course's colour moved a little in hue and
 * lightness by a number that depends only on the section's key. `page` is the colour the graph is drawn on, which
 * says whether a name is written darker or lighter than its region.
 */
export function colorRegions(model: RegionModel, palette: readonly string[], page = "#ffffff"): { courses: Map<string, RegionColor>; sections: Map<string, RegionColor> } {
  const slots = courseColourSlots(model.courses, palette.length);
  const courses = new Map<string, RegionColor>();
  const sections = new Map<string, RegionColor>();
  const darkPage = hslOf(page)[2] < 0.5;
  const make = (base: string, hueShift: number, lightShift: number): RegionColor => {
    const [h, s] = hslOf(base);
    const l = Math.min(Math.max(hslOf(base)[2] + lightShift, 0.1), 0.9);
    const inkLightness = darkPage ? l + (1 - l) * INK_LIFT : hslOf(base)[2] * INK_LIGHTNESS;
    return { fill: hexOfHsl(h + hueShift, s, l), ink: hexOfHsl(h + hueShift, Math.min(s + 0.1, 1), inkLightness) };
  };
  for (const course of model.courses) {
    const base = palette[slots.get(course.key) as number] ?? "#888888";
    courses.set(course.key, make(base, 0, 0));
    for (const key of course.sectionKeys) {
      sections.set(key, make(base, (hash01(`hue:${key}`) * 2 - 1) * HUE_SPREAD, (hash01(`light:${key}`) * 2 - 1) * LIGHTNESS_SPREAD));
    }
  }
  return { courses, sections };
}
