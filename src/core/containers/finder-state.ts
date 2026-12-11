// What the tool finder keeps in the study record (migrations 20 and 21): each subject's pick and where it stands, the
// offers the user said no to, and the libraries writers asked for. Nothing here calls a model, a registry or Docker.
import type { StudyDb } from "../db.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { DEFAULT_LANGUAGE, libraryKey, requireLanguage, type LanguageId } from "./languages.ts";
import { getContainer, type CheckingRecipe } from "./store.ts";

// ---- The pick ------------------------------------------------------------------------------------------------

/** A library the finder named and the registry found, pinned to the release the check looked at. */
export interface PickedLibrary {
  name: string;
  version: string;
  /** The size of its own download in bytes (not counting what it depends on), or null when the index lists none. For npm it is the unpacked size. */
  downloadBytes: number | null;
  /** The finder's plain line on why this subject's checks could use it. */
  why: string;
  /** False when the user unticked it before Download. */
  ticked: boolean;
}

/** A name the finder gave that the registry does not have (or that is not a valid name). It is dropped and listed on the card. */
export interface NotFoundName {
  name: string;
  kind: "library" | "container" | "language";
  /** The language it was named for, when it was named for one. */
  language?: LanguageId;
  reason: string;
}

/** One language the finder picked: its base image, its libraries, and whether the user wants it downloaded. */
export interface PickedLanguage {
  language: LanguageId;
  base: {
    /** An official image of the language, such as "python:3.13-slim". */
    name: string;
    downloadBytes: number | null;
    /** Whether Docker already had the image when the pick was made; null when Docker could not be asked. */
    present: boolean | null;
  };
  /** Always empty for a language with no library index. */
  libraries: PickedLibrary[];
  /** False when the user unticked the whole language before Download. */
  ticked: boolean;
}

/** The app's checked version of what the finder named. */
export interface FinderPick {
  /** The finder's plain words for the learner: what code could check in this subject. */
  summary: string;
  languages: PickedLanguage[];
  notFound: NotFoundName[];
}

/**
 * The size to download for the ticked languages: each one's ticked libraries, and its base when Docker does not have it yet
 * (two languages that share a base, C and C++, count it once). Null when no size is known at all.
 */
