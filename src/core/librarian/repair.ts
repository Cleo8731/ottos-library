// Repairing a plan the planner got wrong. The planner gets one rewrite inside its call when the
// app's checks (plan.ts) refuse its plan. If the rewrite is refused too, the plan is not thrown
// away: when it has the plan's shape, code repairs what it can, the plan waits for the yes as
// usual, and the yes page lists what was wrong and what the app changed (the user, 2026-11-27:
// "Show it, problems marked"). No new call is made for the repair.
//
// A repair changes the least it can and never drops work the planner did:
// - a concept is only removed when it is a copy of one the course or the Library already has, or
//   when it repeats another concept of the plan under the same key and title (the two are joined);
// - a link that cannot be true (a prerequisite naming nothing, a passage of an unknown page, a
//   forward link that goes backwards) is removed, and the concept keeps everything else;
// - a section with the title of an earlier section is joined to it when the two stand together, and is given a title of its own
//   otherwise (the app tells sections apart by their titles), so no section is moved out of the teaching order;
// - a plan with more concepts than the guard is kept whole, with one line saying so.
// After the repairs the plan must pass the same checks as any plan, or it is not repaired at all.
import type { CallResult } from "../calls/call.ts";
import type { CoursePlan, PlanAddition, PlanConcept, PlanPassage, PlanRepairs, PlanSection } from "../../shared/courses.ts";
import { NOTE_ID_PATTERN } from "../../shared/notes.ts";
import { conceptsOf, libraryNames, planProblems, prerequisiteLoop, unnamedLookAlikes, type PlanCheckContext } from "./plan.ts";

/** What code changed in a plan, as it goes: one plain sentence for each change, and the concepts it touched. */
export class RepairLog {
  readonly lines: string[] = [];
  private readonly touched = new Set<string>();

  say(line: string, ...keys: string[]): void {
    this.lines.push(line);
    for (const k of keys) this.touched.add(k);
  }

  /** The list for the yes page; only concepts that are still in `plan` are marked. */
  repairs(plan: CoursePlan): PlanRepairs {
    const present = new Set(everything(plan).map((c) => c.key));
    return { problems: [...this.lines], fixed: [...this.touched].filter((k) => present.has(k)) };
  }
}

const everything = (plan: CoursePlan): PlanConcept[] => [...conceptsOf(plan), ...(plan.additions ?? [])];
const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, " ");
const quote = (s: string): string => `"${s}"`;
const list = (items: readonly string[]): string => items.map(quote).join(", ");

/** Points every reference to the concept key `from` (a prerequisite, a parent idea, a forward link, an unsure passage) at `to`. */
export function renameKey(plan: CoursePlan, from: string, to: string): void {
  if (from === to) return;
  for (const c of everything(plan)) {
    if (c.prerequisites.includes(from)) c.prerequisites = [...new Set(c.prerequisites.map((p) => (p === from ? to : p)))];
    if (c.kindOf === from) c.kindOf = to;
  }
  for (const f of plan.forwardLinks) {
    if (f.earlier === from) f.earlier = to;
    if (f.later === from) f.later = to;
  }
  for (const u of plan.unsure ?? []) if (u.concept === from) u.concept = to;
}

/** Takes the concepts in `gone` out of the plan's sections and additions; a section left empty goes too. */
function removeConcepts(plan: CoursePlan, gone: ReadonlySet<PlanConcept>): void {
  if (gone.size === 0) return;
  for (const s of plan.sections) s.concepts = s.concepts.filter((c) => !gone.has(c));
  plan.sections = plan.sections.filter((s) => s.concepts.length > 0);
  if (plan.additions !== undefined) plan.additions = plan.additions.filter((a) => !gone.has(a));
}

/**
 * The plan after repairs, or null when code cannot make it pass the app's checks. `plan` is not
 * changed. What was changed is told to `log`.
 */
export function repairPlan(input: CoursePlan, ctx: PlanCheckContext, log: RepairLog): CoursePlan | null {
  // A malformed note id in the Library is not the plan's fault, and no repair of the plan fixes it.
  if ([...ctx.existing.keys()].some((id) => !NOTE_ID_PATTERN.test(id))) return null;
  const plan = structuredClone(input);
  fixSectionTitles(plan, log);
  removeCopiesOfKnownConcepts(plan, ctx, log);
  fixKeys(plan, ctx, log);
  fixConcepts(plan, ctx, log);
  if (ctx.pages !== undefined) moveUnsourced(plan, log);
  breakLoops(plan, log);
  fixForwardLinks(plan, log);
  fixSifting(plan, ctx, log);
  noteSize(plan, ctx, log);
  // The size line above is all the app says about the count, so the count is not checked again.
  const left = planProblems(plan, { ...ctx, size: { min: 0, max: Number.POSITIVE_INFINITY } }, ctx.pages === undefined);
  return left.length === 0 ? plan : null;
}

