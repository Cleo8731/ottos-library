// The graph's regions (M36.2): which notes belong together. A section is one section of a course's plan; a course is
// the sections of one subject. A note several courses hold belongs to a section in each, so the layout puts it between
// them. Everything here is plain data, so the layout, the shading and the names all read the same grouping and a test
// can check it.
//
// Ideas from an earlier study app's `core/clusters.ts` (one grouping shared by the layout and the drawing, a stable
// colour for each group). Changed: two levels (course, then section) instead of one flat list of clusters, and a note
// may be in several groups.
import type { GraphNote, NotePlacement } from "../../../shared/notes.ts";

/** One section of a course: the notes its plan lists there. */
export interface Section {
  /** Stable across runs: the course's code and the section's title. */
  key: string;
  courseKey: string;
  /** The section's title; "Other notes" for notes the course holds that its plan sections do not list. */
  title: string;
  /** Note ids, in the order the notes were given. */
  members: string[];
}

/** One course: its sections, and every note in any of them. */
export interface Course {
  key: string;
  name: string;
  /** How many courses were made before it, or null for a course made up from a note's subject name (no plan). */
  order: number | null;
  /** Keys of the course's sections, in the order they first appear. */
  sectionKeys: string[];
  members: string[];
}

export interface RegionModel {
  courses: Course[];
  sections: Section[];
  /** For each note, the keys of its sections (more than one for a shared note). A note in no region has no entry. */
  sectionsOf: Map<string, string[]>;
  /** For each note, the keys of its courses. */
  coursesOf: Map<string, string[]>;
  /** True when the graph shows one course alone (courseRegions): the switch over the graph names it, so the canvas does not. */
  oneCourse?: boolean;
}

/** The title of the region that holds a course's notes that no plan section lists. */
export const OTHER_NOTES = "Other notes";

/** The prefix of a general note's id: it names no course (SN-5), so a general note no course holds is in no region. */
const GENERAL_PREFIX = "lib-";

/**
 * Sorts the notes into regions. A note goes where the plans place it. A note no plan places goes to the course its
 * `subject` names, unless it is a general note (`lib-`), which then belongs to no region: it sits where its links
 * pull it, between the courses that use it, which shows what it is (an idea several courses build on) better than a
 * region of its own would.
 */
export function buildRegions(notes: readonly Pick<GraphNote, "id" | "subject">[], placements: Readonly<Record<string, readonly NotePlacement[]>>): RegionModel {
  const courses = new Map<string, Course>();
  const sections = new Map<string, Section>();
  const sectionsOf = new Map<string, string[]>();
  const coursesOf = new Map<string, string[]>();

  const place = (noteId: string, courseKey: string, courseName: string, sectionTitle: string | null, order: number | null): void => {
    let course = courses.get(courseKey);
    if (course === undefined) courses.set(courseKey, (course = { key: courseKey, name: courseName, order, sectionKeys: [], members: [] }));
    const title = sectionTitle ?? OTHER_NOTES;
    const key = `${courseKey}/${title}`;
    let section = sections.get(key);
    if (section === undefined) {
      sections.set(key, (section = { key, courseKey, title, members: [] }));
      course.sectionKeys.push(key);
    }
    section.members.push(noteId);
    if (!course.members.includes(noteId)) course.members.push(noteId);
    sectionsOf.set(noteId, [...(sectionsOf.get(noteId) ?? []), key]);
    coursesOf.set(noteId, [...new Set([...(coursesOf.get(noteId) ?? []), courseKey])]);
  };

  for (const note of notes) {
    const placed = placements[note.id] ?? [];
    if (placed.length > 0) {
      for (const p of placed) place(note.id, p.course, p.courseName, p.section, p.courseOrder);
    } else if (!note.id.startsWith(GENERAL_PREFIX) && note.subject.trim() !== "") {
      place(note.id, `name:${note.subject}`, note.subject, null, null);
    }
  }
  return { courses: [...courses.values()], sections: [...sections.values()], sectionsOf, coursesOf };
}