export function totalDownloadBytes(pick: FinderPick): number | null {
  const ticked = pick.languages.filter((l) => l.ticked);
  const bases = new Map(ticked.map((l) => [l.base.name, l.base.present === true ? 0 : l.base.downloadBytes] as const));
  const parts = [...bases.values(), ...ticked.flatMap((l) => l.libraries.filter((x) => x.ticked).map((x) => x.downloadBytes))];
  const known = parts.filter((n): n is number => n !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

/** A pick as an earlier version saved it: one Python base and its libraries, with no language. It reads as a pick with Python alone. */
interface LegacyPick {
  summary: string;
  base: PickedLanguage["base"];
  libraries: PickedLibrary[];
  notFound: NotFoundName[];
}

function readPick(json: string): FinderPick {
  const saved = JSON.parse(json) as FinderPick | LegacyPick;
  if ("languages" in saved) return saved;
  return { summary: saved.summary, languages: [{ language: DEFAULT_LANGUAGE, base: saved.base, libraries: saved.libraries, ticked: true }], notFound: saved.notFound };
}

// ---- A subject's row --------------------------------------------------------------------------------------------

export type FindStatus = "finding" | "failed" | "picked" | "nothing" | "downloading" | "ready" | "declined";

export interface FindRow {
  subject: string;
  status: FindStatus;
  note: string | null;
  callId: number | null;
  foundAt: string | null;
  pick: FinderPick | null;
  /** The subject's current checking container in Docker's store for each language; kept while a newer pick waits for the user's yes. */
  references: Partial<Record<LanguageId, string>>;
}

interface RawFind {
  subject_code: string;
  status: FindStatus;
  note: string | null;
  call_id: number | null;
  found_at: string | null;
  pick: string | null;
  references_by_language: string | null;
}

const findFromRaw = (r: RawFind): FindRow => ({
  subject: r.subject_code,
  status: r.status,
  note: r.note,
  callId: r.call_id,
  foundAt: r.found_at,
  pick: r.pick === null ? null : readPick(r.pick),
  references: r.references_by_language === null ? {} : (JSON.parse(r.references_by_language) as Partial<Record<LanguageId, string>>),
});

export function getFind(db: StudyDb, subject: string): FindRow | null {
  const row = db.prepare("SELECT * FROM tool_finds WHERE subject_code = ?").get(subject) as RawFind | undefined;
  return row === undefined ? null : findFromRaw(row);
}

export function allFinds(db: StudyDb): FindRow[] {
  return (db.prepare("SELECT * FROM tool_finds").all() as unknown as RawFind[]).map(findFromRaw);
}

export type FindPatch = Partial<Omit<FindRow, "subject">>;

/** Changes the fields given in a subject's row, making the row when the subject has none (a new row starts as "finding"). */
export function saveFind(db: StudyDb, subject: string, patch: FindPatch): void {
  const now: FindRow = getFind(db, subject) ?? { subject, status: "finding", note: null, callId: null, foundAt: null, pick: null, references: {} };
  const next = { ...now, ...patch };
  // The old single reference column is no longer written (migration 21).
  db.prepare("INSERT OR REPLACE INTO tool_finds (subject_code, status, note, call_id, found_at, pick, references_by_language) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    subject,
    next.status,
    next.note,
    next.callId,
    next.foundAt,
    next.pick === null ? null : JSON.stringify(next.pick),
    Object.keys(next.references).length === 0 ? null : JSON.stringify(next.references),
  );
}

/** Sets the subject's current checking container for one language, keeping the others. */
export function setCurrentReference(db: StudyDb, subject: string, language: LanguageId, reference: string): void {
  const now = getFind(db, subject);
  saveFind(db, subject, { references: { ...(now?.references ?? {}), [language]: reference } });
}

/** The recipe of the subject's current checking container for a language, or null when it has none recorded. */
export function currentRecipe(db: StudyDb, subject: string, language: LanguageId): CheckingRecipe | null {
  const reference = getFind(db, subject)?.references[language];
  if (reference === undefined) return null;
  return getContainer(db, reference)?.recipe ?? null;
}

// ---- The one-time offer ---------------------------------------------------------------------------------------

export function offerDismissed(db: StudyDb, subject: string): boolean {
  return db.prepare("SELECT 1 AS yes FROM tool_offers_dismissed WHERE subject_code = ?").get(subject) !== undefined;
}

export function dismissOffer(db: StudyDb, subject: string, clock: Clock = systemClock): void {
  db.prepare("INSERT OR IGNORE INTO tool_offers_dismissed (subject_code, dismissed_at) VALUES (?, ?)").run(subject, timestamp(clock()));
}

// ---- Libraries writers asked for ----------------------------------------------------------------------------

export type RequestStatus = "asked" | "ready" | "added" | "dismissed" | "not_found";

export interface LibraryRequest {
  id: number;
  subject: string;
  /** The language the library is for. */
  language: LanguageId;
  name: string;
  why: string;
  job: string;
  status: RequestStatus;
  version: string | null;
  sizeBytes: number | null;
  note: string | null;
}

interface RawRequest {
  id: number;
  subject_code: string;
  language: LanguageId;
  name: string;
  why: string;
  job: string;
  status: RequestStatus;
  version: string | null;
  size_bytes: number | null;
  note: string | null;
}

const requestFromRaw = (r: RawRequest): LibraryRequest => ({ id: r.id, subject: r.subject_code, language: r.language, name: r.name, why: r.why, job: r.job, status: r.status, version: r.version, sizeBytes: r.size_bytes, note: r.note });

/**
 * Records that a writer asked for a library. A library a subject's writers asked for before (whatever came of it:
 * shown, added, turned down, not found) is never recorded again, so it is never shown twice. Returns whether the
 * request is new.
 */
export function recordRequest(db: StudyDb, request: { subject: string; language: LanguageId; name: string; why: string; job: string }, clock: Clock = systemClock): boolean {
  const done = db
    .prepare("INSERT OR IGNORE INTO library_requests (subject_code, language, name, name_key, why, job, asked_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'asked')")
    .run(request.subject, request.language, request.name, libraryKey(requireLanguage(request.language), request.name), request.why, request.job, timestamp(clock()));
  return Number(done.changes) > 0;
}

export function requestsOf(db: StudyDb, subject: string | null, statuses: readonly RequestStatus[]): LibraryRequest[] {
  const rows = db.prepare("SELECT * FROM library_requests ORDER BY id").all() as unknown as RawRequest[];
  return rows.map(requestFromRaw).filter((r) => (subject === null || r.subject === subject) && statuses.includes(r.status));
}

export function getRequest(db: StudyDb, id: number): LibraryRequest | null {
  const row = db.prepare("SELECT * FROM library_requests WHERE id = ?").get(id) as RawRequest | undefined;
  return row === undefined ? null : requestFromRaw(row);
}

export function updateRequest(db: StudyDb, id: number, patch: { status?: RequestStatus; version?: string | null; sizeBytes?: number | null; note?: string | null }): void {
  const now = getRequest(db, id);
  if (now === null) return;
  const next = { ...now, ...patch };
  db.prepare("UPDATE library_requests SET status = ?, version = ?, size_bytes = ?, note = ? WHERE id = ?").run(next.status, next.version, next.sizeBytes, next.note, id);
}