/**
 * What a planning call comes to: the plan (as the planner gave it, or repaired by code, with the
 * list of what was changed), or a failure. A failure whose refused answer could not be repaired
 * (or had no shape) carries no plan; its call is in the study record.
 */
export type PlanCallResult<T> = { ok: true; value: T; callId: number; repairs: PlanRepairs | null } | Extract<CallResult<T>, { ok: false }>;

/**
 * Turns a call whose answer the app's checks refused twice into a plan, when its last answer has the
 * plan's shape and `repair` can make it pass. No new call is made. Any other failure is returned as it is.
 */
export function settle<T>(result: CallResult<T>, repair: (answer: T) => { answer: T; repairs: PlanRepairs } | null): PlanCallResult<T> {
  if (result.ok) return { ok: true, value: result.value, callId: result.callId, repairs: null };
  if (result.outcome !== "refused_shape" || result.refused === undefined) return result;
  const fixed = repair(result.refused.value);
  return fixed === null ? result : { ok: true, value: fixed.answer, callId: result.callId, repairs: fixed.repairs };
}

/** A plan and what was changed in it, or null when it cannot be repaired. */
export function repairedPlan(plan: CoursePlan, ctx: PlanCheckContext, log = new RepairLog()): { plan: CoursePlan; repairs: PlanRepairs } | null {
  const repaired = repairPlan(plan, ctx, log);
  return repaired === null ? null : { plan: repaired, repairs: log.repairs(repaired) };
}

/**
 * Two sections with one title. When the second stands right after the first, in the same chapter, the planner wrote one section in
 * two pieces, and they are joined. Otherwise they are two sections, and the second gets a title of its own: its chapter's name
 * after it when that tells the two apart, or a number. No concept is moved, so the teaching order stays as planned.
 */
function fixSectionTitles(plan: CoursePlan, log: RepairLog): void {
  const taken = new Set(plan.sections.map((s) => norm(s.title)));
  const first = new Map<string, PlanSection>();
  const kept: PlanSection[] = [];
  for (const s of plan.sections) {
    const earlier = first.get(norm(s.title));
    const last = kept[kept.length - 1];
    if (earlier === undefined) {
      first.set(norm(s.title), s);
      kept.push(s);
    } else if (earlier === last && norm(earlier.chapter ?? "") === norm(s.chapter ?? "")) {
      earlier.concepts.push(...s.concepts);
      earlier.studiedBefore = earlier.studiedBefore ?? s.studiedBefore;
      log.say(`The plan listed the section ${quote(s.title)} twice in a row. The app joined the two.`);
    } else {
      const old = s.title;
      const chapter = (s.chapter ?? "").trim();
      const byChapter = `${old} (${chapter})`;
      let title = chapter !== "" && norm(earlier.chapter ?? "") !== norm(chapter) && !taken.has(norm(byChapter)) ? byChapter : "";
      for (let n = 2; title === ""; n++) if (!taken.has(norm(`${old} (${n})`))) title = `${old} (${n})`;
      s.title = title;
      taken.add(norm(title));
      first.set(norm(title), s);
      kept.push(s);
      log.say(`Two sections were both named ${quote(old)}. The app named the second one ${quote(title)}, so the two can be told apart.`);
    }
  }
  plan.sections = kept;
}

/**
 * A concept with the title of one the course or the Library already has is a copy: it is taken out,
 * and whatever named it points at the one that exists.
 */
function removeCopiesOfKnownConcepts(plan: CoursePlan, ctx: PlanCheckContext, log: RepairLog): void {
  const inCourse = new Map([...(ctx.taken ?? [])].map(([key, title]) => [norm(title), key]));
  const inLibrary = new Map([...ctx.existing].map(([id, title]) => [norm(title), id]));
  const gone = new Set<PlanConcept>();
  const additions = new Set(plan.additions ?? []);
  for (const c of everything(plan)) {
    const course = inCourse.get(norm(c.title));
    // A plan concept that is not an addition and has the title of a Library note is pointed at that note instead (fixConcepts).
    const library = additions.has(c as PlanAddition) ? inLibrary.get(norm(c.title)) : undefined;
    const target = course ?? library;
    if (target === undefined) continue;
    gone.add(c);
    const others = everything(plan).filter((o) => o !== c && o.key === c.key);
    if (others.length === 0) renameKey(plan, c.key, target);
    log.say(
      course !== undefined
        ? `${quote(c.title)} is already in your course, so the app removed this second copy from the plan.`
        : `${quote(c.title)} is already a note in your Library, so the app removed it from the plan instead of writing it twice.`,
    );
  }
  removeConcepts(plan, gone);
}

