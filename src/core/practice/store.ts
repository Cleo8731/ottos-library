// What Practice keeps in the study record (migration 22): each subject's switches and words, its practice plan, its
// sources, the problem bank, the Practice entries, their ladders, and where each section's ladders stand. Nothing
// here calls a model or reads the web.
import type { StudyDb } from "../db.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { logEvent } from "../events.ts";
import { containersOfSubject } from "../containers/store.ts";
import { getFind } from "../containers/finder-state.ts";
import { conceptRow, conceptRows, type ConceptRow } from "../librarian/state.ts";
import { OTHER_SECTION, sectionOfConcepts } from "../librarian/sections.ts";
import { languageById } from "../containers/languages.ts";
import { deepestTaught, skillOpenDay, startsOf } from "../teach/taught.ts";
import type { ConceptMemory } from "../review/memory.ts";
import { normalizeUrl, type Account, type Allowed, type CanRead, type FileRef, type PlanBankProblem, type PlanSource, type PracticeEdits, type PracticePlanAnswer, type ProblemIdeas, type Recipe, type RungSpec } from "../../shared/practice.ts";

// ---- Switches and words (PD-12) -----------------------------------------------------------------

export interface PracticeSettings {
  outsideSites: boolean;
  codeBox: boolean;
  paper: boolean;
  microphone: boolean;
  words: string;
  /** When a switch, the words or a link last changed; null when none ever did. */
  updatedAt: string | null;
}

export type SwitchName = "outsideSites" | "codeBox" | "paper" | "microphone";
const SWITCH_COLUMN: Record<SwitchName, string> = { outsideSites: "outside_sites", codeBox: "code_box", paper: "paper", microphone: "microphone" };
export const SWITCHES = Object.keys(SWITCH_COLUMN) as SwitchName[];

interface RawSettings {
  outside_sites: number;
  code_box: number;
  paper: number;
  microphone: number;
  words: string;
  updated_at: string;
}

/** A subject's switches and words; every switch is on and the words are empty until the user changes something. */
export function getSettings(db: StudyDb, subject: string): PracticeSettings {
  const r = db.prepare("SELECT * FROM practice_settings WHERE subject_code = ?").get(subject) as RawSettings | undefined;
  if (r === undefined) return { outsideSites: true, codeBox: true, paper: true, microphone: true, words: "", updatedAt: null };
  return { outsideSites: r.outside_sites === 1, codeBox: r.code_box === 1, paper: r.paper === 1, microphone: r.microphone === 1, words: r.words, updatedAt: r.updated_at };
}

function ensureSettingsRow(db: StudyDb, subject: string, now: string): void {
  db.prepare("INSERT OR IGNORE INTO practice_settings (subject_code, updated_at) VALUES (?, ?)").run(subject, now);
}

/** Moves the settings' time on, as a change to a switch, the words or a link does. */
export function touchSettings(db: StudyDb, subject: string, clock: Clock = systemClock): void {
  const now = timestamp(clock());
  ensureSettingsRow(db, subject, now);
  db.prepare("UPDATE practice_settings SET updated_at = ? WHERE subject_code = ?").run(now, subject);
}

/** Changes one switch. A change is written to the events log with the value before. Nothing happens when the switch already has the value. */
export function saveSwitch(db: StudyDb, subject: string, which: SwitchName, on: boolean, clock: Clock = systemClock): boolean {
  const before = getSettings(db, subject)[which];
  if (before === on) return false;
  ensureSettingsRow(db, subject, timestamp(clock()));
  db.prepare(`UPDATE practice_settings SET ${SWITCH_COLUMN[which]} = ? WHERE subject_code = ?`).run(on ? 1 : 0, subject);
  touchSettings(db, subject, clock);
  logEvent(db, "practice_setting_changed", { subject, setting: which, before, after: on }, clock);
  return true;
}

/** Saves the words the user wants the subject practised by. */
export function saveWords(db: StudyDb, subject: string, words: string, clock: Clock = systemClock): boolean {
  const before = getSettings(db, subject).words;
  if (before === words) return false;
  ensureSettingsRow(db, subject, timestamp(clock()));
  db.prepare("UPDATE practice_settings SET words = ? WHERE subject_code = ?").run(words, subject);
  touchSettings(db, subject, clock);
  logEvent(db, "practice_setting_changed", { subject, setting: "words", before, after: words }, clock);
  return true;
}

// ---- What a subject may use (PD-13) -----------------------------------------------------------------------

/**
 * The workspaces and languages a subject's plan may use: the switches, and for the code box a checking container. A language
 * counts when its container is built, or when the tool finder picked it and the user has not turned it down, so a new course
 * can plan the code box before its tools are downloaded; `ready` says which of them are built now.
 */
export function allowedFor(db: StudyDb, subject: string): { allowed: Allowed; ready: string[] } {
  const settings = getSettings(db, subject);
  const ready = [...new Set(containersOfSubject(db, subject).filter((c) => c.kind === "checking").map((c) => c.language as string))];
  const find = getFind(db, subject);
  const pick = find !== null && find.pick !== null && find.status !== "declined" && find.status !== "failed" && find.status !== "nothing" ? find.pick : null;
  const picked = pick === null ? [] : pick.languages.filter((l) => l.ticked).map((l) => l.language as string);
  const languages = [...new Set([...ready, ...picked])].filter((id) => languageById(id) !== null);
  return {
    allowed: { outsideSites: settings.outsideSites, codeBox: settings.codeBox && languages.length > 0, paper: settings.paper, microphone: settings.microphone, languages },
    ready,
  };
}

// ---- The practice plan ------------------------------------------------------------------------------------------

export type PracticePlanStatus = "planning" | "ready" | "approved" | "failed" | "none";

export interface PracticePlanRow {
  subject: string;
  status: PracticePlanStatus;
  plan: PracticePlanAnswer | null;
  edits: PracticeEdits;
  refines: string[];
  note: string | null;
  callId: number | null;
  startedAt: string;
  plannedAt: string | null;
  approvedAt: string | null;
}

interface RawPlan {
  subject_code: string;
  status: PracticePlanStatus;
  plan: string | null;
  edits: string;
  refines: string;
  note: string | null;
  call_id: number | null;
  started_at: string;
  planned_at: string | null;
  approved_at: string | null;
}

