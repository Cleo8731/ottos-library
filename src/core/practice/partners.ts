// What a Practice problem needs from the course's other skills (the user, 2026-12-16: a problem asks only for what the learner was
// taught). The bank lists a fixed problem's needs. The ladder planner names those of an outside or written problem.
// Learned is `readyNotes`: a skill once it has opened (taught at Apply), any other concept once it is started.
// On a mixed rung, where the other skill is the point, an entry whose next problem needs a concept the user has not learned waits:
// nothing is written, so there is no miss, no substitute and no mastery, and the writer's queue looks again when a concept is started.
// On any other rung such a problem is replaced by one the app writes on the same idea (ladder.ts), so the skill's
// climb never stalls on a later concept.
import type { StudyDb } from "../db.ts";
import { conceptPlaces, type ConceptPlace } from "../librarian/sections.ts";
import type { ItemSpec } from "../../shared/practice.ts";
import { attemptsOf, itemsOfEntry, type ItemRow } from "./items.ts";
import { bankGivenElsewhere, type Reservation } from "./exposure.ts";
import { missedItemAwaitingVariant, nextItemPlan, workingRung, type ItemPlan } from "./ladder.ts";
import { problemId, problemAccess, bankNeeds, readyNotes, rungsOf, skillOpening, type EntryRow, type RungRow } from "./store.ts";

export interface Skill {
  key: string;
  title: string;
}

/** The skills before this one in teaching order (the course's Apply concepts), learned or not. */
function earlierSkills(concepts: ReadonlyMap<string, ConceptPlace>, entry: EntryRow): ConceptPlace[] {
  const own = concepts.get(entry.conceptKey ?? "");
  return [...concepts.values()].filter((c) => c.depth === "Apply" && c.key !== entry.conceptKey && (own === undefined || c.position < own.position));
}

/** Offer learned earlier skills and any learned concepts this mixed rung specifically calls for, even if taught later. */
export function partnerSkills(db: StudyDb, entry: EntryRow): Skill[] {
  if (entry.kind !== "skill" || entry.subject === null) return [];
  const checks = partnerChecks(db);
  const { concepts, ready } = checks.course(entry.subject);
  const rungs = rungsOf(db, entry.id);
  const number = workingRung(entry, rungs);
  const mixed = rungs.find((r) => r.number === number && r.kind === "mixed");
  const offered = new Set(earlierSkills(concepts, entry));
  for (const item of mixed?.items ?? []) for (const key of checks.needs(entry, item)) {
    const concept = concepts.get(key);
    if (concept) offered.add(concept);
  }
  return [...offered]
    .filter((c) => ready.has(c.noteId))
    .map((c) => ({ key: c.key, title: c.title }));
}

/** Share the bank and course lookups within one read of the lists. */
export function partnerChecks(db: StudyDb) {
  const banks = new Map<string, Map<number, string[]>>();
  const courses = new Map<string, { concepts: Map<string, ConceptPlace>; ready: Set<string> }>();
  let opening: ReturnType<typeof skillOpening> | undefined;
  function needs(entry: EntryRow, spec: ItemSpec): string[] {
    const subject = entry.subject ?? "";
    const id = spec.origin === "written" ? null : problemId(db, spec);
    if (id !== null && !banks.has(subject)) banks.set(subject, bankNeeds(db, subject));
    const keys = id === null ? undefined : banks.get(subject)?.get(id);
    const recorded = keys?.length ? keys : spec.origin === "bank" ? [] : spec.alsoUses ?? [];
    return [...new Set(recorded)].filter((k) => k !== entry.conceptKey);
  }
  function course(subject: string) {
    const saved = courses.get(subject);
    if (saved) return saved;
    const rows = conceptPlaces(db, subject).filter((c) => c.status !== "dropped");
    opening ??= skillOpening(db);
    const result = { concepts: new Map(rows.map((c) => [c.key, c])), ready: readyNotes(db, subject, rows, opening) };
    courses.set(subject, result);
    return result;
  }
  let access: ReturnType<typeof problemAccess> | undefined;
  function allowed(entry: EntryRow, id: number): boolean {
    access ??= problemAccess(db);
    return access(entry, id);
  }
  return { needs, course, allowed };
}