/** A key a plan concept may take: not used by the plan, the course or the Library. */
function freshKey(base: string, taken: ReadonlySet<string>): string {
  for (let n = 2; ; n++) {
    const key = `${base}-${n}`;
    if (!taken.has(key)) return key;
  }
}

/** Two concepts with one key: when they are the same concept they are joined, otherwise the later one gets a new key. */
function fixKeys(plan: CoursePlan, ctx: PlanCheckContext, log: RepairLog): void {
  const all = everything(plan);
  const used = new Set<string>([...all.map((c) => c.key), ...ctx.existing.keys(), ...(ctx.taken?.keys() ?? [])]);
  const first = new Map<string, PlanConcept>();
  const gone = new Set<PlanConcept>();
  for (const c of all) {
    const earlier = first.get(c.key);
    const course = ctx.taken?.get(c.key);
    if (earlier === undefined && course === undefined) {
      first.set(c.key, c);
    } else if (earlier !== undefined && norm(earlier.title) === norm(c.title)) {
      // The same concept twice: keep the first, with the second's passages and prerequisites too.
      const seen = new Set(earlier.passages.map((p) => `${p.source}|${p.startsWith}`));
      earlier.passages.push(...c.passages.filter((p: PlanPassage) => !seen.has(`${p.source}|${p.startsWith}`)));
      earlier.prerequisites = [...new Set([...earlier.prerequisites, ...c.prerequisites.filter((p) => p !== earlier.key)])];
      gone.add(c);
      log.say(`The plan listed ${quote(c.title)} twice, under the same key. The app joined the two into one.`, earlier.key);
    } else {
      const old = c.key;
      c.key = freshKey(old, used);
      used.add(c.key);
      first.set(c.key, c);
      log.say(
        earlier !== undefined
          ? `${quote(earlier.title)} and ${quote(c.title)} had the same key. The app gave ${quote(c.title)} its own.`
          : `${quote(c.title)} had the key of ${quote(course as string)}, which your course already has. The app gave it its own key.`,
        c.key,
      );
    }
  }
  removeConcepts(plan, gone);
}

/** What is wrong inside one concept: the notes it names, its kind, its passages, its study-first list and its parent idea. */
function fixConcepts(plan: CoursePlan, ctx: PlanCheckContext, log: RepairLog): void {
  const keys = new Set(everything(plan).map((c) => c.key));
  const known = (ref: string): boolean => keys.has(ref) || ctx.existing.has(ref) || ctx.taken?.has(ref) === true;
  const names = libraryNames(ctx);
  const additions = new Set<PlanConcept>(plan.additions ?? []);
  const splitNotes = new Set<string>();
  for (const c of everything(plan)) {
    const here = quote(c.title);
    if (additions.has(c)) {
      if (c.existingNote !== null || c.passages.length > 0) {
        c.existingNote = null;
        c.passages = [];
        log.say(`${here} is a recommended addition, which has no existing note and no passages. The app cleared them.`, c.key);
      }
    } else {
      if (c.existingNote !== null && !ctx.existing.has(c.existingNote)) {
        log.say(`${here} named the note ${quote(c.existingNote)} as already in your Library, but the Library has no such note. The app cleared that.`, c.key);
        c.existingNote = null;
      }
    }
    fixSplit(c, here, additions.has(c), ctx, splitNotes, log);
    fixLookAlikes(c, here, additions.has(c), names, ctx, log);
    if (c.kind === "pattern" && (c.keyInsight ?? "").trim().length < 20) {
      c.kind = "idea";
      log.say(`${here} was marked as a pattern but has no key insight. The app made it a plain idea.`, c.key);
    }
    if (ctx.pages !== undefined || c.passages.length > 0) {
      const bad = c.passages.filter((p) => !passageUsable(p, ctx));
      if (bad.length > 0) {
        c.passages = c.passages.filter((p) => !bad.includes(p));
        const sources = [...new Set(bad.map((p) => p.source))];
        log.say(
          ctx.pages !== undefined
            ? `${here} named ${bad.length === 1 ? "a passage" : `${bad.length} passages`} of ${list(sources)}, which ${sources.length === 1 ? "is" : "are"} not one of your pages. The app removed ${bad.length === 1 ? "it" : "them"}.`
            : `${here} named ${bad.length === 1 ? "a passage" : `${bad.length} passages`} of ${list(sources)}, which was never saved. The app removed ${bad.length === 1 ? "it" : "them"}.`,
          c.key,
        );
      }
    }
    const study = c.prerequisites;
    const kept: string[] = [];
    const unknown: string[] = [];
    let itself = false;
    let twice = false;
    for (const p of study) {
      if (p === c.key) itself = true;
      else if (!known(p)) unknown.push(p);
      else if (kept.includes(p)) twice = true;
      else kept.push(p);
    }
    if (itself) log.say(`${here} listed itself under Study first. The app removed that.`, c.key);
    if (unknown.length > 0) log.say(`${here} listed ${list(unknown)} under Study first, but nothing in the plan or your Library has ${unknown.length === 1 ? "that name" : "those names"}. The app removed ${unknown.length === 1 ? "it" : "them"}.`, c.key);
    if (twice) log.say(`${here} listed the same concept twice under Study first. The app kept one.`, c.key);
    c.prerequisites = kept;
    if (c.kindOf !== null && (c.kindOf === c.key || !known(c.kindOf))) {
      log.say(`${here} was said to be a kind of ${quote(c.kindOf)}, which is not another concept of the plan or a note in your Library. The app cleared that.`, c.key);
      c.kindOf = null;
    }
  }
}

