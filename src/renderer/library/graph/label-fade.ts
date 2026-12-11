// How the graph's words give way to each other as the view zooms (M36.2): zoomed far out you read course names, closer in the
// section names, closer still the notes' titles. They cross-fade, by how far apart the dots are on the screen, not by a zoom
// number, so a graph of ten notes and one of three hundred both show titles once the dots have room for them.
//
// An earlier study app showed titles up to a set zoom and cluster names beyond it (its "label zoom" setting, a multiple of the zoom that
// fits everything). That depends on how big the graph is: at fit a big graph's titles collide and a small graph's are still
// tiny. Here the setting is the spacing itself.

/** 0 up to `from`, 1 from `to` on, smooth between. */
export function fade(value: number, from: number, to: number): number {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
}

export interface NameAlphas {
  course: number;
  section: number;
  title: number;
}

/**
 * How visible each kind of name is. `spacing` is the typical distance between neighbouring dots on the screen, in pixels;
 * `titleSpacing` is the spacing at which titles are fully shown (the user's setting). Titles fade in over the last
 * 40 in 100 before that; section names fade out as titles fade in, and come in only once the dots are about a
 * sixth to a quarter of the way to that spacing, so zoomed far out there are course names alone; course names fade back to a
 * still readable heading (45 in 100) as the sections and titles take over, and the titles keep clear of them.
 */
export function nameAlphas(spacing: number, titleSpacing: number): NameAlphas {
  return {
    title: fade(spacing, titleSpacing * 0.6, titleSpacing),
    section: fade(spacing, titleSpacing * 0.16, titleSpacing * 0.26) * (1 - fade(spacing, titleSpacing * 0.6, titleSpacing)),
    course: 1 - fade(spacing, titleSpacing * 0.3, titleSpacing * 0.65) * 0.55,
  };
}

/**
 * The typical distance from a point to its nearest neighbour (the middle value over all points), in the points' own units.
 * It is found with a grid, so a thousand notes cost a thousand small lookups and not a million distances.
 */
export function typicalSpacing(points: readonly { x: number; y: number }[]): number {
  if (points.length < 2) return 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  // A cell holds a few points when they spread evenly; the lookup widens when a cell and its neighbours are empty.
  const cell = Math.max(Math.sqrt(((maxX - minX) * (maxY - minY)) / points.length) * 0.5, 1e-6);
  const grid = new Map<string, { x: number; y: number }[]>();
  const keyOf = (cx: number, cy: number): string => `${cx},${cy}`;
  for (const p of points) {
    const key = keyOf(Math.floor((p.x - minX) / cell), Math.floor((p.y - minY) / cell));
    const list = grid.get(key);
    if (list === undefined) grid.set(key, [p]);
    else list.push(p);
  }
  // The rings stop once they reach past the whole box, so a lone note far from the rest is still found.
  const reach = Math.hypot(maxX - minX, maxY - minY);
  const nearest: number[] = [];
  for (const p of points) {
    const cx = Math.floor((p.x - minX) / cell);
    const cy = Math.floor((p.y - minY) / cell);
    let best = Infinity;
    // Rings of cells outward until a point is found and no nearer one can lie in a ring beyond it.
    for (let ring = 0; (ring - 1) * cell <= reach; ring++) {
      for (let gx = cx - ring; gx <= cx + ring; gx++) {
        for (let gy = cy - ring; gy <= cy + ring; gy++) {
          if (Math.max(Math.abs(gx - cx), Math.abs(gy - cy)) !== ring) continue;
          for (const q of grid.get(keyOf(gx, gy)) ?? []) if (q !== p) best = Math.min(best, Math.hypot(q.x - p.x, q.y - p.y));
        }
      }
      if (best <= ring * cell) break;
    }
    nearest.push(best === Infinity ? 0 : best);
  }
  nearest.sort((a, b) => a - b);
  return nearest[Math.floor(nearest.length / 2)] as number;
}
