// The sets of parts the app keeps (shared/part-sets.ts): one row each, made once when a problem first names its kind of drawing (stage F of
// "Answers that fit the problem", docs/later.md) and used by every later problem, in any course, that names the same kind.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { readPart, type PartDef, type PartSet } from "../../shared/part-sets.ts";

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

/** The names of the kept sets, oldest first: what a problem's writer may name to reuse one. */
export function partSetNames(db: StudyDb): string[] {
  return (db.prepare("SELECT name FROM part_sets ORDER BY made_at, id").all() as { name: string }[]).map((r) => r.name);
}

/**
 * Keeps a set under its name and gives it an id made from the name ("circuit-symbols"), and returns it as kept. A set of the same name
 * already kept is returned instead, unchanged: one kind of drawing has one set, so every problem that uses it draws the same parts.
 */
export function keepPartSet(db: StudyDb, set: Omit<PartSet, "id">, made: { by: string; effort: string } | null, clock: Clock = systemClock): PartSet {
  const had = partSetNamed(db, set.name);
  if (had !== null) return had;
  const base = nameKey(set.name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "parts";
  let id = base;
  for (let n = 2; db.prepare("SELECT 1 FROM part_sets WHERE id = ?").get(id) !== undefined; n++) id = `${base}-${n}`;
  db.prepare("INSERT INTO part_sets (id, name, name_key, parts, made_by, made_effort, made_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id,
    set.name.trim(),
    nameKey(set.name),
    JSON.stringify(set.parts),
    made?.by ?? null,
    made?.effort ?? null,
    timestamp(clock()),
  );
  return { id, name: set.name.trim(), parts: set.parts };
}
