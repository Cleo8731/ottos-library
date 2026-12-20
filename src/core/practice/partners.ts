// What a Practice problem needs from the course's other skills (the user, 2026-12-16: a problem asks only for what the learner was
// taught). A mixed problem the app writes draws on earlier skills the user has learned, and names the ones its answer needs. A problem
// the app does not write (a bank problem, or one on an outside site) needs the concepts the bank or the planner recorded for it.
// Learned is `readyNotes`: a skill once it has opened (taught at Apply), any other concept once it is started.
// On a mixed rung, where the other skill is the point, an entry whose next problem needs a concept the user has not learned waits:
// nothing is written, so there is no miss, no substitute and no mastery, and the writer's queue looks again when a concept is started.
// On any other rung such a bank or outside problem is replaced by one the app writes on the same idea (ladder.ts), so the skill's
// climb never stalls on a later concept.
import type { StudyDb } from "../db.ts";
import type { ItemSpec } from "../../shared/practice.ts";
import { attemptsOf, itemsOfEntry, type ItemRow } from "./items.ts";
import { bankGivenElsewhere, type Reservation } from "./exposure.ts";
import { missedItemAwaitingVariant, nextItemPlan, type ItemPlan } from "./ladder.ts";
import { problemId, problemAllowed, bankRowOf, courseConcepts, readyNotes, rungsOf, type CourseConcept, type EntryRow } from "./store.ts";

export interface Skill {
  key: string;
  title: string;
}

/** The course's concepts by key, those that are still part of it. */
function conceptsByKey(db: StudyDb, subject: string): Map<string, CourseConcept> {
  return new Map(courseConcepts(db, subject).map((c) => [c.key, c]));
}

/** The skills before this one in teaching order (the course's Apply concepts), learned or not. */
function earlierSkills(concepts: ReadonlyMap<string, CourseConcept>, entry: EntryRow): CourseConcept[] {
  const own = concepts.get(entry.conceptKey ?? "");
  return [...concepts.values()].filter((c) => c.depth === "Apply" && c.key !== entry.conceptKey && (own === undefined || c.position < own.position));
}

/** The skills a mixed problem the app writes for this entry may draw on: the earlier skills the user has learned. */
export function partnerSkills(db: StudyDb, entry: EntryRow): Skill[] {
  if (entry.kind !== "skill" || entry.subject === null) return [];
  const ready = readyNotes(db, entry.subject);
  return earlierSkills(conceptsByKey(db, entry.subject), entry)
    .filter((c) => ready.has(c.noteId))
    .map((c) => ({ key: c.key, title: c.title }));
}

/**
 * The other concepts a problem the app does not write needs, by key: a bank problem's recorded concepts, or the planner's alsoUses for an
 * outside problem, without the entry's own.
 */
function fixedProblemNeeds(db: StudyDb, entry: EntryRow, spec: ItemSpec): string[] {
  if (spec.origin === "written") return [];
  const keys = bankRowOf(db, entry.subject ?? "", spec, null)?.skills;
  const recorded = keys?.length ? keys : spec.alsoUses ?? [];
  return [...new Set(recorded)].filter((k) => k !== entry.conceptKey);
}

/** The titles of the course concepts among `keys` the user has not learned; a key that is not a concept of the course is left out. */
function unlearnedTitles(concepts: ReadonlyMap<string, CourseConcept>, ready: ReadonlySet<string>, keys: readonly string[]): string[] {
  return keys.flatMap((k) => {
    const c = concepts.get(k);
    return c === undefined || ready.has(c.noteId) ? [] : [c.title];
  });
}

/** Whether a bank or outside problem also needs a concept the user has not learned, for `nextItemPlan`. */
export function unlearnedNeeds(db: StudyDb, entry: EntryRow): (spec: ItemSpec) => boolean {
  if (entry.kind !== "skill" || entry.subject === null) return () => false;
  const concepts = conceptsByKey(db, entry.subject);
  const ready = readyNotes(db, entry.subject);
  return (spec) => spec.origin !== "written" && unlearnedTitles(concepts, ready, fixedProblemNeeds(db, entry, spec)).length > 0;
}

/** The entry's next place on its ladder, as the writer's queue and the Practice page both read it. */
export function nextPlanOf(db: StudyDb, entry: EntryRow, claim?: Reservation): ItemPlan | null {
  const items = itemsOfEntry(db, entry.id).filter((i) => i.ladderRevision === entry.ladderRevision);
  const rungs = rungsOf(db, entry.id);
  if (entry.phase === "climbing" && entry.rung > rungs.length) return null;
  const plan = nextItemPlan(entry, rungs, items, missedItemAwaitingVariant(entry, rungs, items, attemptsOf(db, entry.id)), (spec) => bankGivenElsewhere(db, entry, spec, claim), unlearnedNeeds(db, entry));
  if (!plan) return null;
  const id = problemId(db, { bank: plan.spec.bank ?? plan.spec.modelledOn, url: plan.spec.url });
  if (id === null || problemAllowed(db, entry, id)) return plan;
  const workspace = entry.recipe?.workspaces.find((w) => w !== "outside_site") ?? "text_box";
  return { ...plan, spec: { ...plan.spec, origin: "written", bank: null, url: null, name: null, modelledOn: null,
    like: plan.spec.like ?? plan.spec.insight, workspace, checks: workspace === plan.spec.workspace ? plan.spec.checks : ["judge"] } };
}

/** The other skills an item recorded that it needs: its writer's alsoUses, or a fixed problem's recorded concepts. */
export function recordedNeeds(db: StudyDb, entry: EntryRow, item: ItemRow): string[] {
  return item.content.alsoUses ?? fixedProblemNeeds(db, entry, item.spec);
}

/** "“Matrix addition”", "“A” and “B”", "“A”, “B” and “C”". */
function titlesText(titles: readonly string[]): string {
  const quoted = titles.map((t) => `“${t}”`);
  return quoted.length <= 1 ? (quoted[0] ?? "") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1) ?? ""}`;
}

/**
 * Why the item the plan names waits for a concept the user has not learned, in plain words for the row's tooltip; null when it does not
 * wait. Only a mixed rung waits. There a problem the app does not write waits for every concept it needs, and a problem the app writes
 * waits until at least one earlier skill is learned, unless the course has no earlier skill at all (it is then written from the skill
 * alone). A variant keeps the skills of the item it varies, which were learned already, so it never waits.
 */
export function waitsForSkill(db: StudyDb, entry: EntryRow, plan: ItemPlan | null): string | null {
  if (plan === null || entry.kind !== "skill" || entry.subject === null || plan.kind === "variant") return null;
  if (rungsOf(db, entry.id).find((r) => r.number === plan.rung)?.kind !== "mixed") return null;
  const concepts = conceptsByKey(db, entry.subject);
  const ready = readyNotes(db, entry.subject);
  if (plan.spec.origin !== "written") {
    const missing = unlearnedTitles(concepts, ready, fixedProblemNeeds(db, entry, plan.spec));
    if (missing.length === 0) return null;
    return `Its next problem also uses ${titlesText(missing)}. It opens once you learn ${missing.length === 1 ? "that concept" : "those concepts"}.`;
  }
  const earlier = earlierSkills(concepts, entry);
  if (earlier.length === 0 || earlier.some((c) => ready.has(c.noteId))) return null;
  return "Its next problem mixes this skill with one that comes earlier in the course, and you have not learned any of those yet. It opens once you learn one.";
}