/** The titles of the course concepts among `keys` the user has not learned; a key that is not a concept of the course is left out. */
function unlearnedTitles(concepts: ReadonlyMap<string, ConceptPlace>, ready: ReadonlySet<string>, keys: readonly string[]): string[] {
  return keys.flatMap((k) => {
    const c = concepts.get(k);
    return c === undefined || ready.has(c.noteId) ? [] : [c.title];
  });
}

/** Whether the planned problem needs another concept the learner has yet to learn. */
export function unlearnedNeeds(db: StudyDb, entry: EntryRow, checks = partnerChecks(db)): (spec: ItemSpec) => boolean {
  const subject = entry.subject;
  if (entry.kind === "rehearsal" || subject === null) return () => false;
  return (spec) => {
    const needs = checks.needs(entry, spec);
    if (needs.length === 0) return false;
    const { concepts, ready } = checks.course(subject);
    return unlearnedTitles(concepts, ready, needs).length > 0;
  };
}

/** The entry's next place on its ladder, as the writer's queue and the Practice page both read it. */
export function nextPlanOf(db: StudyDb, entry: EntryRow, claim?: Reservation, rungs = rungsOf(db, entry.id), checks = partnerChecks(db)): ItemPlan | null {
  const items = itemsOfEntry(db, entry.id).filter((i) => i.ladderRevision === entry.ladderRevision);
  if (entry.phase === "climbing" && entry.rung > rungs.length) return null;
  const missed = items.length === 0 ? null : missedItemAwaitingVariant(entry, rungs, items, attemptsOf(db, entry.id));
  const plan = nextItemPlan(entry, rungs, items, missed, (spec) => bankGivenElsewhere(db, entry, spec, claim), unlearnedNeeds(db, entry, checks));
  if (!plan) return null;
  const id = problemId(db, { bank: plan.spec.bank ?? plan.spec.modelledOn, url: plan.spec.url });
  if (id === null || checks.allowed(entry, id)) return plan;
  const workspace = entry.recipe?.workspaces.find((w) => w !== "outside_site") ?? "text_box";
  return { ...plan, spec: { ...plan.spec, origin: "written", bank: null, url: null, name: null, modelledOn: null,
    like: plan.spec.like ?? plan.spec.insight, workspace, checks: workspace === plan.spec.workspace ? plan.spec.checks : ["judge"] } };
}

/** Prefer the needs of the actual problem when the writer chose the other skills. */
export function recordedNeeds(db: StudyDb, entry: EntryRow, item: ItemRow): string[] {
  return item.content.alsoUses ?? partnerChecks(db).needs(entry, item.spec);
}

/** "“Matrix addition”", "“A” and “B”", "“A”, “B” and “C”". */
function titlesText(titles: readonly string[]): string {
  const quoted = titles.map((t) => `“${t}”`);
  return quoted.length <= 1 ? (quoted[0] ?? "") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1) ?? ""}`;
}

/**
 * Why the item the plan names waits for a concept the user has not learned, in plain words for the row's tooltip; null when it does not
 * wait. Every named need must be learned. With none named, a mixed problem the app writes waits for any earlier skill if there
 * is one. A variant keeps the skills of the item it varies.
 */
export function waitsForSkill(db: StudyDb, entry: EntryRow, plan: ItemPlan | null, rungs?: RungRow[], checks = partnerChecks(db)): string | null {
  if (plan === null || entry.kind === "rehearsal" || entry.subject === null || plan.kind === "variant") return null;
  const rung = (rungs ?? rungsOf(db, entry.id)).find((r) => r.number === plan.rung);
  if (rung?.kind !== "mixed") return null;
  const { concepts, ready } = checks.course(entry.subject);
  // A repeat can be rewritten from a bank problem. Its mixed rung still calls for the same combination.
  const needs = checks.needs(entry, rung.items[plan.slot - 1] ?? plan.spec);
  const missing = unlearnedTitles(concepts, ready, needs);
  if (missing.length > 0) {
    return `Its next problem also uses ${titlesText(missing)}. It opens once you learn ${missing.length === 1 ? "that concept" : "those concepts"}.`;
  }
  if (plan.spec.origin !== "written" || needs.length || entry.kind !== "skill") return null;
  const earlier = earlierSkills(concepts, entry);
  if (earlier.length === 0 || earlier.some((c) => ready.has(c.noteId))) return null;
  return "Its next problem mixes this skill with one that comes earlier in the course, and you have not learned any of those yet. It opens once you learn one.";
}
