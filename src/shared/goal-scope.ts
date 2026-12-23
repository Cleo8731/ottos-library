// What a practice schedule covers in one of its courses (PD-41): all of it, or only part of it, picked as the course plan's sections and concepts.
// These are plain functions over the plan's sections, used by the window (the tick boxes), the main process (saving, checking) and the
// reader of "Describe it", so a tick means the same thing on every side.
//
// A part scope is three lists:
//   sections  the titles of sections ticked whole. A concept a later refine adds to the section is covered too.
//   ticked    concepts (by the plan's key) ticked on their own, in sections that are not ticked whole.
//   unticked  concepts unticked inside a section that is ticked whole; they stay unticked when the section grows.

export interface SubjectScope {
  kind: "all" | "part";
  sections: string[];
  ticked: string[];
  unticked: string[];
  /**
   * Only on a scope read from the study record: the titles of sections ticked whole that the course plan no longer has (a refine renamed
   * or removed them). Their concepts still in the plan are in `ticked` instead, and the schedule's page asks the user to check the ticks.
   * Saving the scope again clears it.
   */
  missing?: string[];
}

/** A schedule covers all of a course unless the user picks part of it. */
export const ALL_OF_IT: SubjectScope = { kind: "all", sections: [], ticked: [], unticked: [] };

/** A course plan's section as the tick boxes show it, with its concepts in teaching order. */
export interface ScopeSection {
  title: string;
  /** The chapter the section belongs to, where the tick boxes show chapters; a scope itself is kept by section and concept. */
  chapter?: string | null;
  concepts: { key: string; title: string }[];
}

/** One subject's sections, for the scope picker. A course with no approved plan has none. */
export interface ScopeCourse {
  code: string;
  sections: ScopeSection[];
}

const without = (list: readonly string[], drop: ReadonlySet<string>): string[] => list.filter((x) => !drop.has(x));
const keysOf = (section: ScopeSection): Set<string> => new Set(section.concepts.map((c) => c.key));

/** The keys of the concepts a scope covers, from the sections as they are now. A scope of "all" covers every concept. */
export function coveredKeysOf(sections: readonly ScopeSection[], scope: SubjectScope): Set<string> {
  const covered = new Set<string>();
  const whole = new Set(scope.sections);
  const ticked = new Set(scope.ticked);
  const unticked = new Set(scope.unticked);
  for (const s of sections)
    for (const c of s.concepts) if (scope.kind === "all" || (!unticked.has(c.key) && (ticked.has(c.key) || whole.has(s.title)))) covered.add(c.key);
  return covered;
}

/** True when the concept is covered: a concept's own tick or untick comes before its section's. */
export function isCovered(scope: SubjectScope, section: string, key: string): boolean {
  if (scope.kind === "all") return true;
  if (scope.unticked.includes(key)) return false;
  return scope.ticked.includes(key) || scope.sections.includes(section);
}

/** How much of a section a scope covers: every concept, some, or none (a box that shows a dash). */
export function sectionState(scope: SubjectScope, section: ScopeSection): "all" | "some" | "none" {
  const covered = section.concepts.filter((c) => isCovered(scope, section.title, c.key)).length;
  return covered === 0 ? "none" : covered === section.concepts.length ? "all" : "some";
}

/**
 * Makes a scope say each thing once, the way the tick boxes read: a concept's own tick inside a section ticked whole, and its untick
 * outside one, say nothing more than the section does and are dropped; a section whose every concept is ticked on its own becomes ticked
 * whole (so what a refine adds joins it); a section ticked whole with every concept unticked is not ticked at all. A scope that names no
 * section or concept the plan has is kept as it is for what it does name: use `scopeProblem` to refuse that.
 */