/**
 * A split (`splitFrom`) the checks cannot accept is cleared: a recommended addition is never split, a concept that reuses a
 * note is not split too, the older note must be a written note of the Library, and a note is split once.
 */
function fixSplit(c: PlanConcept, here: string, isAddition: boolean, ctx: PlanCheckContext, splitNotes: Set<string>, log: RepairLog): void {
  const from = c.splitFrom ?? null;
  if (from === null) return;
  const why = isAddition
    ? "a recommended addition is never split from a note"
    : c.existingNote !== null
      ? "a concept that reuses a note is not split too"
      : !ctx.existing.has(from)
        ? `the Library has no note ${quote(from)}`
        : ctx.unwritten?.has(from) === true
          ? `the note ${quote(from)} is not written yet`
          : splitNotes.has(from)
            ? `another concept is already split from ${quote(from)}`
            : null;
  if (why === null) {
    splitNotes.add(from);
    return;
  }
  c.splitFrom = null;
  log.say(`${here} was to be split from ${quote(from)}, but ${why}. The app cleared the split.`, c.key);
}

/**
 * A new concept with the title or main term of a Library note that it does not name (SN-7). With the note's own title
 * the planner meant the note itself, so the concept reuses it (Move A); a main term alone more likely means a
 * specialization, so the note becomes one of its prerequisites (Move B). Either way the yes page tells the user.
 */
function fixLookAlikes(c: PlanConcept, here: string, isAddition: boolean, names: ReadonlyMap<string, string[]>, ctx: PlanCheckContext, log: RepairLog): void {
  if (c.existingNote !== null) return;
  for (const id of unnamedLookAlikes(c, names)) {
    const sameTitle = norm(ctx.existing.get(id) ?? "") === norm(c.title);
    if (sameTitle && !isAddition && c.existingNote === null && ctx.ownNotes?.has(id) !== true) {
      c.existingNote = id;
      log.say(`${here} has the title of a note your Library already has (${id}). The app pointed it at that note instead of writing it twice.`, c.key);
    } else {
      c.prerequisites = [...new Set([...c.prerequisites, id])];
      log.say(`${here} has the same title or main term as the note ${id} in your Library, which it did not name. The app made that note one of its Study first notes. If it is the same idea, drop this concept and reuse the note instead.`, c.key);
    }
  }
}

/** A passage is usable when its source is one of the user's pages (an imported course) or a saved source (a Taught course). */
function passageUsable(p: { source: string }, ctx: PlanCheckContext): boolean {
  if (ctx.pages !== undefined) return ctx.pages.has(p.source);
  return ctx.sources.record(p.source) !== null && ctx.sources.text(p.source) !== null;
}

/**
 * A concept of an imported course that names no passage of the user's pages cannot be written from
 * them. It is not dropped: it becomes a recommended addition, which the user ticks if they want it
 * and which is written from web research.
 */
function moveUnsourced(plan: CoursePlan, log: RepairLog): void {
  const moved = new Set<PlanConcept>();
  const additions: PlanAddition[] = [...(plan.additions ?? [])];
  for (const c of conceptsOf(plan)) {
    if (c.existingNote !== null || c.passages.length > 0 || (c.splitFrom ?? null) !== null) continue;
    moved.add(c);
    additions.push({ ...c, passages: [], existingNote: null, reason: "Your pages do not show where this is taught, so it is offered here instead. Tick it if you want it written from web research." });
    log.say(`${quote(c.title)} named no passage of your pages. The app moved it to the recommended additions, where you can tick it to have it written from web research.`, c.key);
  }
  if (moved.size === 0) return;
  removeConcepts(plan, moved);
  plan.additions = additions;
}

