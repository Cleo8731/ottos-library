// The sets of parts the app keeps (shared/part-sets.ts): one row each, made once when a problem first names its kind of drawing (stage F of
// "Answers that fit the problem", docs/later.md) and used by every later problem, in any course, that names the same kind. A set grows
// when a problem needs parts it lacks (keepGrowth): parts are added and the order may change, and a kept part never changes or goes.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { readPart, type PartDef, type PartSet } from "../../shared/part-sets.ts";
import type { PartSource } from "./make.ts";

/** A set's name as it is looked up: lowercase, with single spaces, so "Circuit  Symbols" finds "circuit symbols". */
export const nameKey = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, " ");

interface Row {
  id: string;
  name: string;
  parts: string;
}

/** A row as a set; null when its parts no longer read as parts, which leaves a problem's pad without them rather than broken. */
function setOf(r: Row | undefined): PartSet | null {
  if (r === undefined) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(r.parts);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const parts: PartDef[] = [];
  for (const v of raw as unknown[]) {
    const part = readPart(v);
    if (part === null) return null;
    parts.push(part);
  }
  return { id: r.id, name: r.name, parts };
}

/** The kept set with this id, or null. */
export function keptPartSet(db: StudyDb, id: string): PartSet | null {
  return setOf(db.prepare("SELECT id, name, parts FROM part_sets WHERE id = ?").get(id) as Row | undefined);
}

/** The kept set for this kind of drawing, by its name in any case and spacing, or null. */
export function partSetNamed(db: StudyDb, name: string): PartSet | null {
  return setOf(db.prepare("SELECT id, name, parts FROM part_sets WHERE name_key = ?").get(nameKey(name)) as Row | undefined);
}

/** The kept sets, oldest first, each with its parts' names in order: what a problem's writer may reuse, and what each set lacks. */
export function partSetList(db: StudyDb): { name: string; parts: string[] }[] {
  const rows = db.prepare("SELECT id, name, parts FROM part_sets ORDER BY made_at, id").all() as unknown as Row[];
  return rows.flatMap((r) => {
    const set = setOf(r);
    return set === null ? [] : [{ name: set.name, parts: set.parts.map((p) => p.name) }];
  });
}

/** How a kept set's parts were drawn, or null for a set kept before sources were (or one whose source no longer reads). */
export function partSetSource(db: StudyDb, id: string): PartSource | null {
  const row = db.prepare("SELECT source FROM part_sets WHERE id = ?").get(id) as { source: string | null } | undefined;
  if (row?.source == null) return null;
  try {
    const v = JSON.parse(row.source) as unknown;
    if (typeof v !== "object" || v === null) return null;
    const { loading, tikz } = v as Record<string, unknown>;
    if (!Array.isArray(loading) || !loading.every((l) => typeof l === "string") || typeof tikz !== "object" || tikz === null) return null;
    const parts = Object.entries(tikz).filter((e): e is [string, string] => typeof e[1] === "string");
    return { loading: loading as string[], tikz: Object.fromEntries(parts) };
  } catch {
    return null;
  }
}

/**
 * Adds parts to a kept set and puts the whole set in `order` (every part's id once, old and new); returns the set as kept now. The parts
 * already kept are kept exactly as they were, and the new parts' source joins the set's. Null, and nothing changes, when the set is gone,
 * a new part takes a kept id, or the order is not every part once.
 */
export function keepGrowth(db: StudyDb, id: string, added: readonly PartDef[], order: readonly string[], source: PartSource): PartSet | null {
  const had = keptPartSet(db, id);
  if (had === null) return null;
  const byId = new Map(had.parts.map((p) => [p.id, p]));
  for (const p of added) {
    if (byId.has(p.id)) return null;
    byId.set(p.id, p);
  }
  if (order.length !== byId.size || new Set(order).size !== order.length || order.some((i) => !byId.has(i))) return null;
  const parts = order.map((i) => byId.get(i) as PartDef);
  const before = partSetSource(db, id);
  const joined: PartSource = { loading: [...new Set([...(before?.loading ?? []), ...source.loading])], tikz: { ...(before?.tikz ?? {}), ...source.tikz } };
  db.prepare("UPDATE part_sets SET parts = ?, source = ? WHERE id = ?").run(JSON.stringify(parts), JSON.stringify(joined), id);
  return { id, name: had.name, parts };
}

/**
 * Keeps a set under its name and gives it an id made from the name ("circuit-symbols"), and returns it as kept. A set of the same name
 * already kept is returned instead, unchanged: one kind of drawing has one set, so every problem that uses it draws the same parts.
 */
export function keepPartSet(db: StudyDb, set: Omit<PartSet, "id">, made: { by: string; effort: string } | null, clock: Clock = systemClock, source: PartSource | null = null): PartSet {
  const had = partSetNamed(db, set.name);
  if (had !== null) return had;
  const base = nameKey(set.name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "parts";
  let id = base;
  for (let n = 2; db.prepare("SELECT 1 FROM part_sets WHERE id = ?").get(id) !== undefined; n++) id = `${base}-${n}`;
  db.prepare("INSERT INTO part_sets (id, name, name_key, parts, made_by, made_effort, made_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    id,
    set.name.trim(),
    nameKey(set.name),
    JSON.stringify(set.parts),
    made?.by ?? null,
    made?.effort ?? null,
    timestamp(clock()),
    source === null ? null : JSON.stringify(source),
  );
  return { id, name: set.name.trim(), parts: set.parts };
}
