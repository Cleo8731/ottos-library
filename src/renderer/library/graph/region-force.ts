// The force that gathers notes into regions (M36.2), added to the layout's simulation beside d3's own forces.
//
// Three things happen at each step:
//  - Each note is pulled toward the middle of its section, and more gently toward the middle of its course. A note in
//    several sections is pulled toward the middle of all of them, so it settles between them. A shared note counts
//    for only its share of each section's middle (a half in two sections), so it does not drag the sections toward
//    each other: it is a bridge, not a member of both.
//  - Sections that overlap are pushed apart, as whole groups, so each keeps its own area. Two sections of one course
//    may sit closer than two of different courses, so a course reads as one larger area.
//  - Nothing is pinned: the middles are the notes' own average places, so the regions follow the links and a dragged
//    note.
//  - An argument's junction dot (the small dot where its premises meet) is pulled with its conclusion's regions but
//    does not count toward their middles or their spread, so the dot stays in the area of the note it points to.
//
// Ported from an earlier study app's cluster pull (`core/layout.ts`: each member pulled toward its cluster's centroid,
// 0.15 of the distance at full heat). Added: the course level, shared notes, and the push between overlapping sections;
// without it the pull alone left neighbouring clusters overlapping.
import type { ForceSettings } from "./graph-settings.ts";
import type { RegionModel } from "./regions.ts";

/** Anything the force moves: d3's simulation nodes. */
interface Body {
  id: string;
  x?: number | undefined;
  y?: number | undefined;
  vx?: number | undefined;
  vy?: number | undefined;
}

/** The space kept clear between two sections, in graph units: of one course, and of two courses. */
const GAP_SAME_COURSE = 12;
const GAP_OTHER_COURSE = 56;
/** A section's area reaches this many times its spread from its middle (a disc of notes reaches about 1.4). */
const REACH_PER_SPREAD = 1.5;
/** The room a lone note takes. */
const MIN_REACH = 14;
/**
 * How much of an overlap a push removes at full heat. With d3's friction a push is felt about 2.5 times over, so a
 * share above about 0.12 makes two sections swing past each other.
 */
const PUSH_SHARE = 0.12;

export interface RegionForce {
  (alpha: number): void;
  initialize(nodes: Body[]): void;
  /** Changes the strengths without rebuilding anything. */
  settings(forces: ForceSettings): void;
}

