// The graph's settings (M36.2): how hard the dots push and pull, and how regions and names are shown. This file holds the
// values, their ranges and the reading of whatever was stored; graph-settings-store.ts keeps them on this computer, as the
// theme is kept. Nothing here touches the page, so a test can run it.
//
// Ported from an earlier study app's `core/render-settings.ts`: its force ranges (a sweep there found that repulsion
// outside 120 to 480, a link strength over 4 or friction under 0.1 gave layouts that blew up or never settled) and its
// habit of reading every stored value through a sanitizer. Changed: sliders move on plain steps, not on a log scale or
// a ladder, because each value is shown to the user as the number it is.

/** The settings that change where dots go. Each takes effect at once on the moving layout. */
export interface ForceSettings {
  /** How hard dots push each other apart (a positive number; the simulation's charge is its negative). */
  repulsion: number;
  /** How long a link is at rest, in graph units. */
  linkDistance: number;
  /** A multiplier on how hard a link pulls its two dots together. */
  linkStrength: number;
  /** How hard each note is pulled toward the middle of its section. */
  sectionPull: number;
  /** How hard each note is pulled toward the middle of its course, so a course's sections stay together. */
  coursePull: number;
  /** How hard sections that overlap are pushed apart. */
  sectionSpacing: number;
  /** How hard everything is pulled toward the middle of the graph. */
  middlePull: number;
  /** How much of a dot's speed is lost at each step: a high value settles quickly and a low one keeps gliding. */
  friction: number;
}

/** The settings that change what is drawn, not where anything is. */
export interface DisplaySettings {
  /** Shade each section's area in its own colour. */
  shading: boolean;
  /** How strong the shading is: 0 to 1 of the colour's full strength. */
  shadingStrength: number;
  /** Show the names of courses and sections. */
  names: boolean;
  /** Note titles appear once the dots on the screen are about this many pixels apart. */
  titleSpacing: number;
}

export interface GraphSettings extends ForceSettings, DisplaySettings {
  /** The layout moves: dots push and pull on each other as one is dragged. Off: the layout stays fixed and a dragged dot moves alone. */
  moving: boolean;
}

/** One slider: which setting it moves, how it reads and how far it goes. */
export interface SliderField {
  key: { [K in keyof GraphSettings]: GraphSettings[K] extends number ? K : never }[keyof GraphSettings];
  /** The words beside the slider. */
  label: string;
  /** What the setting does, in a sentence (the slider's tooltip). */
  hint: string;
  min: number;
  max: number;
  step: number;
  /** The unit shown after the value, if any. */
  unit?: string;
}

/**
 * The defaults. They were tuned on a dummy library of about 300 notes in three courses
 * (scripts/design-graph-large.ts, measured by test/graph-regions.test.ts): the numbers that
 * test prints before and after are in the commit that set them.
 */
export const DEFAULT_SETTINGS: GraphSettings = {
  repulsion: 240,
  linkDistance: 40,
  linkStrength: 1,
  sectionPull: 0.4,
  coursePull: 0.1,
  sectionSpacing: 0.7,
  middlePull: 0.16,
  friction: 0.4,
  shading: true,
  shadingStrength: 0.4,
  names: true,
  titleSpacing: 40,
  moving: true,
};