/**
 * The notes that stand for each region when it is shaded and named: its own notes, the ones no other region of the same level holds.
 * A note several courses share sits between their regions, so counting it in each would wash the colour where they meet and pull
 * every name toward the shared notes. A region with fewer than two notes of its own keeps all its notes, so it is still shaded and
 * named. Zooming to a region still frames every note in it.
 */
export function coreMembers(model: RegionModel): { sections: Map<string, string[]>; courses: Map<string, string[]> } {
  const core = (members: readonly string[], holders: (id: string) => number): string[] => {
    const own = members.filter((id) => holders(id) <= 1);
    return own.length >= 2 ? own : [...members];
  };
  return {
    sections: new Map(model.sections.map((s) => [s.key, core(s.members, (id) => model.sectionsOf.get(id)?.length ?? 1)])),
    courses: new Map(model.courses.map((c) => [c.key, core(c.members, (id) => model.coursesOf.get(id)?.length ?? 1)])),
  };
}

/**
 * The regions of one course alone: each of its notes in the section its plan gives it there, so a note it shares with other courses
 * sits in that section like any other (the user, 2026-12-19: a course chosen in the Library shows that course's own graph). The other
 * courses' placements are left out.
 */
export function courseRegions(notes: readonly Pick<GraphNote, "id" | "subject">[], placements: Readonly<Record<string, readonly NotePlacement[]>>, courseKey: string): RegionModel {
  const own: Record<string, NotePlacement[]> = {};
  const held: Pick<GraphNote, "id" | "subject">[] = [];
  for (const note of notes) {
    const here = (placements[note.id] ?? []).filter((p) => p.course === courseKey);
    if (here.length === 0) continue;
    own[note.id] = here;
    held.push(note);
  }
  return { ...buildRegions(held, own), oneCourse: true };
}

/** The notes more than one course holds, by the plans' placements. */
export function sharedNotes(placements: Readonly<Record<string, readonly NotePlacement[]>>): Set<string> {
  return new Set(Object.entries(placements).flatMap(([id, placed]) => (new Set(placed.map((p) => p.course)).size > 1 ? [id] : [])));
}

// ---- Where regions start -------------------------------------------------------------------------------------------

/**
 * The space a region takes, in graph units, for a given number of notes: its radius grows with the square root of the
 * count, because the notes spread over an area. The factor was measured on the settled dummy library (about 300 notes in
 * three courses), where a section's notes lay within about this far of its middle.
 */
export function regionRadius(noteCount: number, linkDistance: number): number {
  return linkDistance * 0.55 * Math.sqrt(noteCount) + linkDistance * 0.5;
}

interface Circle {
  x: number;
  y: number;
  r: number;
}

/**
 * Places circles of the given radii so none overlap, one after another from the largest, each at the nearest free spot
 * along a spiral round the middle. The same radii always give the same places. The result is centred on the middle of
 * the largest circle's group.
 */
export function packCircles(radii: readonly number[], gap: number): { x: number; y: number }[] {
  const order = radii.map((r, i) => ({ r, i })).sort((a, b) => b.r - a.r || a.i - b.i);
  const placed: Circle[] = [];
  const places = new Array<{ x: number; y: number }>(radii.length);
  for (const { r, i } of order) {
    let spot: Circle | null = null;
    // Rings outward by half a radius, a spot every 15 degrees: tight enough to pack, cheap enough for a few dozen regions.
    for (let ring = 0; spot === null; ring++) {
      const distance = ring === 0 ? 0 : ring * Math.max(r * 0.25, 4);
      const steps = ring === 0 ? 1 : 24;
      for (let s = 0; s < steps && spot === null; s++) {
        const angle = (s / steps) * Math.PI * 2;
        const candidate = { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance, r };
        if (placed.every((c) => Math.hypot(c.x - candidate.x, c.y - candidate.y) >= c.r + r + gap)) spot = candidate;
      }
    }
    placed.push(spot);
    places[i] = { x: spot.x, y: spot.y };
  }
  // Centre on the circles' weighted middle so the whole graph opens around the origin.
  const total = radii.reduce((s, r) => s + r * r, 0) || 1;
  const cx = places.reduce((s, p, i) => s + p.x * (radii[i] as number) ** 2, 0) / total;
  const cy = places.reduce((s, p, i) => s + p.y * (radii[i] as number) ** 2, 0) / total;
  return places.map((p) => ({ x: p.x - cx, y: p.y - cy }));
}

