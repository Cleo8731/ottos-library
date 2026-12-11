// The record of the containers the app downloaded or built (migration 19): which image, how big,
// when, and which subjects use it. Docker keeps the images; this keeps what the app did with them, so
// Settings can list them and offer Remove (RD-62).
import type { StudyDb } from "../db.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { DEFAULT_LANGUAGE, type LanguageId } from "./languages.ts";

/** A library pinned to one release, as a checking container installs it. */
export interface PinnedLibrary {
  name: string;
  version: string;
}

/** What a checking container is made of. The same recipe always gives the same container name. */
export interface CheckingRecipe {
  /** The language the container runs code in (a row of the table in languages.ts). */
  language: LanguageId;
  /** The image it starts from: "python:3.13-slim". */
  base: string;
  libraries: PinnedLibrary[];
}

export type ContainerKind = "image" | "checking";

export interface ContainerRecord {
  /** The name in Docker's store. */
  reference: string;
  kind: ContainerKind;
  /** The language the container is for: a base image is pulled for one, a checking container is built for one. Records made before languages existed read as Python. */
  language: LanguageId;
  recipe: CheckingRecipe | null;
  /** The size on disk that Docker reported, in bytes; null when not known. */
  sizeBytes: number | null;
  addedAt: string;
  /** True when the image was in Docker already when the app asked for it; removing it then only makes the app forget it. */
  alreadyThere: boolean;
  /** The codes of the subjects that use it, in the order they were added. */
  subjects: string[];
}

interface ContainerRow {
  id: number;
  reference: string;
  kind: ContainerKind;
  language: LanguageId;
  recipe: string | null;
  size_bytes: number | null;
  added_at: string;
  already_there: number;
}

export interface NewContainer {
  reference: string;
  kind: ContainerKind;
  /** Defaults to the recipe's language, else Python. */
  language?: LanguageId;
  recipe?: CheckingRecipe;
  sizeBytes: number | null;
  alreadyThere?: boolean;
}

function toRecord(db: StudyDb, row: ContainerRow): ContainerRecord {
  const recipe = row.recipe === null ? null : (JSON.parse(row.recipe) as Omit<CheckingRecipe, "language"> & { language?: LanguageId });
  const subjects = db.prepare("SELECT subject_code FROM container_subjects WHERE container_id = ? ORDER BY added_at, rowid").all(row.id) as { subject_code: string }[];
  return {
    reference: row.reference,
    kind: row.kind,
    language: row.language,
    // A recipe saved before languages existed has no language: it is Python's.
    recipe: recipe === null ? null : { ...recipe, language: recipe.language ?? DEFAULT_LANGUAGE },
    sizeBytes: row.size_bytes,
    addedAt: row.added_at,
    alreadyThere: row.already_there === 1,
    subjects: subjects.map((s) => s.subject_code),
  };
}

/**
 * Records a container the app downloaded or built, for a subject. Recording the same name again keeps
 * its first time and its "already there" mark, updates its size, and adds the subject.
 */
export function recordContainer(db: StudyDb, container: NewContainer, subject: string, clock: Clock = systemClock): void {
  const now = timestamp(clock());
  db.prepare(
    `INSERT INTO containers (reference, kind, language, recipe, size_bytes, added_at, already_there) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (reference) DO UPDATE SET size_bytes = COALESCE(excluded.size_bytes, containers.size_bytes)`,
  ).run(container.reference, container.kind, container.language ?? container.recipe?.language ?? DEFAULT_LANGUAGE, container.recipe === undefined ? null : JSON.stringify(container.recipe), container.sizeBytes, now, container.alreadyThere === true ? 1 : 0);
  const row = db.prepare("SELECT id FROM containers WHERE reference = ?").get(container.reference) as { id: number };
  db.prepare("INSERT OR IGNORE INTO container_subjects (container_id, subject_code, added_at) VALUES (?, ?, ?)").run(row.id, subject, now);
}

/** Every recorded container, oldest first, each with the subjects that use it. */
export function listContainers(db: StudyDb): ContainerRecord[] {
  const rows = db.prepare("SELECT * FROM containers ORDER BY added_at, id").all() as unknown as ContainerRow[];
  return rows.map((r) => toRecord(db, r));
}

/** One recorded container by its name in Docker's store, or null. */
export function getContainer(db: StudyDb, reference: string): ContainerRecord | null {
  const row = db.prepare("SELECT * FROM containers WHERE reference = ?").get(reference) as ContainerRow | undefined;
  return row === undefined ? null : toRecord(db, row);
}

/** The containers a subject uses. */
export function containersOfSubject(db: StudyDb, subject: string): ContainerRecord[] {
  return listContainers(db).filter((c) => c.subjects.includes(subject));
}

/** The containers only this subject uses: what deleting the subject or turning it Off can offer to remove (RD-62). */
export function containersOnlyUsedBy(db: StudyDb, subject: string): ContainerRecord[] {
  return listContainers(db).filter((c) => c.subjects.length === 1 && c.subjects[0] === subject);
}

/** Notes that a subject no longer uses any container; the containers stay recorded until they are removed. */
export function releaseSubject(db: StudyDb, subject: string): void {
  db.prepare("DELETE FROM container_subjects WHERE subject_code = ?").run(subject);
}

/** Deletes a container's record, after its image is removed from Docker. */
export function forgetContainer(db: StudyDb, reference: string): void {
  const row = db.prepare("SELECT id FROM containers WHERE reference = ?").get(reference) as { id: number } | undefined;
  if (row === undefined) return;
  db.prepare("DELETE FROM container_subjects WHERE container_id = ?").run(row.id);
  db.prepare("DELETE FROM containers WHERE id = ?").run(row.id);
}