/** A loop of study-first links is broken at its last link. */
function breakLoops(plan: CoursePlan, log: RepairLog): void {
  const all = everything(plan);
  const title = new Map(all.map((c) => [c.key, c.title]));
  for (let loop = prerequisiteLoop(all); loop !== null; loop = prerequisiteLoop(all)) {
    const from = all.find((c) => c.key === loop[loop.length - 2]);
    const to = loop[loop.length - 1] as string;
    if (from === undefined) return;
    from.prerequisites = from.prerequisites.filter((p) => p !== to);
    log.say(`The Study first links formed a loop (${loop.map((k) => title.get(k) ?? k).join(" -> ")}). The app removed ${quote(title.get(to) ?? to)} from the Study first list of ${quote(from.title)}.`, from.key);
  }
}

/** A forward link must go from an earlier concept of the plan to a later one, once. */
function fixForwardLinks(plan: CoursePlan, log: RepairLog): void {
  const position = new Map(conceptsOf(plan).map((c, i) => [c.key, i]));
  const title = new Map(everything(plan).map((c) => [c.key, c.title]));
  const name = (key: string): string => quote(title.get(key) ?? key);
  const seen = new Set<string>();
  plan.forwardLinks = plan.forwardLinks.filter((f) => {
    const a = position.get(f.earlier);
    const b = position.get(f.later);
    const id = `${f.earlier}>${f.later}`;
    const why = a === undefined || b === undefined ? "names a concept that is not in the plan" : a >= b ? "does not go from an earlier concept to a later one" : seen.has(id) ? "is listed twice" : null;
    seen.add(id);
    if (why !== null) log.say(`The forward link from ${name(f.earlier)} to ${name(f.later)} ${why}. The app removed it.`);
    return why === null;
  });
}

/** Padding and unsure passages must name one of the user's files, and an unsure one a concept of the plan. */
function fixSifting(plan: CoursePlan, ctx: PlanCheckContext, log: RepairLog): void {
  const isOwnFile = (id: string): boolean => (ctx.pages !== undefined ? ctx.pages.has(id) : ctx.sources.record(id)?.kind === "yours");
  if (plan.padding !== undefined) {
    const before = plan.padding.length;
    plan.padding = plan.padding.filter((p) => isOwnFile(p.source));
    const lost = before - plan.padding.length;
    if (lost > 0) log.say(`${lost === 1 ? "A passage" : `${lost} passages`} listed as padding named a source that is not one of your files. The app removed ${lost === 1 ? "it" : "them"} from that list.`);
  }
  if (plan.unsure === undefined) return;
  const conceptKeys = new Set(conceptsOf(plan).map((c) => c.key));
  const titleOf = new Map(everything(plan).map((c) => [c.key, c.title]));
  const used = new Set(plan.unsure.map((u) => u.key));
  const seen = new Set<string>();
  plan.unsure = plan.unsure.flatMap((u) => {
    if (!isOwnFile(u.source)) {
      log.say(`The "Not sure: teach these?" passage ${quote(u.summary)} named a source that is not one of your files. The app removed it.`);
      return [];
    }
    if (!conceptKeys.has(u.concept)) {
      log.say(`The "Not sure: teach these?" passage ${quote(u.summary)} named ${quote(titleOf.get(u.concept) ?? u.concept)}, which is not a concept of this plan. The app removed it.`);
      return [];
    }
    if (!seen.has(u.key)) {
      seen.add(u.key);
      return [u];
    }
    const key = freshKey(u.key, used);
    used.add(key);
    seen.add(key);
    log.say(`Two "Not sure: teach these?" passages had the same key. The app gave ${quote(u.summary)} its own.`);
    return [{ ...u, key }];
  });
}

/** A plan outside the size the check allows is kept whole; one line says so. */
function noteSize(plan: CoursePlan, ctx: PlanCheckContext, log: RepairLog): void {
  const count = conceptsOf(plan).length;
  if (count > ctx.size.max) log.say(`The plan has ${count} concepts, more than the ${ctx.size.max} the app's check allows. The app kept all of them: nothing was dropped.`);
  else if (count < ctx.size.min) log.say(`The plan has ${count} concepts, fewer than the ${ctx.size.min} the app's check expects. The app kept it as it is.`);
}