/**
 * First places for the sections' middles: each course's sections packed together, then the courses packed side by side.
 * The layout starts each note near its section's place, so the first picture is already regions, and the same each time.
 */
export function sectionAnchors(model: RegionModel, linkDistance: number): Map<string, { x: number; y: number }> {
  const anchors = new Map<string, { x: number; y: number }>();
  const sectionByKey = new Map(model.sections.map((s) => [s.key, s]));
  const packed = model.courses.map((course) => {
    const secs = course.sectionKeys.map((k) => sectionByKey.get(k) as Section);
    const radii = secs.map((s) => regionRadius(s.members.length, linkDistance));
    const places = packCircles(radii, linkDistance * 0.4);
    const reach = Math.max(0, ...places.map((p, i) => Math.hypot(p.x, p.y) + (radii[i] as number)));
    return { secs, places, reach };
  });
  const courseSpots = packCircles(packed.map((c) => c.reach), linkDistance * 1.5);
  packed.forEach((c, i) => {
    const spot = courseSpots[i] as { x: number; y: number };
    c.secs.forEach((s, j) => {
      const p = c.places[j] as { x: number; y: number };
      anchors.set(s.key, { x: spot.x + p.x, y: spot.y + p.y });
    });
  });
  return anchors;
}

/**
 * First places for the notes that belong to a region: round their section's place on a spiral that fills a disc, so
 * notes do not start on top of each other. A shared note starts at the middle of its sections' places. Notes in no
 * region are not placed here.
 */
export function regionSeeds(model: RegionModel, notes: readonly { id: string }[], linkDistance: number): Map<string, { x: number; y: number }> {
  const anchors = sectionAnchors(model, linkDistance);
  const seeds = new Map<string, { x: number; y: number }>();
  const spacing = linkDistance * 0.7;
  const turn: Map<string, number> = new Map();
  for (const note of [...notes].sort((a, b) => a.id.localeCompare(b.id))) {
    const keys = model.sectionsOf.get(note.id);
    if (keys === undefined) continue;
    let x = 0;
    let y = 0;
    for (const key of keys) {
      const anchor = anchors.get(key) as { x: number; y: number };
      const n = turn.get(key) ?? 0;
      turn.set(key, n + 1);
      // The golden angle spreads the points evenly: no two share a direction for long.
      const angle = n * 2.39996323;
      const radius = spacing * Math.sqrt(n + 0.5);
      x += anchor.x + Math.cos(angle) * radius;
      y += anchor.y + Math.sin(angle) * radius;
    }
    seeds.set(note.id, { x: x / keys.length, y: y / keys.length });
  }
  return seeds;
}

// ---- Colours --------------------------------------------------------------------------------------------------------

/** A number from 0 up to 1 that depends only on the text, so a colour is the same each time. */
export function hash01(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h / 0xffffffff;
}

/**
 * Which colour of the theme's palette each course takes: the first course made takes the first colour, the next the second,
 * and so on, starting again after the last. A course's place in that order never changes, so a course keeps its colour when
 * another course is added, and neighbouring courses take neighbouring colours (the palettes put unlike hues side by side).
 * A course with no order (made up from a note's subject name, which only happens without plans) takes the colours after the
 * last ordered course, in the order of its name.
 */
export function courseColourSlots(courses: readonly Pick<Course, "key" | "order">[], slots: number): Map<string, number> {
  const out = new Map<string, number>();
  let next = Math.max(-1, ...courses.map((c) => c.order ?? -1)) + 1;
  for (const c of [...courses].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.key.localeCompare(b.key))) {
    out.set(c.key, (c.order ?? next++) % slots);
  }
  return out;
}
