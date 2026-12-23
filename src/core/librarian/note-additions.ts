// What extra reading adds to notes that are written (the user, 2026-12-23): the table of them, and what the user may do with one. The
// planner that read the files finds them; each is then written into its note with no yes (improve-note.ts, run by the Librarian). The
// list on the course's Materials shows them, and the user may strike any: one not written yet is left out, and one that is written is
// taken out of the note again, exactly as it was put in. A struck one can be put back.
import type { ClaimsFile } from "../../shared/claims.ts";
import type { PlanImprovement, PlanPassage } from "../../shared/courses.ts";
import type { NoteDraft } from "../../shared/notes.ts";
import { timestamp } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { USER_WRITER, type NoteStore } from "../notes/store.ts";
import { nextClaim, withPieces, withoutPieces, type AdditionChange } from "./improve-note.ts";

export type AdditionStatus = "waiting" | "writing" | "done" | "nothing" | "failed" | "struck";

export interface AdditionRow {
  id: number;
  subject: string;
  noteId: string;
  adds: string;
  passages: PlanPassage[];
  status: AdditionStatus;
  change: AdditionChange | null;
  problem: string | null;
  attempts: number;
  seen: boolean;
}

interface RawAddition {
  id: number;
  subject_code: string;
  note_id: string;
  adds: string;
  passages: string;
  status: AdditionStatus;
  change: string | null;
  problem: string | null;
  attempts: number;
  seen: number;
}

const fromRaw = (r: RawAddition): AdditionRow => ({
  id: r.id,
  subject: r.subject_code,
  noteId: r.note_id,
  adds: r.adds,
  passages: JSON.parse(r.passages) as PlanPassage[],
  status: r.status,
  change: r.change === null ? null : (JSON.parse(r.change) as AdditionChange),
  problem: r.problem,
  attempts: r.attempts,
  seen: r.seen === 1,
});

/** The additions of a course (or of all), in the order they were found. */
export function additionRows(db: StudyDb, subject?: string): AdditionRow[] {
  const raw = subject === undefined ? db.prepare("SELECT * FROM note_additions ORDER BY id").all() : db.prepare("SELECT * FROM note_additions WHERE subject_code = ? ORDER BY id").all(subject);
  return (raw as unknown as RawAddition[]).map(fromRaw);
}

export function additionRow(db: StudyDb, id: number): AdditionRow | null {
  const raw = db.prepare("SELECT * FROM note_additions WHERE id = ?").get(id) as RawAddition | undefined;
  return raw === undefined ? null : fromRaw(raw);
}

export function insertAddition(db: StudyDb, subject: string, noteId: string, found: Pick<PlanImprovement, "adds" | "passages">, now: Date): void {
  db.prepare("INSERT INTO note_additions (subject_code, note_id, adds, passages, status, updated_at) VALUES (?, ?, ?, ?, 'waiting', ?)").run(subject, noteId, found.adds, JSON.stringify(found.passages), timestamp(now));
}

export function setAddition(db: StudyDb, id: number, patch: Partial<Pick<AdditionRow, "status" | "change" | "problem" | "attempts">>, now: Date): void {
  const row = additionRow(db, id);
  if (row === null) return;
  const next = { ...row, ...patch };
  db.prepare("UPDATE note_additions SET status = ?, change = ?, problem = ?, attempts = ?, updated_at = ? WHERE id = ?").run(
    next.status,
    next.change === null ? null : JSON.stringify(next.change),
    next.problem,
    next.attempts,
    timestamp(now),
    id,
  );
}

/** The user has the list on the screen: its written additions are not new to them any more. True when that changed anything. */
export function markAdditionsSeen(db: StudyDb, subject: string): boolean {
  return Number(db.prepare("UPDATE note_additions SET seen = 1 WHERE subject_code = ? AND status = 'done' AND seen = 0").run(subject).changes) > 0;
}

// ---- Taking an addition out of its note, and putting it back -------------------------------

const CHANGED_SINCE = "The note's text has changed there since, so the app cannot take this out by itself.";

/** Takes a written addition out of its note. Says why when it cannot; null when it is out. */
export async function takeOut(notes: NoteStore, noteId: string, change: AdditionChange): Promise<string | null> {
  const note = notes.read(noteId);
  if (note === null) return "The Library no longer has this note.";
  const claims = notes.claimsOf(noteId)?.claims ?? [];
  const gone = new Set(change.claims.map((c) => c.id));
  const left = claims.filter((c) => !gone.has(c.id));
  if (left.some((c) => c.basis.kind === "reasoned" && c.basis.from.some((id) => gone.has(id)))) return "Another part of the note builds on this. Take that part out first.";
  const body = withoutPieces(note.body, change.placed);
  if (body === null) return CHANGED_SINCE;
  const quoted = new Set(left.flatMap((c) => (c.basis.kind === "quote" ? [c.basis.source] : [])));
  const added = new Set(change.sources.map((s) => s.id));
  await save(notes, { note, body, claims: { claims: left }, sources: note.sources.filter((s) => !added.has(s.id) || quoted.has(s.id)), what: `Take out what extra reading added to the note on ${note.title}` });
  return null;
}

/** Puts an addition that was taken out back into its note. Null when the note no longer has the places its pieces went to. */
export async function putIn(notes: NoteStore, noteId: string, change: AdditionChange): Promise<AdditionChange | null> {
  const note = notes.read(noteId);
  if (note === null) return null;
  const claims = notes.claimsOf(noteId);
  const again = renumbered(change, claims, note.body);
  const { body, placed, problems } = withPieces(note.body, again.pieces);
  if (problems.length > 0) return null;
  const has = new Set(note.sources.map((s) => s.id));
  await save(notes, {
    note,
    body,
    claims: { claims: [...(claims?.claims ?? []), ...again.claims] },
    sources: [...note.sources, ...change.sources.filter((s) => !has.has(s.id))],
    what: `Put back what extra reading added to the note on ${note.title}`,
  });
  return { ...again, placed };
}

/** The addition with claim numbers the note does not use now, when another addition took them in the meantime. */
function renumbered(change: AdditionChange, claims: ClaimsFile | null, body: string): AdditionChange {
  const used = new Set((claims?.claims ?? []).map((c) => c.id));
  if (!change.claims.some((c) => used.has(c.id))) return change;
  let next = nextClaim({ claims: [...(claims?.claims ?? []), ...change.claims] }, body);
  const names = new Map(change.claims.map((c) => [c.id, `c${next++}`]));
  const now = (id: string): string => names.get(id) ?? id;
  return {
    ...change,
    pieces: change.pieces.map((p) => ({ ...p, text: p.text.replace(/⟦(c\d+)⟧/g, (_m, id: string) => `⟦${now(id)}⟧`) })),
    claims: change.claims.map((c) => ({ ...c, id: now(c.id), basis: c.basis.kind === "reasoned" ? { ...c.basis, from: c.basis.from.map(now) } : c.basis })),
  };
}

type Saved = { note: NonNullable<ReturnType<NoteStore["read"]>>; body: string; claims: ClaimsFile; sources: NoteDraft["sources"]; what: string };

/** The rest of the note teaches what it did, so the lessons and questions made from it stay; one that cites a claim that is gone is found by that. */
async function save(notes: NoteStore, { note, body, claims, sources, what }: Saved): Promise<void> {
  const { author: _author, revised: _revised, ...fields } = note;
  await notes.write({ draft: { ...fields, body, sources }, by: USER_WRITER, what, why: "You asked for it on the course's Materials.", meaningChanged: false, claims });
}