/** `junctionOf` gives the note a junction dot stands for (its conclusion), or null for a dot that is a note. */
export function regionForce(model: RegionModel, initial: ForceSettings, junctionOf: (dotId: string) => string | null): RegionForce {
  let nodes: Body[] = [];
  let forces = initial;
  const sectionIndex = new Map(model.sections.map((s, i) => [s.key, i]));
  const courseIndex = new Map(model.courses.map((c, i) => [c.key, i]));
  const sectionCourse = model.sections.map((s) => courseIndex.get(s.courseKey) as number);
  /** For each node (by its place in the simulation), the sections and courses it belongs to. */
  let nodeSections: number[][] = [];
  let nodeCourses: number[][] = [];
  /** For each node, how much it counts toward the middle of each of its sections and courses: one over how many it is in. */
  let sectionWeight: number[] = [];
  let courseWeight: number[] = [];
  /** For each section, the nodes in it. */
  let members: number[][] = model.sections.map(() => []);
  const sectionCount = model.sections.length;
  const courseCount = model.courses.length;
  const secX = new Float64Array(sectionCount);
  const secY = new Float64Array(sectionCount);
  const secN = new Float64Array(sectionCount);
  const secReach = new Float64Array(sectionCount);
  const courseX = new Float64Array(courseCount);
  const courseY = new Float64Array(courseCount);
  const courseN = new Float64Array(courseCount);

  const force = ((alpha: number): void => {
    if (sectionCount === 0) return;
    secX.fill(0);
    secY.fill(0);
    secN.fill(0);
    courseX.fill(0);
    courseY.fill(0);
    courseN.fill(0);
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i] as Body;
      const x = node.x ?? 0;
      const y = node.y ?? 0;
      const ws = sectionWeight[i] as number;
      for (const s of nodeSections[i] as number[]) {
        secX[s] = (secX[s] as number) + x * ws;
        secY[s] = (secY[s] as number) + y * ws;
        secN[s] = (secN[s] as number) + ws;
      }
      const wc = courseWeight[i] as number;
      for (const c of nodeCourses[i] as number[]) {
        courseX[c] = (courseX[c] as number) + x * wc;
        courseY[c] = (courseY[c] as number) + y * wc;
        courseN[c] = (courseN[c] as number) + wc;
      }
    }
    for (let s = 0; s < sectionCount; s++) {
      const n = secN[s] as number;
      if (n > 0) {
        secX[s] = (secX[s] as number) / n;
        secY[s] = (secY[s] as number) / n;
      }
    }
    for (let c = 0; c < courseCount; c++) {
      const n = courseN[c] as number;
      if (n > 0) {
        courseX[c] = (courseX[c] as number) / n;
        courseY[c] = (courseY[c] as number) / n;
      }
    }

    // The pulls: toward the middle of the note's sections and of its courses (the mean of the middles, for a shared note).
    for (let i = 0; i < nodes.length; i++) {
      const sections = nodeSections[i] as number[];
      if (sections.length === 0) continue;
      const node = nodes[i] as Body;
      const x = node.x ?? 0;
      const y = node.y ?? 0;
      let sx = 0;
      let sy = 0;
      for (const s of sections) {
        sx += (secX[s] as number) - x;
        sy += (secY[s] as number) - y;
      }
      const courses = nodeCourses[i] as number[];
      let cx = 0;
      let cy = 0;
      for (const c of courses) {
        cx += (courseX[c] as number) - x;
        cy += (courseY[c] as number) - y;
      }
      node.vx = (node.vx ?? 0) + ((sx / sections.length) * forces.sectionPull + (cx / courses.length) * forces.coursePull) * alpha;
      node.vy = (node.vy ?? 0) + ((sy / sections.length) * forces.sectionPull + (cy / courses.length) * forces.coursePull) * alpha;
    }

    if (forces.sectionSpacing <= 0) return;
    // How far each section's area reaches: its spread (root mean square distance from its middle) times a factor.
    secReach.fill(0);
    for (let s = 0; s < sectionCount; s++) {
      let sum = 0;
      for (const i of members[s] as number[]) {
        const node = nodes[i] as Body;
        sum += (sectionWeight[i] as number) * (((node.x ?? 0) - (secX[s] as number)) ** 2 + ((node.y ?? 0) - (secY[s] as number)) ** 2);
      }
      const count = secN[s] as number;
      secReach[s] = count === 0 ? 0 : Math.max(REACH_PER_SPREAD * Math.sqrt(sum / count), MIN_REACH);
    }
    // The push: each overlapping pair moves apart, the lighter section further.
    for (let a = 0; a < sectionCount; a++) {
      if ((secN[a] as number) === 0) continue;
      for (let b = a + 1; b < sectionCount; b++) {
        if ((secN[b] as number) === 0) continue;
        const gap = sectionCourse[a] === sectionCourse[b] ? GAP_SAME_COURSE : GAP_OTHER_COURSE;
        let dx = (secX[a] as number) - (secX[b] as number);
        let dy = (secY[a] as number) - (secY[b] as number);
        let distance = Math.hypot(dx, dy);
        const overlap = (secReach[a] as number) + (secReach[b] as number) + gap - distance;
        if (overlap <= 0) continue;
        if (distance < 1e-6) {
          // On top of each other: split along a direction that depends only on the sections, so it is the same each time.
          const angle = (a * 7 + b * 13) * 0.9;
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          distance = 1;
        }
        const push = overlap * PUSH_SHARE * forces.sectionSpacing * alpha;
        const total = (secN[a] as number) + (secN[b] as number);
        const ax = (dx / distance) * push * ((secN[b] as number) / total);
        const ay = (dy / distance) * push * ((secN[b] as number) / total);
        const bx = (dx / distance) * push * ((secN[a] as number) / total);
        const by = (dy / distance) * push * ((secN[a] as number) / total);
        for (const i of members[a] as number[]) {
          const node = nodes[i] as Body;
          node.vx = (node.vx ?? 0) + ax;
          node.vy = (node.vy ?? 0) + ay;
        }
        for (const i of members[b] as number[]) {
          const node = nodes[i] as Body;
          node.vx = (node.vx ?? 0) - bx;
          node.vy = (node.vy ?? 0) - by;
        }
      }
    }
  }) as RegionForce;

  force.initialize = (given: Body[]): void => {
    nodes = given;
    members = model.sections.map(() => []);
    const owner = (node: Body): string => junctionOf(node.id) ?? node.id;
    nodeSections = given.map((node, i) => {
      const own = (model.sectionsOf.get(owner(node)) ?? []).map((k) => sectionIndex.get(k) as number);
      if (junctionOf(node.id) === null) for (const s of own) (members[s] as number[]).push(i);
      return own;
    });
    nodeCourses = given.map((node) => (model.coursesOf.get(owner(node)) ?? []).map((k) => courseIndex.get(k) as number));
    // A junction is pulled but is not counted in the middle: weight 0.
    sectionWeight = nodeSections.map((own, i) => (junctionOf((given[i] as Body).id) === null ? 1 / Math.max(own.length, 1) : 0));
    courseWeight = nodeCourses.map((own, i) => (junctionOf((given[i] as Body).id) === null ? 1 / Math.max(own.length, 1) : 0));
  };
  force.settings = (next: ForceSettings): void => {
    forces = next;
  };
  return force;
}
