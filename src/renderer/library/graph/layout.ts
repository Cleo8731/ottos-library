// The graph's layout: one d3-force simulation (links as springs, dots pushing each other
// apart, a weak pull to the middle, and the pull of each note toward its region). The same
// forces place the dots when the graph first opens and move them live while the user drags
// one or changes a setting.
//
// Ported from an earlier study app's `src/core/layout.ts`. Cut: the depth rows and
// rings, and the settle that warm-starts from a saved positions file. The cluster pull is
// region-force.ts.
import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { DEFAULT_SETTINGS, type ForceSettings } from "./graph-settings.ts";
import { regionForce, type RegionForce } from "./region-force.ts";
import { hash01, regionSeeds, type RegionModel } from "./regions.ts";

/** A dot the simulation moves: x and y are its place; fx and fy pin it while it is dragged. */
export interface GraphDot extends SimulationNodeDatum {
  id: string;
  /** "note" is a note; "junction" is the small dot where an argument's premises meet. */
  kind: "note" | "junction";
  /** The note's title; empty for a junction. */
  label: string;
  /** True for a shell: a note that is not written yet, drawn as a pale ring. */
  shell?: boolean;
  /** True for a note more than one course holds: it carries a small mark (graph-canvas.ts). */
  shared?: boolean;
}

export interface GraphLink {
  from: string;
  to: string;
}

type SimLink = SimulationLinkDatum<GraphDot>;

/** Rest length of a link, in graph units. */
export const LINK_DISTANCE = DEFAULT_SETTINGS.linkDistance;
/** The default speed at which a simulation cools down. */
export const SETTLE_ALPHA_DECAY = 0.0228;
/** Below this the simulation counts as at rest. */
export const REST_ALPHA = 0.005;
/** How much of its pull a link keeps when its two notes share a course but no section, and when they share no course. */
const LINK_SHARE_COURSE = 0.5;
const LINK_SHARE_NOTHING = 0.25;
/** How much of a note's push a junction dot (an argument's meeting point) has: it is a small mark, and pushing like a note throws it out of its area. */
const JUNCTION_CHARGE_SHARE = 0.25;

/** The simulation, with the means to change its forces while it runs. */
export type LayoutSimulation = Simulation<GraphDot, SimLink> & { setForces(forces: ForceSettings): void };

/**
 * The force set, as a stopped simulation: the caller steps it. Links that touch a junction are half as long, so an
 * argument's dot sits close to its premises and conclusion instead of floating like a note. A link between notes of
 * different sections pulls less than one inside a section, so sections can pull apart where their links are few.
 */