export const noEdits = (): PracticeEdits => ({ recipes: {}, unticked: [], capstonesDropped: [] });

const planFromRaw = (r: RawPlan): PracticePlanRow => ({
  subject: r.subject_code,
  status: r.status,
  plan: r.plan === null ? null : (JSON.parse(r.plan) as PracticePlanAnswer),
  edits: { ...noEdits(), ...(JSON.parse(r.edits) as Partial<PracticeEdits>) },
  refines: JSON.parse(r.refines) as string[],
  note: r.note,
  callId: r.call_id,
  startedAt: r.started_at,
  plannedAt: r.planned_at,
  approvedAt: r.approved_at,
});

export function getPlan(db: StudyDb, subject: string): PracticePlanRow | null {
  const r = db.prepare("SELECT * FROM practice_plans WHERE subject_code = ?").get(subject) as RawPlan | undefined;
  return r === undefined ? null : planFromRaw(r);
}

export function allPlans(db: StudyDb): PracticePlanRow[] {
  return (db.prepare("SELECT * FROM practice_plans").all() as unknown as RawPlan[]).map(planFromRaw);
}

/** Starts a subject's plan over: it is "planning", with the user's earlier changes and refines kept when given. */
export function startPlan(db: StudyDb, subject: string, keep: { edits?: PracticeEdits; refines?: string[] }, clock: Clock = systemClock): void {
  db.prepare(
    `INSERT OR REPLACE INTO practice_plans (subject_code, status, plan, edits, refines, note, call_id, started_at, planned_at, approved_at)
     VALUES (?, 'planning', NULL, ?, ?, NULL, NULL, ?, NULL, NULL)`,
  ).run(subject, JSON.stringify(keep.edits ?? noEdits()), JSON.stringify(keep.refines ?? []), timestamp(clock()));
}

export interface PlanPatch {
  status?: PracticePlanStatus;
  plan?: PracticePlanAnswer | null;
  edits?: PracticeEdits;
  refines?: string[];
  note?: string | null;
  callId?: number | null;
  plannedAt?: Date;
  approvedAt?: Date;
}

export function updatePlan(db: StudyDb, subject: string, patch: PlanPatch): void {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const add = (column: string, value: string | number | null): void => void (sets.push(`${column} = ?`), values.push(value));
  if (patch.status !== undefined) add("status", patch.status);
  if (patch.plan !== undefined) add("plan", patch.plan === null ? null : JSON.stringify(patch.plan));
  if (patch.edits !== undefined) add("edits", JSON.stringify(patch.edits));
  if (patch.refines !== undefined) add("refines", JSON.stringify(patch.refines));
  if (patch.note !== undefined) add("note", patch.note);
  if (patch.callId !== undefined) add("call_id", patch.callId);
  if (patch.plannedAt !== undefined) add("planned_at", timestamp(patch.plannedAt));
  if (patch.approvedAt !== undefined) add("approved_at", timestamp(patch.approvedAt));
  if (sets.length === 0) return;
  db.prepare(`UPDATE practice_plans SET ${sets.join(", ")} WHERE subject_code = ?`).run(...values, subject);
}

/** Records that a subject has no Apply concepts, so it has no Practice. */
export function saveNone(db: StudyDb, subject: string, clock: Clock = systemClock): void {
  const now = timestamp(clock());
  db.prepare(
    `INSERT OR REPLACE INTO practice_plans (subject_code, status, plan, edits, refines, note, call_id, started_at, planned_at, approved_at)
     VALUES (?, 'none', NULL, '{}', '[]', NULL, NULL, ?, ?, NULL)`,
  ).run(subject, now, now);
}

/**
 * Whether the user wants this course practised. A course is practised unless the user switched that off: on the course plan's
 * yes page, or with "No thanks" on the offer a course from before Practice shows. The table holds the courses switched off.
 */
export function practiceWanted(db: StudyDb, subject: string): boolean {
  return db.prepare("SELECT 1 FROM practice_offers_dismissed WHERE subject_code = ?").get(subject) === undefined;
}

/** Switches a course's Practice on or off. False when it already was as asked. */
export function setPracticeWanted(db: StudyDb, subject: string, on: boolean, clock: Clock = systemClock): boolean {
  if (practiceWanted(db, subject) === on) return false;
  if (on) db.prepare("DELETE FROM practice_offers_dismissed WHERE subject_code = ?").run(subject);
  else db.prepare("INSERT OR IGNORE INTO practice_offers_dismissed (subject_code, dismissed_at) VALUES (?, ?)").run(subject, timestamp(clock()));
  logEvent(db, "practice_setting_changed", { subject, setting: "wanted", before: !on, after: on }, clock);
  return true;
}

// ---- Sources ------------------------------------------------------------------------------------------------------

export interface SourceRow {
  id: number;
  subject: string;
  origin: "user" | "found";
  url: string;
  title: string;
  line: string;
  offers: string;
  checksAnswers: boolean | null;
  account: Account | null;
  canRead: CanRead | null;
  ticked: boolean;
  brokenReason: string | null;
}

interface RawSource {
  id: number;
  subject_code: string;
  origin: "user" | "found";
  url: string;
  title: string;
  line: string;
  offers: string;
  checks_answers: number | null;
  account: Account | null;
  can_read: CanRead | null;
  ticked: number;
  broken_reason: string | null;
}

const sourceFromRaw = (r: RawSource): SourceRow => ({
  id: r.id,
  subject: r.subject_code,
  origin: r.origin,
  url: r.url,
  title: r.title,
  line: r.line,
  offers: r.offers,
  checksAnswers: r.checks_answers === null ? null : r.checks_answers === 1,
  account: r.account,
  canRead: r.can_read,
  ticked: r.ticked === 1,
  brokenReason: r.broken_reason,
});

// The comparable form of a web address lives in shared/, so the Practice settings window can check a link before it is applied.
export { normalizeUrl };