/** The force sliders, in the order the panel shows them. */
export const FORCE_FIELDS: readonly SliderField[] = [
  { key: "repulsion", label: "Push apart", hint: "How hard notes push each other away. Higher spreads the notes out; lower packs them closer.", min: 120, max: 480, step: 10 },
  { key: "linkDistance", label: "Link length", hint: "How long a link is when nothing pulls on it. Higher spaces linked notes further apart.", min: 10, max: 160, step: 5 },
  { key: "linkStrength", label: "Link pull", hint: "How hard a link pulls the two notes it joins together. Higher keeps linked notes tight.", min: 0.25, max: 4, step: 0.05 },
  { key: "sectionPull", label: "Section pull", hint: "How hard each note is drawn toward the middle of its section of the course. Higher makes each section a tighter clump.", min: 0, max: 1, step: 0.01 },
  { key: "coursePull", label: "Course pull", hint: "How hard each note is drawn toward the middle of its course. Higher keeps a course's sections close together.", min: 0, max: 0.5, step: 0.01 },
  { key: "sectionSpacing", label: "Section spacing", hint: "How hard sections that overlap are pushed apart. Higher gives each section its own area.", min: 0, max: 1, step: 0.05 },
  { key: "middlePull", label: "Pull to the middle", hint: "How hard everything is drawn toward the middle of the graph. Higher gathers the courses closer together.", min: 0.03, max: 0.48, step: 0.01 },
  { key: "friction", label: "Friction", hint: "How quickly moving notes slow down. Higher settles fast; lower lets the layout glide for longer.", min: 0.1, max: 0.9, step: 0.02 },
];

/** The display sliders. The two switches (shading, names) sit beside them in the panel. */
export const DISPLAY_FIELDS: readonly SliderField[] = [
  { key: "shadingStrength", label: "Shading strength", hint: "How strongly each section's area is coloured.", min: 0.05, max: 1, step: 0.05 },
  { key: "titleSpacing", label: "Titles appear", hint: "Note titles appear when the dots are this far apart on the screen. A smaller number shows titles sooner as you zoom in; a larger one waits until you are closer.", min: 20, max: 120, step: 5, unit: "px apart" },
];

const FIELDS: readonly SliderField[] = [...FORCE_FIELDS, ...DISPLAY_FIELDS];

/** A number in a slider's range, on one of its steps. Anything that is not a finite number gives the fallback. */
function onSlider(value: unknown, field: SliderField, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(Math.max(value, field.min), field.max);
  const snapped = field.min + Math.round((clamped - field.min) / field.step) * field.step;
  // Steps such as 0.05 add up to 0.30000000000000004; keep as many decimals as the step has.
  const decimals = (String(field.step).split(".")[1] ?? "").length;
  return Number(Math.min(snapped, field.max).toFixed(decimals));
}

/**
 * Turns whatever was stored (a missing value, text, a number out of range, a value of the wrong kind) into settings the graph
 * can use: a value that is not usable falls back to its default, and a number is held to its slider's range and steps.
 */
export function sanitizeSettings(raw: unknown): GraphSettings {
  const given = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const out: GraphSettings = { ...DEFAULT_SETTINGS };
  for (const field of FIELDS) out[field.key] = onSlider(given[field.key], field, DEFAULT_SETTINGS[field.key]);
  out.shading = typeof given["shading"] === "boolean" ? given["shading"] : DEFAULT_SETTINGS.shading;
  out.names = typeof given["names"] === "boolean" ? given["names"] : DEFAULT_SETTINGS.names;
  out.moving = typeof given["moving"] === "boolean" ? given["moving"] : DEFAULT_SETTINGS.moving;
  return out;
}

/** The settings as stored text read back; text that is not JSON gives the defaults. */
export function parseSettings(stored: string | null | undefined): GraphSettings {
  if (stored === null || stored === undefined) return { ...DEFAULT_SETTINGS };
  try {
    return sanitizeSettings(JSON.parse(stored));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** The force settings alone, which is all the layout reads. */
export function forcesOf(s: GraphSettings): ForceSettings {
  return {
    repulsion: s.repulsion,
    linkDistance: s.linkDistance,
    linkStrength: s.linkStrength,
    sectionPull: s.sectionPull,
    coursePull: s.coursePull,
    sectionSpacing: s.sectionSpacing,
    middlePull: s.middlePull,
    friction: s.friction,
  };
}

/** True when two sets of forces are the same, so a change of display settings does not reheat the layout. */
export function sameForces(a: ForceSettings, b: ForceSettings): boolean {
  return (Object.keys(a) as (keyof ForceSettings)[]).every((k) => a[k] === b[k]);
}
