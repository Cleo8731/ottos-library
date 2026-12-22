// The ways to shade the graph. Each is a "mix", since they differ in how courses' colours meet at the notes they share. A mix is given
// every section with all its notes (a shared note is in a section of each course that holds it), the colours, and which notes are shared
// by which courses, and it gives back the shading as one picture (ShadeImage, region-shading.ts), which the canvas draws.
//
// The graph uses crossfade (the user, 2026-12-21). The others in region-mixes/ are kept to be tried, or offered as a choice, later: the
// canvas uses the one whose name the window's storage keeps under MIX_KEY. scripts/mix-preview.ts draws any of them without the app.
import { hslOf, type RegionColor } from "./region-colors.ts";
import type { ShadeImage } from "./region-shading.ts";
import { CROSSFADE, MIXES } from "./region-mixes/index.ts";
import type { RegionModel } from "./regions.ts";

/** A note's place, in graph units. */
export interface MixPoint {
  id: string;
  x: number;
  y: number;
}

/** One section of a course: its colour and every note it holds, a shared one included. */
export interface MixSection {
  key: string;
  courseKey: string;
  title: string;
  /** The section's colour, #rrggbb: its course's colour moved a little (region-colors.ts). */
  fill: string;
  points: readonly MixPoint[];
}

export interface MixInput {
  sections: readonly MixSection[];
  /** Each course's own colour, #rrggbb, by course key. */
  courseFills: ReadonlyMap<string, string>;
  /** For each note more than one course holds: the keys of those courses. A note one course holds has no entry. */
  sharedCourses: ReadonlyMap<string, readonly string[]>;
  /** For each note in a region: the keys of its sections (more than one for a shared note). */
  sectionsOf: ReadonlyMap<string, readonly string[]>;
  /** How far round a note the usual shading reaches before its blur, and how far it blurs, in graph units. */
  reach: number;
  blur: number;
  /** The longest side of the usual picture, in pixels. A mix may make a larger one (a pattern needs it); it costs more to make. */
  maxSide: number;
  /** The colour of the page under the graph, #rrggbb, and whether it is a dark one. */
  page: string;
  dark: boolean;
}

export interface RegionMix {
  /** A short name with no spaces, unique among all mixes. */
  name: string;
  /** The idea in one or two plain sentences, for the user choosing between them. */
  idea: string;
  /**
   * The shading's picture. Its alpha is the shading's full strength: the canvas multiplies it by the user's "Shading strength"
   * (0.4 unless changed), and by less once titles show when zoomed in.
   */
  shade(input: MixInput): ShadeImage | null;
}

/** What a mix is given, from the regions, their colours and where the notes are now. */
export function mixInputOf(
  model: RegionModel,
  colors: { courses: ReadonlyMap<string, RegionColor>; sections: ReadonlyMap<string, RegionColor> },
  places: ReadonlyMap<string, { x?: number | undefined; y?: number | undefined }>,
  frame: { reach: number; blur: number; maxSide: number; page: string },
): MixInput {
  const sections = model.sections.map((s) => ({
    key: s.key,
    courseKey: s.courseKey,
    title: s.title,
    fill: colors.sections.get(s.key)?.fill ?? "#888888",
    points: s.members.flatMap((id) => {
      const at = places.get(id);
      return at === undefined ? [] : [{ id, x: at.x ?? 0, y: at.y ?? 0 }];
    }),
  }));
  return {
    sections,
    courseFills: new Map(model.courses.map((c) => [c.key, colors.courses.get(c.key)?.fill ?? "#888888"])),
    sharedCourses: new Map([...model.coursesOf].filter(([, keys]) => keys.length > 1)),
    sectionsOf: model.sectionsOf,
    ...frame,
    dark: hslOf(frame.page)[2] < 0.5,
  };
}

/** Where the window keeps the name of a mix to draw in crossfade's place. */
export const MIX_KEY = "otto.regionMix";

/** The mix the window's storage names, or crossfade when it names none (or there is no window storage, as in a test). */
export function chosenMix(): RegionMix {
  const name = typeof localStorage === "undefined" ? null : localStorage.getItem(MIX_KEY);
  return MIXES.find((m) => m.name === name) ?? CROSSFADE;
}