export function createSimulation(
  dots: GraphDot[],
  links: readonly GraphLink[],
  options: { forces?: ForceSettings; regions?: RegionModel | null; alphaDecay?: number; center?: { x: number; y: number } } = {},
): LayoutSimulation {
  // A dot with many links gets weaker springs, as in d3's default.
  const degree = new Map<string, number>();
  for (const l of links) {
    degree.set(l.from, (degree.get(l.from) ?? 0) + 1);
    degree.set(l.to, (degree.get(l.to) ?? 0) + 1);
  }
  const regions = options.regions ?? null;
  let forces = options.forces ?? DEFAULT_SETTINGS;
  const center = options.center ?? { x: 0, y: 0 };
  const id = (v: string | number | GraphDot): string => (typeof v === "object" ? v.id : String(v));
  /** How much of its pull a link keeps, from how much its two ends share. A junction counts as its conclusion. */
  const share = (l: SimLink): number => {
    if (regions === null) return 1;
    const a = noteOf(id(l.source));
    const b = noteOf(id(l.target));
    const sa = regions.sectionsOf.get(a);
    const sb = regions.sectionsOf.get(b);
    if (sa === undefined || sb === undefined) return 1; // a note in no region (a general note) joins any region freely
    if (sa.some((k) => sb.includes(k))) return 1;
    const ca = regions.coursesOf.get(a) ?? [];
    const cb = regions.coursesOf.get(b) ?? [];
    return ca.some((k) => cb.includes(k)) ? LINK_SHARE_COURSE : LINK_SHARE_NOTHING;
  };
  const link = forceLink<GraphDot, SimLink>(links.map((l) => ({ source: l.from, target: l.to }))).id((d) => d.id);
  const charge = forceManyBody<GraphDot>();
  const x = forceX<GraphDot>(center.x);
  const y = forceY<GraphDot>(center.y);
  const region: RegionForce | null = regions === null ? null : regionForce(regions, forces, (dotId) => (isJunction(dotId) ? noteOf(dotId) : null));

  const sim = forceSimulation<GraphDot, SimLink>(dots)
    .force("link", link)
    .force("charge", charge)
    .force("x", x)
    .force("y", y)
    .alphaDecay(options.alphaDecay ?? SETTLE_ALPHA_DECAY)
    .stop() as LayoutSimulation;
  if (region !== null) sim.force("region", region);

  sim.setForces = (next: ForceSettings): void => {
    forces = next;
    // d3 reads a link's strength and length once, when they are set, so they are set again.
    link
      .distance((l) => (isJunction(id(l.source)) || isJunction(id(l.target)) ? forces.linkDistance / 2 : forces.linkDistance))
      .strength((l) => (forces.linkStrength * share(l)) / Math.min(degree.get(id(l.source)) ?? 1, degree.get(id(l.target)) ?? 1));
    charge.strength((d) => -forces.repulsion * (isJunction(d.id) ? JUNCTION_CHARGE_SHARE : 1));
    x.strength(forces.middlePull);
    y.strength(forces.middlePull);
    sim.velocityDecay(forces.friction);
    region?.settings(forces);
  };
  sim.setForces(forces);
  return sim;
}

const JUNCTION_PREFIX = "arg:";
export const junctionId = (argumentId: string): string => `${JUNCTION_PREFIX}${argumentId}`;
export const isJunction = (dotId: string): boolean => dotId.startsWith(JUNCTION_PREFIX);
/** The note a dot stands for: a note itself, or an argument's conclusion for its junction (argument ids are `<conclusion>#<number>`). */
const noteOf = (dotId: string): string => (isJunction(dotId) ? (dotId.slice(JUNCTION_PREFIX.length).split("#")[0] as string) : dotId);

/** Steps the simulation until it is at rest, so the graph opens already settled. */
export function settle(sim: Simulation<GraphDot, SimLink>, startAlpha = 1): void {
  sim.alpha(startAlpha);
  const steps = Math.ceil(Math.log(sim.alphaMin()) / Math.log(1 - sim.alphaDecay()));
  sim.tick(steps);
}

/**
 * First places for the dots. A dot with a remembered place keeps it. A note in a region starts at its region's place
 * (beside the region's remembered notes, when it has any), so the first picture is already regions and the layout has
 * little to do. Every other note goes near a note it links to (or on a spiral when it links to none), and a junction
 * starts at the middle of the notes around it. The same input gives the same places.
 */