export function tidyScope(sections: readonly ScopeSection[], scope: SubjectScope): SubjectScope {
  if (scope.kind === "all") return ALL_OF_IT;
  const whole = new Set(scope.sections);
  let ticked = new Set(scope.ticked);
  let unticked = new Set(scope.unticked);
  for (const s of sections) {
    const keys = keysOf(s);
    if (whole.has(s.title)) {
      ticked = new Set([...ticked].filter((k) => !keys.has(k)));
      if (s.concepts.length > 0 && s.concepts.every((c) => unticked.has(c.key))) {
        whole.delete(s.title);
        unticked = new Set([...unticked].filter((k) => !keys.has(k)));
      }
    } else {
      unticked = new Set([...unticked].filter((k) => !keys.has(k)));
      if (s.concepts.length > 0 && s.concepts.every((c) => ticked.has(c.key))) {
        whole.add(s.title);
        ticked = new Set([...ticked].filter((k) => !keys.has(k)));
      }
    }
  }
  return { kind: "part", sections: [...whole], ticked: [...ticked], unticked: [...unticked] };
}

/** Why a scope cannot be saved, in plain words; null when every section and concept it names is in the plan. */
export function scopeProblem(sections: readonly ScopeSection[], scope: SubjectScope): string | null {
  if (scope.kind !== "all" && scope.kind !== "part") return "Choose all of the course, or only part of it.";
  const lists = [scope.sections, scope.ticked, scope.unticked];
  if (lists.some((l) => !Array.isArray(l) || l.some((x) => typeof x !== "string"))) return "That scope could not be read.";
  const titles = new Set(sections.map((s) => s.title));
  const keys = new Set(sections.flatMap((s) => s.concepts.map((c) => c.key)));
  if (scope.sections.some((t) => !titles.has(t))) return "A section you ticked is not in the course plan any more. Open the page again.";
  if ([...scope.ticked, ...scope.unticked].some((k) => !keys.has(k))) return "A concept you ticked is not in the course plan any more. Open the page again.";
  return null;
}

/** Ticks or unticks a whole section: its concepts' own ticks are cleared, since the section now says it all. */
export function tickSection(sections: readonly ScopeSection[], scope: SubjectScope, title: string, on: boolean): SubjectScope {
  const section = sections.find((s) => s.title === title);
  if (section === undefined) return scope;
  const keys = keysOf(section);
  const whole = scope.sections.filter((t) => t !== title);
  const next: SubjectScope = { kind: "part", sections: on ? [...whole, title] : whole, ticked: without(scope.ticked, keys), unticked: without(scope.unticked, keys) };
  return tidyScope(sections, next);
}

/** How much of a chapter a scope covers, from its sections: every concept, some, or none. */
export function chapterState(scope: SubjectScope, chapter: readonly ScopeSection[]): "all" | "some" | "none" {
  const states = chapter.map((s) => sectionState(scope, s));
  return states.every((s) => s === "all") ? "all" : states.every((s) => s === "none") ? "none" : "some";
}

/** Ticks or unticks a whole chapter: each of its sections, as a tick on the section itself would. */
export function tickChapter(sections: readonly ScopeSection[], scope: SubjectScope, chapter: readonly ScopeSection[], on: boolean): SubjectScope {
  return chapter.reduce((next, s) => tickSection(sections, next, s.title, on), scope);
}

/** Ticks or unticks one concept. Inside a section ticked whole it is an untick that stays; elsewhere it is a tick of its own. */
export function tickConcept(sections: readonly ScopeSection[], scope: SubjectScope, title: string, key: string, on: boolean): SubjectScope {
  const whole = scope.sections.includes(title);
  const ticked = scope.ticked.filter((k) => k !== key);
  const unticked = scope.unticked.filter((k) => k !== key);
  const next: SubjectScope = whole
    ? { kind: "part", sections: scope.sections, ticked, unticked: on ? unticked : [...unticked, key] }
    : { kind: "part", sections: scope.sections, ticked: on ? [...ticked, key] : ticked, unticked };
  return tidyScope(sections, next);
}

/** The scope that has nothing ticked yet: the start of "Only part of it". */
export const NOTHING_TICKED: SubjectScope = { kind: "part", sections: [], ticked: [], unticked: [] };