/** The host of an address without "www.", or null. */
export function hostOf(address: string): string | null {
  try {
    return new URL(address).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function sourcesOf(db: StudyDb, subject: string): SourceRow[] {
  return (db.prepare("SELECT * FROM practice_sources WHERE subject_code = ? AND kind = 'link' ORDER BY id").all(subject) as unknown as RawSource[]).map(sourceFromRaw);
}

export function userLinks(db: StudyDb, subject: string): SourceRow[] {
  return sourcesOf(db, subject).filter((s) => s.origin === "user");
}

/** Adds a link the user gave; false when the subject has it already. The address is kept as it was written, after its trimming. */
export function addLink(db: StudyDb, subject: string, url: string, line: string, clock: Clock = systemClock): boolean {
  const wanted = normalizeUrl(url);
  if (wanted === null) return false;
  if (sourcesOf(db, subject).some((s) => normalizeUrl(s.url) === wanted)) return false;
  db.prepare("INSERT INTO practice_sources (subject_code, origin, kind, url, line, added_at) VALUES (?, 'user', 'link', ?, ?, ?)").run(subject, url.trim(), line, timestamp(clock()));
  touchSettings(db, subject, clock);
  logEvent(db, "practice_setting_changed", { subject, setting: "link_added", after: url.trim() }, clock);
  return true;
}

export function removeLink(db: StudyDb, subject: string, id: number, clock: Clock = systemClock): void {
  const row = db.prepare("SELECT url FROM practice_sources WHERE id = ? AND subject_code = ? AND origin = 'user' AND kind = 'link'").get(id, subject) as { url: string } | undefined;
  if (row === undefined) return;
  // A bank problem found on the link keeps its row (a ladder may use it); only the link goes.
  db.prepare("UPDATE practice_bank SET source_id = NULL WHERE source_id = ?").run(id);
  db.prepare("DELETE FROM practice_sources WHERE id = ?").run(id);
  touchSettings(db, subject, clock);
  logEvent(db, "practice_setting_changed", { subject, setting: "link_removed", before: row.url }, clock);
}

export function saveLinkLine(db: StudyDb, subject: string, id: number, line: string, clock: Clock = systemClock): void {
  const r = db.prepare("UPDATE practice_sources SET line = ? WHERE id = ? AND subject_code = ? AND origin = 'user' AND kind = 'link' AND line <> ?").run(line, id, subject, line);
  if (Number(r.changes) === 0) return;
  touchSettings(db, subject, clock);
  logEvent(db, "practice_setting_changed", { subject, setting: "link_line", after: line }, clock);
}

/** Writes a plan's source into the subject's sources: the user's link it is, or a new row for a site the planner found. Its tick is the user's choice. */
export function saveSource(db: StudyDb, subject: string, source: PlanSource, ticked: boolean, clock: Clock = systemClock): number {
  const wanted = normalizeUrl(source.url);
  const existing = sourcesOf(db, subject).find((s) => normalizeUrl(s.url) === wanted);
  const checks = source.checksAnswers ? 1 : 0;
  if (existing !== undefined) {
    db.prepare("UPDATE practice_sources SET site = ?, title = ?, offers = ?, checks_answers = ?, account = ?, can_read = ?, ticked = ? WHERE id = ?").run(wanted, source.title, source.offers, checks, source.account, source.canRead, ticked ? 1 : 0, existing.id);
    return existing.id;
  }
  const r = db
    .prepare("INSERT INTO practice_sources (subject_code, origin, kind, site, url, title, offers, checks_answers, account, can_read, ticked, added_at) VALUES (?, 'found', 'link', ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(subject, wanted, source.url.trim(), source.title, source.offers, checks, source.account, source.canRead, ticked ? 1 : 0, timestamp(clock()));
  return Number(r.lastInsertRowid);
}

// ---- The problem bank ------------------------------------------------------------------------------------------------

export interface BankRow extends ProblemIdeas {
  id: number;
  subject: string;
  key: string;
  origin: "plan" | "ladder" | "file";
  sourceId: number | null;
  title: string;
  url: string | null;
  summary: string;
  difficulty: number | null;
  needsFigure: boolean;
  /** The problem's text, once it has been read or pasted (a problem of the user's files has it from the start); null while it is only a name and a link. */
  statement: string | null;
  /** The source's own solution, when it has one (P-9); null otherwise. */
  solution: string | null;
  /** Where a problem of the user's own file sits in it; null for a problem of a site. */
  fileRef: FileRef | null;
  /** A picture of the page that holds the problem's figure (a path under the study folder's `sources/practice/`); null when none is kept. */
  figureFile: string | null;
  brokenReason: string | null;
}

interface RawBank {
  id: number;
  subject_code: string;
  key: string;
  origin: "plan" | "ladder" | "file";
  source_id: number | null;
  title: string;
  url: string | null;
  summary: string;
  needs: string;
  practises: string;
  otherWays: string;
  beyond: string | null;
  difficulty: number | null;
  needs_figure: number;
  statement: string | null;
  solution: string | null;
  file_ref: string | null;
  figure_file: string | null;
  broken_reason: string | null;
}

const bankFromRaw = (r: RawBank): BankRow => ({
  id: r.id,
  subject: r.subject_code,
  key: r.key,
  origin: r.origin,
  sourceId: r.source_id,
  title: r.title,
  url: r.url,
  summary: r.summary,
  needs: JSON.parse(r.needs) as string[],
  practises: JSON.parse(r.practises) as string[],
  otherWays: JSON.parse(r.otherWays) as string[],
  beyond: r.beyond,
  difficulty: r.difficulty,
  needsFigure: r.needs_figure === 1,
  statement: r.statement,
  solution: r.solution,
  fileRef: r.file_ref === null ? null : (JSON.parse(r.file_ref) as FileRef),
  figureFile: r.figure_file,
  brokenReason: r.broken_reason,
});

function bankRows(db: StudyDb, subject: string, needsOnly: boolean) {
  // Start with the problem's few notes, then look each up by course and note id. Keep the course key order.
  const keys = (flag: "needed" | "practised" | "other_way") => `(
      SELECT json_group_array(c.key ORDER BY c.key) FROM practice_problem_notes n
      CROSS JOIN plan_concepts c ON c.note_id = n.note_id AND c.status <> 'dropped'
      WHERE n.problem_id = b.id AND n.${flag} AND c.subject_code = $subject)`;
  const columns = needsOnly ? "b.id" : `b.*, ${keys("practised")} AS practises, ${keys("other_way")} AS otherWays`;
  return db.prepare(`SELECT ${columns}, ${keys("needed")} AS needs
    FROM practice_bank b WHERE b.subject_code = $subject OR b.id IN (
      SELECT p.problem_id FROM practice_problem_sources p JOIN practice_sources s ON s.id = p.source_id
        LEFT JOIN practice_files f ON f.source_id = s.id WHERE COALESCE(f.subject_code, s.subject_code) = $subject
      UNION SELECT problem_id FROM practice_available_problems WHERE subject_code = $subject
      UNION SELECT p.problem_id FROM practice_problem_skills p JOIN practice_holds h ON h.entry_id = p.entry_id WHERE h.subject_code = $subject
    ) ORDER BY b.id`).all({ $subject: subject });
}

// Model calls use a short Library-wide key. The problem's skills and other
// prerequisites are independent of each course's concept keys.
export function bankOf(db: StudyDb, subject: string): BankRow[] {
  return (bankRows(db, subject, false) as unknown as RawBank[]).map(bankFromRaw);
}

/** The same problems in the course, without reading statements, solutions or file references. */
export function bankNeeds(db: StudyDb, subject: string): Map<number, string[]> {
  return new Map(bankRows(db, subject, true).map((r) => [Number(r.id), JSON.parse(String(r.needs)) as string[]]));
}

export function problemKeys(p: ProblemIdeas): string[] {
  return [...new Set([...p.needs, ...p.practises, ...p.otherWays])].sort();
}

export function freeProblemKey(db: StudyDb, wanted: string): string {
  const used = db.prepare("SELECT 1 FROM practice_bank WHERE key = ?");
  let key = wanted;
  for (let n = 2; used.get(key); n++) key = wanted + "-" + n;
  return key;
}

/** A bank description replaces this course's classifications. A ladder's outside item supplies only additional needs. */
export function linkProblem(db: StudyDb, id: number, subject: string, ideas: ProblemIdeas | Pick<ProblemIdeas, "needs">, sourceId: number | null): void {
  if (sourceId !== null) db.prepare("INSERT OR IGNORE INTO practice_problem_sources VALUES (?, ?)").run(id, sourceId);
  const bank = "practises" in ideas ? ideas : null;
  if (bank) {
    db.prepare("UPDATE practice_bank SET beyond = ? WHERE id = ?").run(bank.beyond, id);
    db.prepare(`DELETE FROM practice_problem_notes WHERE problem_id = ? AND EXISTS (
      SELECT 1 FROM plan_concepts c WHERE c.subject_code = ? AND c.note_id = practice_problem_notes.note_id AND c.status <> 'dropped'
    )`).run(id, subject);
  }
  const note = db.prepare(`INSERT INTO practice_problem_notes (problem_id, note_id, needed, practised, other_way)
    SELECT ?, note_id, ?, ?, ? FROM plan_concepts WHERE subject_code = ? AND key = ?
    ON CONFLICT(problem_id, note_id) DO UPDATE SET needed = 1, other_way = 0`);
  const skill = db.prepare("INSERT OR IGNORE INTO practice_problem_skills SELECT ?, entry_id FROM practice_holds WHERE subject_code = ? AND key = ?");
  for (const key of bank ? problemKeys(bank) : ideas.needs) {
    note.run(id, ideas.needs.includes(key) ? 1 : 0, bank?.practises.includes(key) ? 1 : 0, bank?.otherWays.includes(key) ? 1 : 0, subject, key);
    skill.run(id, subject, key);
  }
}

/** Files may be read before approval, when the course has notes but no skills. */
export function linkFileSkills(db: StudyDb, subject: string): void {
  db.prepare(`INSERT OR IGNORE INTO practice_problem_skills
    SELECT b.id, h.entry_id FROM practice_files f JOIN practice_bank b ON b.source_id = f.source_id
    JOIN practice_problem_notes n ON n.problem_id = b.id JOIN practice_entries e ON e.note_id = n.note_id
    JOIN practice_holds h ON h.entry_id = e.id AND h.subject_code = f.subject_code WHERE f.subject_code = ?`).run(subject);
}

export function saveBankProblem(db: StudyDb, subject: string, p: PlanBankProblem, sourceId: number | null, clock: Clock = systemClock): number {
  const address = normalizeUrl(p.url) ?? p.url;
  const existing = db.prepare("SELECT id FROM practice_bank WHERE address = ?").get(address);
  const id = existing ? Number(existing.id) : Number(db.prepare(
    `INSERT INTO practice_bank (subject_code, key, origin, source_id, title, url, address, summary, difficulty, needs_figure, added_at)
     VALUES (?, ?, 'plan', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(subject, freeProblemKey(db, p.key), sourceId, p.title, p.url, address, p.summary, p.difficulty, p.needsFigure ? 1 : 0, timestamp(clock())).lastInsertRowid);
  linkProblem(db, id, subject, p, sourceId);
  return id;
}

export function saveLadderProblem(db: StudyDb, subject: string, name: string, url: string, clock: Clock = systemClock): string {
  const address = normalizeUrl(url) ?? url;
  const known = db.prepare("SELECT key FROM practice_bank WHERE address = ?").get(address);
  const key = known ? String(known.key) : freeProblemKey(db, "outside-" + (Number(db.prepare("SELECT MAX(id) AS id FROM practice_bank").get()?.id) + 1));
  if (!known) db.prepare("INSERT INTO practice_bank (subject_code, key, origin, title, url, address, added_at) VALUES (?, ?, 'ladder', ?, ?, ?, ?)").run(subject, key, name, url, address, timestamp(clock()));
  const source = sourcesOf(db, subject).find((s) => s.ticked && hostOf(s.url) === hostOf(url));
  if (source) db.prepare("INSERT OR IGNORE INTO practice_problem_sources SELECT id, ? FROM practice_bank WHERE key = ?").run(source.id, key);
  return key;
}

export function problemId(db: StudyDb, spec: { bank: string | null; url: string | null }): number | null {
  const row = spec.bank ? db.prepare("SELECT id FROM practice_bank WHERE key = ?").get(spec.bank)
    : spec.url ? db.prepare("SELECT id FROM practice_bank WHERE address = ?").get(normalizeUrl(spec.url) ?? spec.url) : null;
  return row ? Number(row.id) : null;
}

/** Prepare the permission check once when choosing problems for a list of skills. */
export function problemAccess(db: StudyDb) {
  const check = db.prepare(`SELECT 1 FROM practice_available_problems WHERE problem_id = ? AND subject_code IN
      (SELECT subject_code FROM practice_placements WHERE entry_id = ? AND active
       UNION SELECT subject_code FROM practice_entries WHERE id = ?)`);
  return (entry: EntryRow, id: number): boolean => !!check.get(id, entry.id, entry.id);
}

/** A tick in any active course holding the skill makes the source available. */
export function problemAllowed(db: StudyDb, entry: EntryRow, id: number): boolean {
  return problemAccess(db)(entry, id);
}

export function bankRowOf(db: StudyDb, subject: string, spec: { bank: string | null; url: string | null }, itemUrl: string | null): BankRow | null {
  const id = problemId(db, { bank: spec.bank, url: itemUrl ?? spec.url });
  return id === null ? null : bankOf(db, subject).find((b) => b.id === id) ?? null;
}

/** Keeps a statement the user pasted on the bank problem, so the same problem is never asked for twice (P-15). */
export function setBankStatement(db: StudyDb, id: number, statement: string): void {
  db.prepare("UPDATE practice_bank SET statement = ? WHERE id = ?").run(statement, id);
}

/** Marks a bank problem broken with the user's reason (PD-24): the item writer and every later section call are given it, and never pick it. */
export function markProblemBroken(db: StudyDb, id: number, reason: string, clock: Clock = systemClock): void {
  db.prepare("UPDATE practice_bank SET broken_reason = ?, broken_at = ? WHERE id = ?").run(reason, timestamp(clock()), id);
}

/**
 * Marks the bank problem or outside link an item came from broken (PD-24), so the item writer and every later section call are given it and
 * never pick it. An outside link not yet in the bank is saved there first. An item the app wrote from nothing has no source to mark.
 */
export function markSourceBroken(db: StudyDb, subject: string, spec: { origin: string; bank: string | null; url: string | null; name?: string | null }, item: { url: string | null; name?: string | null }, reason: string, clock: Clock = systemClock): void {
  const row = bankRowOf(db, subject, spec, item.url);
  const key = row !== null ? null : spec.origin === "outside" && spec.url !== null ? saveLadderProblem(db, subject, spec.name ?? item.name ?? spec.url, spec.url, clock) : null;
  const target = row ?? (key === null ? null : bankRowOf(db, subject, { bank: key, url: null }, null));
  if (target !== null) markProblemBroken(db, target.id, reason, clock);
}

/** The problems, and the whole links, the user marked broken (PD-24); the item writer and every section call are given the list. */
export function brokenOf(db: StudyDb, subject: string): { problems: { key: string; title: string; url: string | null; reason: string }[]; links: { url: string; reason: string }[] } {
  return {
    problems: bankOf(db, subject).flatMap((b) => (b.brokenReason === null ? [] : [{ key: b.key, title: b.title, url: b.url, reason: b.brokenReason }])),
    links: sourcesOf(db, subject).flatMap((s) => (s.brokenReason === null ? [] : [{ url: s.url, reason: s.brokenReason }])),
  };
}

// ---- Entries and their ladders ------------------------------------------------------------------------------------

/** After an entry is sent back down the ladder (or after a miss), the rungs up to `upTo` each need two clean passes (PD-11): the passes so far, by rung. */
export interface TwoPass {
  upTo: number;
  passes: Record<string, number>;
}

export interface EntryRow {
  id: number;
  task: string | null;
  target: number | null;
  active: boolean;
  climbAfter: number;
  ladderRevision: number;
  createdAt: string;
  kind: "skill" | "capstone" | "rehearsal";
  subject: string | null;
  section: string | null;
  key: string;
  conceptKey: string | null;
  noteId: string | null;
  title: string;
  position: number;
  recipe: Recipe | null;
  recipeNotice: boolean;
  needs: string[];
  phase: "new" | "climbing" | "mastered";
  rung: number;
  /** The study day the entry joined the New list; null while it has not (a skill whose concept is not started, a capstone whose skills are not mastered). */
  joinedNewDay: string | null;
  /** The rungs that still need two clean passes each, and the passes so far (PD-11); null when none does. */
  twoPass: TwoPass | null;
  /** A mastered entry's FSRS state, separate from Review's (PD-21). */
  memory: ConceptMemory | null;
  masteredDay: string | null;
  /** The rung an entry sent back down the ladder went back to (PD-21), and when; null when it never was. */
  backToRung: number | null;
  backAt: string | null;
  /** The rung the ladder planner suggested the entry starts on, and its reason to the user; null for an entry planned before starts were. */
  startPlanned: number | null;
  startReason: string | null;
  /** The rung the user chose to start on instead; null when they kept the suggestion. */
  startChosen: number | null;
}

interface RawEntry {
  id: number;
  task: string | null;
  target: number | null;
  active: number;
  climb_after: number;
  ladder_revision: number;
  created_at: string;
  kind: EntryRow["kind"];
  subject_code: string | null;
  section: string | null;
  key: string;
  concept_key: string | null;
  note_id: string | null;
  title: string;
  position: number;
  recipe: string | null;
  recipe_notice: number;
  needs: string;
  phase: EntryRow["phase"];
  rung: number;
  joined_new_day: string | null;
  two_pass: string | null;
  fsrs: string | null;
  mastered_day: string | null;
  back_to_rung: number | null;
  back_at: string | null;
  start_planned: number | null;
  start_reason: string | null;
  start_chosen: number | null;
}

const entryFromRaw = (r: RawEntry): EntryRow => ({
  id: r.id,
  task: r.task,
  target: r.target,
  active: r.active === 1,
  climbAfter: r.climb_after,
  ladderRevision: r.ladder_revision,
  createdAt: r.created_at,
  kind: r.kind,
  subject: r.subject_code,
  section: r.section,
  key: r.key,
  conceptKey: r.concept_key,
  noteId: r.note_id,
  title: r.title,
  position: r.position,
  recipe: r.recipe === null ? null : (JSON.parse(r.recipe) as Recipe),
  recipeNotice: r.recipe_notice === 1,
  needs: JSON.parse(r.needs) as string[],
  phase: r.phase,
  rung: r.rung,
  joinedNewDay: r.joined_new_day,
  twoPass: r.two_pass === null ? null : (JSON.parse(r.two_pass) as TwoPass),
  memory: r.fsrs === null ? null : (JSON.parse(r.fsrs) as ConceptMemory),
  masteredDay: r.mastered_day,
  backToRung: r.back_to_rung,
  backAt: r.back_at,
  startPlanned: r.start_planned ?? null,
  startReason: r.start_reason ?? null,
  startChosen: r.start_chosen ?? null,
});

// A course reads its placement. By id, prefer the earliest active holder for
// course context. The skill survives even when its last hold goes. A capstone
// rests once none of the skills it needs is practised in its course any more.
function readEntries(db: StudyDb, filter: string, ...values: (string | number)[]): EntryRow[] {
  const rows = db.prepare(`SELECT e.*, h.subject_code AS course, h.key AS concept, h.section AS chapter,
    h.position AS placement, h.target, CASE WHEN e.kind = 'skill' THEN COALESCE(h.active, 0)
    ELSE NOT EXISTS (SELECT 1 FROM practice_inactive WHERE subject_code = e.subject_code)
      AND (e.kind <> 'capstone' OR e.needs = '[]' OR EXISTS (SELECT 1 FROM json_each(e.needs) n JOIN practice_placements p
        ON p.subject_code = e.subject_code AND p.key = n.value WHERE p.active)) END AS enabled
    FROM practice_entries e LEFT JOIN practice_placements h ON h.entry_id = e.id
    WHERE ${filter} ORDER BY enabled DESC, h.held, e.id`).all(...values);
  return rows.map((r) => entryFromRaw({ ...r, active: r.enabled, ...(r.concept == null ? {} : {
    subject_code: r.course, key: r.concept, concept_key: r.concept, section: r.chapter, position: r.placement,
  }) } as unknown as RawEntry));
}

export function entriesOf(db: StudyDb, subject: string): EntryRow[] {
  return readEntries(db, "COALESCE(h.subject_code, e.subject_code) = ?", subject).sort((a, b) => a.position - b.position || a.id - b.id);
}

export function entryById(db: StudyDb, id: number): EntryRow | null {
  return readEntries(db, "e.id = ?", id)[0] ?? null;
}

export interface PracticeWork extends EntryRow {
  courses: EntryRow[];
}

export function allEntries(db: StudyDb, includeInactive = false): PracticeWork[] {
  const work = new Map<number, PracticeWork>();
  for (const e of readEntries(db, "e.kind <> 'rehearsal'")) {
    if (!includeInactive && !e.active) continue;
    const skill = work.get(e.id);
    if (skill) skill.courses.push(e);
    else work.set(e.id, { ...e, courses: e.subject === null ? [] : [e] });
  }
  return [...work.values()].sort((a, b) => (a.subject ?? "").localeCompare(b.subject ?? "") || a.position - b.position || a.id - b.id);
}

export function reached(entry: EntryRow): boolean {
  return entry.target === null ? entry.phase === "mastered"
    : entry.rung > entry.target || entry.phase === "mastered" && entry.rung === entry.target;
}

export function checkingHolders(db: StudyDb, entry: EntryRow): string[] {
  if (entry.kind !== "skill") return entry.subject ? [entry.subject] : [];
  return db.prepare("SELECT subject_code FROM practice_holds WHERE entry_id = ? ORDER BY rowid").all(entry.id).map((r) => String(r.subject_code));
}

export function courseNames(entry: PracticeWork, names: ReadonlyMap<string, string>): string {
  return entry.courses.map((c) => names.get(c.subject ?? "") ?? c.subject).join(", ");
}

/** Resolve a capstone's course-local needs even when another course's key names the work. */
export function workByKey(entries: readonly PracticeWork[]): (subject: string | null, key: string) => PracticeWork | undefined {
  const byKey = new Map<string, PracticeWork>();
  for (const e of entries) for (const c of e.courses) byKey.set(`${c.subject}\u0000${c.key}`, { ...c, courses: e.courses });
  return (subject, key) => byKey.get(`${subject}\u0000${key}`);
}

/** One thing a capstone needs: a skill the course practises, or an idea it no longer takes to Apply. */
export interface CapstoneNeed {
  key: string;
  title: string;
  /** The skill, while the course practises it. */
  skill: PracticeWork | null;
  /** True once the capstone no longer waits for it: the skill has passed the course's target, or the idea has been learned. */
  met: boolean;
}

/**
 * What a capstone needs, read once for a list of them. A problem may ask for an idea below Apply once it has been learned (`readyNotes`), so a
 * skill whose concept was lowered holds the capstone up only until then, and one whose concept was dropped not at all.
 */
export function capstoneNeeds(db: StudyDb, entries: readonly PracticeWork[]): (capstone: Pick<EntryRow, "subject" | "needs">) => CapstoneNeed[] {
  const byKey = workByKey(entries);
  let started: Set<string> | undefined;
  return ({ subject, needs }) =>
    needs.flatMap((key): CapstoneNeed[] => {
      const skill = byKey(subject, key);
      if (skill !== undefined) return [{ key, title: skill.title, skill, met: reached(skill) }];
      const concept = subject === null ? null : conceptRow(db, subject, key);
      if (concept === null || concept.status === "dropped") return [];
      started ??= startedNotes(db);
      return [{ key, title: concept.title, skill: null, met: started.has(concept.noteId) }];
    });
}

/** What the rules change on an entry: its phase, rung, FSRS state and the days that go with them. */
export interface EntryPatch {
  phase?: EntryRow["phase"];
  rung?: number;
  memory?: ConceptMemory | null;
  masteredDay?: string | null;
  joinedNewDay?: string;
  twoPass?: TwoPass | null;
  backToRung?: number | null;
  backAt?: string | null;
}

export function patchEntry(db: StudyDb, id: number, patch: EntryPatch): void {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const add = (column: string, value: string | number | null): void => void (sets.push(`${column} = ?`), values.push(value));
  if (patch.phase !== undefined) add("phase", patch.phase);
  if (patch.rung !== undefined) add("rung", patch.rung);
  if (patch.memory !== undefined) add("fsrs", patch.memory === null ? null : JSON.stringify(patch.memory));
  if (patch.masteredDay !== undefined) add("mastered_day", patch.masteredDay);
  if (patch.joinedNewDay !== undefined) add("joined_new_day", patch.joinedNewDay);
  if (patch.twoPass !== undefined) add("two_pass", patch.twoPass === null ? null : JSON.stringify(patch.twoPass));
  if (patch.backToRung !== undefined) add("back_to_rung", patch.backToRung);
  if (patch.backAt !== undefined) add("back_at", patch.backAt);
  if (sets.length === 0) return;
  db.prepare(`UPDATE practice_entries SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
}

export function entryByKey(db: StudyDb, subject: string, key: string): EntryRow | null {
  return readEntries(db, "COALESCE(h.subject_code, e.subject_code) = ? AND COALESCE(h.key, e.key) = ?", subject, key)[0] ?? null;
}

export interface NewEntry {
  kind: "skill" | "capstone";
  subject: string;
  section: string;
  key: string;
  conceptKey: string | null;
  noteId: string | null;
  title: string;
  position: number;
  recipe: Recipe | null;
  recipeNotice?: boolean;
  needs?: string[];
  task?: string;
}

export const taskName = (name: string): string => name.trim().replace(/\s+/gu, " ");

export function holdSkill(db: StudyDb, id: number, e: Pick<NewEntry, "subject" | "key" | "section" | "position">, target: number | null): void {
  db.prepare(`INSERT INTO practice_holds (subject_code, key, entry_id, section, position, target) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(subject_code, key) DO UPDATE SET entry_id = excluded.entry_id, section = excluded.section,
    position = excluded.position, target = excluded.target`).run(e.subject, e.key, id, e.section, e.position, target);
}

export function insertEntry(db: StudyDb, e: NewEntry, clock: Clock = systemClock): number {
  const skill = e.kind === "skill";
  // A concept added by a refine waits for the section planner to name its task.
  const task = skill && !(e.recipeNotice && !e.recipe) ? taskName(e.task ?? e.title) : null;
  const existing = task ? db.prepare("SELECT id FROM practice_entries WHERE note_id = ? AND task = ? COLLATE NOCASE").get(e.noteId, task) : null;
  const id = existing ? Number(existing.id) : Number(db.prepare(
    `INSERT INTO practice_entries (kind, subject_code, section, key, note_id, title, position, recipe, recipe_notice, needs, created_at, task)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(e.kind, skill ? null : e.subject, skill ? null : e.section, e.key, e.noteId, e.title, skill ? 0 : e.position,
    e.recipe === null ? null : JSON.stringify(e.recipe), e.recipeNotice ? 1 : 0, JSON.stringify(e.needs ?? []), timestamp(clock()), task).lastInsertRowid);
  if (skill) holdSkill(db, id, e, existing ? fullLadder(db, id).length || null : null);
  return id;
}

export function setEntryRecipe(db: StudyDb, entryId: number, recipe: Recipe, notice: boolean): void {
  db.prepare(`UPDATE practice_entries SET recipe = ?, recipe_notice = ?,
    ladder_revision = ladder_revision + (json_extract(recipe, '$.codeLanguage') IS NOT ?) WHERE id = ?`)
    .run(JSON.stringify(recipe), notice ? 1 : 0, recipe.codeLanguage, entryId);
}

export function clearRecipeNotice(db: StudyDb, entryId: number): void {
  db.prepare("UPDATE practice_entries SET recipe_notice = 0 WHERE id = ?").run(entryId);
}

export interface RungRow {
  entryId: number;
  number: number;
  kind: RungSpec["kind"];
  items: RungSpec["items"];
  callId: number | null;
}

/** All the ladders as rungsOf shows them, with one read of the active courses' targets. */
export function activeLadders(db: StudyDb): Map<number, RungRow[]> {
  const rows = db.prepare(`SELECT entry_id, number, kind, items, call_id FROM practice_rungs
    LEFT JOIN practice_tops USING(entry_id) WHERE COALESCE(active, 1) AND number <= COALESCE(top, number)
    ORDER BY entry_id, number`).all() as { entry_id: number; number: number; kind: RungRow["kind"]; items: string; call_id: number | null }[];
  const byEntry = new Map<number, RungRow[]>();
  for (const r of rows) {
    const list = byEntry.get(r.entry_id) ?? [];
    list.push({ entryId: r.entry_id, number: r.number, kind: r.kind, items: JSON.parse(r.items) as RungRow["items"], callId: r.call_id });
    byEntry.set(r.entry_id, list);
  }
  return byEntry;
}

export function rungsOf(db: StudyDb, entryId: number): RungRow[] {
  const demand = db.prepare("SELECT top, active FROM practice_tops WHERE entry_id = ?").get(entryId);
  if (demand?.active === 0) return [];
  return fullLadder(db, entryId).slice(0, demand?.top == null ? undefined : Number(demand.top));
}

/** Retain higher rungs for a course that resumes and for planning a further extension. */
export function fullLadder(db: StudyDb, entryId: number): RungRow[] {
  const rows = db.prepare("SELECT * FROM practice_rungs WHERE entry_id = ? ORDER BY number").all(entryId) as { entry_id: number; number: number; kind: RungSpec["kind"]; items: string; call_id: number | null }[];
  return rows.map((r) => ({ entryId: r.entry_id, number: r.number, kind: r.kind, items: JSON.parse(r.items) as RungSpec["items"], callId: r.call_id }));
}

/** Replaces an entry's ladder with the rungs one section call planned. */
export function replaceRungs(db: StudyDb, entryId: number, rungs: readonly RungSpec[], callId: number | null, clock: Clock = systemClock): void {
  db.prepare("UPDATE practice_entries SET ladder_revision = ladder_revision + 1 WHERE id = ?").run(entryId);
  db.prepare("DELETE FROM practice_rungs WHERE entry_id = ?").run(entryId);
  db.prepare(`UPDATE practice_holds SET target = ? WHERE entry_id = ?
    AND (target IS NULL OR (SELECT COUNT(*) FROM practice_holds WHERE entry_id = ?) = 1)`).run(rungs.length || null, entryId, entryId);
  appendRungs(db, entryId, rungs, callId, clock);
}

export function appendRungs(db: StudyDb, entryId: number, rungs: readonly RungSpec[], callId: number | null, clock: Clock): void {
  const insert = db.prepare("INSERT INTO practice_rungs (entry_id, number, kind, items, call_id, planned_at) VALUES (?, ?, ?, ?, ?, ?)");
  const now = timestamp(clock());
  const entry = entryById(db, entryId);
  for (const r of rungs) {
    insert.run(entryId, r.number, r.kind, JSON.stringify(r.items), callId, now);
    for (const spec of r.items) {
      const id = problemId(db, spec);
      if (id !== null && entry?.kind === "skill") {
        db.prepare("INSERT OR IGNORE INTO practice_problem_skills VALUES (?, ?)").run(id, entryId);
        // A ladder can use an alternative method. Placement alone never makes that method necessary.
        if (entry.noteId) db.prepare("INSERT OR IGNORE INTO practice_problem_notes (problem_id, note_id, needed, practised, other_way) VALUES (?, ?, 0, 1, 0)").run(id, entry.noteId);
      }
    }
  }
}

export function deleteRungs(db: StudyDb, entryId: number): void {
  db.prepare("DELETE FROM practice_rungs WHERE entry_id = ?").run(entryId);
}

/** Saves the start the ladder planner suggested for a new ladder; a start the user chose for the old ladder no longer fits, so it goes. */
export function setPlannedStart(db: StudyDb, entryId: number, rung: number | null, reason: string | null): void {
  db.prepare("UPDATE practice_entries SET start_planned = ?, start_reason = ?, start_chosen = NULL WHERE id = ?").run(rung, reason, entryId);
}

/** Saves the rung the user chose to start on; null goes back to the suggestion. */
export function setChosenStart(db: StudyDb, entryId: number, rung: number | null): void {
  db.prepare("UPDATE practice_entries SET start_chosen = ? WHERE id = ?").run(rung, entryId);
}

// ---- A section's ladders --------------------------------------------------------------------------------------------------

export type SectionRunStatus = "waiting" | "planning" | "planned" | "failed";

export interface SectionRun {
  subject: string;
  section: string;
  status: SectionRunStatus;
  note: string | null;
  holdUntil: string | null;
  callId: number | null;
  updatedAt: string;
}

interface RawSection {
  subject_code: string;
  section: string;
  status: SectionRunStatus;
  note: string | null;
  hold_until: string | null;
  call_id: number | null;
  updated_at: string;
}

const sectionFromRaw = (r: RawSection): SectionRun => ({ subject: r.subject_code, section: r.section, status: r.status, note: r.note, holdUntil: r.hold_until, callId: r.call_id, updatedAt: r.updated_at });

export function sectionRuns(db: StudyDb, subject?: string): SectionRun[] {
  const rows = subject === undefined ? db.prepare("SELECT * FROM practice_sections ORDER BY updated_at, rowid").all() : db.prepare("SELECT * FROM practice_sections WHERE subject_code = ? ORDER BY updated_at, rowid").all(subject);
  return (rows as unknown as RawSection[]).map(sectionFromRaw);
}

export function sectionRun(db: StudyDb, subject: string, section: string): SectionRun | null {
  const r = db.prepare("SELECT * FROM practice_sections WHERE subject_code = ? AND section = ?").get(subject, section) as RawSection | undefined;
  return r === undefined ? null : sectionFromRaw(r);
}

export function saveSectionRun(db: StudyDb, subject: string, section: string, patch: { status: SectionRunStatus; note?: string | null; holdUntil?: string | null; callId?: number | null }, clock: Clock = systemClock): void {
  const now = timestamp(clock());
  db.prepare(
    `INSERT INTO practice_sections (subject_code, section, status, note, hold_until, call_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (subject_code, section) DO UPDATE SET status = excluded.status, note = excluded.note, hold_until = excluded.hold_until,
       call_id = COALESCE(excluded.call_id, practice_sections.call_id), updated_at = excluded.updated_at`,
  ).run(subject, section, patch.status, patch.note ?? null, patch.holdUntil ?? null, patch.callId ?? null, now);
}

/** Takes every section that waits in the background out of the queue; it then shows as not planned, with Plan it now. */
export function dropWaitingSections(db: StudyDb): number {
  return Number(db.prepare("DELETE FROM practice_sections WHERE status = 'waiting'").run().changes);
}

// ---- The course's concepts, as Practice reads them --------------------------------------------------------------------------

// The sections of a course are read through librarian/sections.ts, which Review's goal scopes use too.
export { OTHER_SECTION, sectionOfConcepts };

export interface CourseConcept extends ConceptRow {
  section: string;
}

/** A course's concepts that are still part of it (not dropped), in teaching order, each with its section. */
export function courseConcepts(db: StudyDb, subject: string): CourseConcept[] {
  const sections = sectionOfConcepts(db, subject);
  return conceptRows(db, subject)
    .filter((c) => c.status !== "dropped")
    .map((c) => ({ ...c, section: sections.get(c.key) ?? OTHER_SECTION }));
}

/** The course's Apply concepts: the skills Practice plans for (PD-8). */
export function applyConcepts(db: StudyDb, subject: string): CourseConcept[] {
  return courseConcepts(db, subject).filter((c) => c.depth === "Apply");
}

/** The ids of the notes the user has started. */
export function startedNotes(db: StudyDb): Set<string> {
  return new Set((db.prepare("SELECT note_id FROM concept_starts").all() as { note_id: string }[]).map((r) => r.note_id));
}

/**
 * When a course's skill opens for Practice: the study day, or null while it waits for its concept's start or for the lesson that takes it
 * to Apply (`skillOpenDay`). Loaded once; the same test decides when a skill joins New, which skills a mixed problem may use, and whether a
 * dated schedule still waits for a lesson.
 */
export function skillOpening(db: StudyDb, only?: string): (subject: string, noteId: string) => string | null {
  const starts = startsOf(db, only);
  const taught = deepestTaught(db, only);
  return (_subject, noteId) => skillOpenDay(starts.get(noteId), taught.get(noteId));
}

/**
 * The notes of a course's concepts a problem may ask the user to use: a skill's (an Apply concept's) once it has opened, any other
 * concept's once it is started.
 */
export function readyNotes(db: StudyDb, subject: string, concepts: Pick<CourseConcept, "noteId" | "depth">[] = courseConcepts(db, subject), opening = skillOpening(db)): Set<string> {
  const started = startedNotes(db);
  return new Set(concepts.filter((c) => (c.depth === "Apply" ? opening(subject, c.noteId) !== null : started.has(c.noteId))).map((c) => c.noteId));
}