export function seedPlaces(
  dots: readonly { id: string }[],
  links: readonly GraphLink[],
  remembered: ReadonlyMap<string, { x: number; y: number }> = new Map(),
  options: { regions?: RegionModel | null; linkDistance?: number } = {},
): Map<string, { x: number; y: number }> {
  const linkDistance = options.linkDistance ?? LINK_DISTANCE;
  const places = new Map<string, { x: number; y: number }>();
  for (const d of dots) {
    const known = remembered.get(d.id);
    if (known !== undefined) places.set(d.id, { x: known.x, y: known.y });
  }
  const regions = options.regions ?? null;
  if (regions !== null) {
    const fresh = regionSeeds(regions, dots, linkDistance);
    // A section that already has notes in place (a note was added to a graph that was remembered) takes the new note beside them.
    const middle = new Map<string, { x: number; y: number; n: number }>();
    for (const [noteId, keys] of regions.sectionsOf) {
      const at = places.get(noteId);
      if (at === undefined) continue;
      for (const key of keys) {
        const m = middle.get(key) ?? { x: 0, y: 0, n: 0 };
        middle.set(key, { x: m.x + at.x, y: m.y + at.y, n: m.n + 1 });
      }
    }
    for (const d of dots) {
      if (places.has(d.id) || isJunction(d.id)) continue;
      const keys = (regions.sectionsOf.get(d.id) ?? []).filter((k) => (middle.get(k)?.n ?? 0) > 0);
      if (keys.length > 0) {
        const mean = keys.reduce((s, k) => ({ x: s.x + (middle.get(k) as { x: number; n: number }).x / (middle.get(k) as { n: number }).n, y: s.y + (middle.get(k) as { y: number; n: number }).y / (middle.get(k) as { n: number }).n }), { x: 0, y: 0 });
        const angle = hash01(d.id) * Math.PI * 2;
        places.set(d.id, { x: mean.x / keys.length + Math.cos(angle) * linkDistance, y: mean.y / keys.length + Math.sin(angle) * linkDistance });
      } else {
        const seed = fresh.get(d.id);
        if (seed !== undefined) places.set(d.id, seed);
      }
    }
  }
  const neighbours = new Map<string, string[]>();
  for (const l of links) {
    neighbours.set(l.from, [...(neighbours.get(l.from) ?? []), l.to]);
    neighbours.set(l.to, [...(neighbours.get(l.to) ?? []), l.from]);
  }
  const notes = dots.filter((d) => !isJunction(d.id) && !places.has(d.id)).sort((a, b) => a.id.localeCompare(b.id));
  // Several passes, so a note can be placed beside a neighbour placed earlier in the same run.
  let spiral = 0;
  for (let pass = 0; pass < 3; pass++) {
    for (const d of notes) {
      if (places.has(d.id)) continue;
      const near = (neighbours.get(d.id) ?? []).map((n) => places.get(n)).find((p) => p !== undefined);
      if (near !== undefined) {
        const angle = hash01(d.id) * Math.PI * 2;
        places.set(d.id, { x: near.x + Math.cos(angle) * linkDistance * 0.6, y: near.y + Math.sin(angle) * linkDistance * 0.6 });
      } else if (pass === 2) {
        // No placed neighbour: the next point on a spiral around the middle.
        const angle = spiral * 2.39996323;
        const radius = linkDistance * 0.7 * Math.sqrt(spiral + 1);
        places.set(d.id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
        spiral++;
      }
    }
  }
  for (const d of dots) {
    if (!isJunction(d.id) || places.has(d.id)) continue;
    const around = (neighbours.get(d.id) ?? []).map((n) => places.get(n)).filter((p) => p !== undefined);
    const n = Math.max(around.length, 1);
    places.set(d.id, { x: around.reduce((s, p) => s + p.x, 0) / n, y: around.reduce((s, p) => s + p.y, 0) / n });
  }
  return places;
}

/**
 * Gives every dot a place. Dots with a remembered place keep it; if any dot is new, the
 * layout settles again (fully when nothing was remembered, lightly otherwise), so the
 * graph opens at rest and not in the middle of moving.
 */
export function layOut(
  dots: GraphDot[],
  links: readonly GraphLink[],
  remembered: ReadonlyMap<string, { x: number; y: number }> = new Map(),
  options: { forces?: ForceSettings; regions?: RegionModel | null } = {},
): void {
  const forces = options.forces ?? DEFAULT_SETTINGS;
  const places = seedPlaces(dots, links, remembered, { regions: options.regions ?? null, linkDistance: forces.linkDistance });
  for (const d of dots) {
    const p = places.get(d.id);
    d.x = p?.x ?? 0;
    d.y = p?.y ?? 0;
  }
  if (dots.every((d) => remembered.has(d.id))) return;
  settle(createSimulation(dots, links, { forces, regions: options.regions ?? null }), remembered.size === 0 ? 1 : 0.3);
}
