// Packing a day's due reviews into the minutes left (RD-16) and putting them in quiz order (RD-22). Pure
// functions over plain data; `plan.ts` gathers the data from the record and keeps the result.
//
// When everything fits, everything is asked. On a full day:
//   1. the put-first part (the concepts a put-first dated goal covers, PD-41) is packed first, with the room shared
//      between its subjects by priority weight;
//   2. the rest takes what is left, shared the same way; a share a subject does not use passes on, by weight;
//   3. a Very Low subject (weight 0) takes only what everything else leaves, in either part;
//   4. inside a subject's share the most urgent come first: yesterday's misses (relearning reviews), then the
//      concepts whose recall has fallen furthest below their target; ties go by teaching order.
// A candidate that does not fit the minutes left is passed over and the next one is tried.
import type { PlanPart } from "../../shared/review.ts";

export interface PackCandidate {
  noteId: string;
  /** The subject's code. */
  subject: string;
  /** The last answer was a miss: a relearning review. */
  relearn: boolean;
  recall: number;
  /** The effective target. */
  target: number;
  minutes: number;
  /** Place in teaching order (`planRanks`). */
  teachingRank: number;
}

export interface PackSubject {
  /** The priority's weight on a full day; 0 for Very Low. */
  weight: number;
  /** Place in the ranked list of subjects; a lower number is ranked higher. */
  rank: number;
}

export interface PackInput {
  candidates: readonly PackCandidate[];
  subjects: ReadonlyMap<string, PackSubject>;
  /** The note ids of the candidates a put-first goal whose day has not passed covers (a goal that covers only part of a subject puts only that part first). */
  putFirst: ReadonlySet<string>;
  /** The minutes left in the day's limit. */
  room: number;
}

export interface PackResult {
  /** The note ids in the order the quiz serves them. */
  order: string[];
  /** The due candidates the room left out, most urgent first. */
  leftOut: string[];
  /** The part each candidate belongs to. */
  parts: Map<string, PlanPart>;
  /** The share of its part's room a subject's weight gave it; empty on a day that holds everything. */
  shares: Map<string, number>;
}

/** A tolerance for adding minutes: 0.1 + 0.2 must still fit in 0.3. */
const EPS = 1e-9;

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Most urgent first: misses of earlier days, then the furthest below target, then teaching order. */
export function byUrgency(a: PackCandidate, b: PackCandidate): number {
  return Number(b.relearn) - Number(a.relearn) || b.target - b.recall - (a.target - a.recall) || a.teachingRank - b.teachingRank || compareIds(a.noteId, b.noteId);
}

/** The candidates of each subject, most urgent first. */
function groupBySubject(candidates: readonly PackCandidate[]): Map<string, PackCandidate[]> {
  const groups = new Map<string, PackCandidate[]>();
  for (const c of [...candidates].sort(byUrgency)) groups.set(c.subject, [...(groups.get(c.subject) ?? []), c]);
  return groups;
}

interface Filled {
  /** The packed candidates of each subject, most urgent first. */
  picked: Map<string, PackCandidate[]>;
  used: number;
  /** What the subjects' weights entitle each to, before anything is handed on. */
  shares: Map<string, number>;
}

/**
 * Shares `room` minutes between the subjects of the candidates by weight and packs each subject's candidates
 * into its share, most urgent first. What a subject leaves unused is shared again between the subjects that
 * still have candidates, by weight, until nothing more fits.
 */
function fill(candidates: readonly PackCandidate[], subjects: ReadonlyMap<string, PackSubject>, room: number): Filled {
  const remaining = groupBySubject(candidates);
  const weight = (s: string): number => subjects.get(s)?.weight ?? 0;
  const rank = (s: string): number => subjects.get(s)?.rank ?? Number.POSITIVE_INFINITY;
  const picked = new Map<string, PackCandidate[]>();
  const usedBy = new Map<string, number>();
  const totalWeight = [...remaining.keys()].reduce((n, s) => n + weight(s), 0);
  const shares = new Map([...remaining.keys()].map((s) => [s, totalWeight > 0 ? (room * weight(s)) / totalWeight : 0]));
  let used = 0;

  /** Packs a subject's remaining candidates, in order, until `budget` minutes of the subject are used. Returns whether any fit. */
  const packWithin = (subject: string, budget: number): boolean => {
    let any = false;
    const left: PackCandidate[] = [];
    for (const c of remaining.get(subject) ?? []) {
      if ((usedBy.get(subject) ?? 0) + c.minutes <= budget + EPS) {
        usedBy.set(subject, (usedBy.get(subject) ?? 0) + c.minutes);
        used += c.minutes;
        picked.set(subject, [...(picked.get(subject) ?? []), c]);
        any = true;
      } else {
        left.push(c);
      }
    }
    remaining.set(subject, left);
    return any;
  };

  for (;;) {
    const free = room - used;
    const hungry = [...remaining.keys()].filter((s) => (remaining.get(s) ?? []).length > 0);
    if (hungry.length === 0 || free <= EPS) break;
    const hungryWeight = hungry.reduce((n, s) => n + weight(s), 0);
    let progress = false;
    for (const s of hungry) progress = packWithin(s, (usedBy.get(s) ?? 0) + (free * weight(s)) / hungryWeight) || progress;
    if (progress) continue;
    // No subject could use its split of what is free, though something may fit in all of it: the first subject
    // by weight, then rank, that has a candidate small enough takes all of it.
    const next = hungry
      .sort((a, b) => weight(b) - weight(a) || rank(a) - rank(b))
      .find((s) => (remaining.get(s) ?? []).some((c) => c.minutes <= free + EPS));
    if (next === undefined) break;
    packWithin(next, (usedBy.get(next) ?? 0) + free);
  }
  return { picked, used, shares };
}

/**
 * The order the quiz serves a part's subjects in: they take turns in proportion to their weights (60:40 gives
 * A, B, A, A, B), the higher-ranked first and breaking ties, so ending early keeps the split (RD-22). Each turn
 * serves the subject's most urgent candidate left.
 */
export function turnOrder(groups: ReadonlyMap<string, readonly PackCandidate[]>, subjects: ReadonlyMap<string, PackSubject>): string[] {
  const weight = (s: string): number => subjects.get(s)?.weight ?? 0;
  const rank = (s: string): number => subjects.get(s)?.rank ?? Number.POSITIVE_INFINITY;
  const served = new Map<string, number>();
  const out: string[] = [];
  const left = (s: string): number => (groups.get(s)?.length ?? 0) - (served.get(s) ?? 0);
  for (;;) {
    const open = [...groups.keys()].filter((s) => left(s) > 0);
    if (open.length === 0) return out;
    // The subject furthest behind its proportion: the highest weight over the turns it has had plus one.
    open.sort((a, b) => weight(b) / ((served.get(b) ?? 0) + 1) - weight(a) / ((served.get(a) ?? 0) + 1) || rank(a) - rank(b));
    const subject = open[0] as string;
    const index = served.get(subject) ?? 0;
    served.set(subject, index + 1);
    out.push((groups.get(subject) as readonly PackCandidate[])[index]?.noteId as string);
  }
}

/** Packs the day: who is asked, in what order, and who the room left out (RD-16, RD-22). */
export function packDay(input: PackInput): PackResult {
  const { candidates, subjects, putFirst, room } = input;
  const weight = (c: PackCandidate): number => subjects.get(c.subject)?.weight ?? 0;
  const part = (c: PackCandidate): PlanPart => (weight(c) === 0 ? "very_low" : putFirst.has(c.noteId) ? "put_first" : "rest");
  const parts = new Map(candidates.map((c) => [c.noteId, part(c)] as const));
  const inPart = (p: PlanPart): PackCandidate[] => candidates.filter((c) => part(c) === p);
  const shares = new Map<string, number>();

  let pickedPutFirst: Map<string, PackCandidate[]>;
  let pickedRest: Map<string, PackCandidate[]>;
  let pickedVeryLow: PackCandidate[];
  if (candidates.reduce((n, c) => n + c.minutes, 0) <= room + EPS) {
    // Everything fits: everything is asked.
    pickedPutFirst = groupBySubject(inPart("put_first"));
    pickedRest = groupBySubject(inPart("rest"));
    pickedVeryLow = [...inPart("very_low")].sort(byUrgency);
  } else {
    let left = room;
    const first = fill(inPart("put_first"), subjects, left);
    left -= first.used;
    const rest = fill(inPart("rest"), subjects, left);
    left -= rest.used;
    for (const [s, minutes] of [...first.shares, ...rest.shares]) shares.set(s, minutes);
    pickedPutFirst = first.picked;
    pickedRest = rest.picked;
    // Very Low takes only what everything else leaves; a put-first subject's candidates are tried first.
    pickedVeryLow = [];
    const veryLow = [...inPart("very_low")].sort((a, b) => Number(putFirst.has(b.noteId)) - Number(putFirst.has(a.subject)) || byUrgency(a, b));
    for (const c of veryLow) {
      if (c.minutes <= left + EPS) {
        left -= c.minutes;
        pickedVeryLow.push(c);
      }
    }
  }

  const order = [...turnOrder(pickedPutFirst, subjects), ...turnOrder(pickedRest, subjects), ...pickedVeryLow.map((c) => c.noteId)];
  const asked = new Set(order);
  const leftOut = candidates
    .filter((c) => !asked.has(c.noteId))
    .sort(
      (a, b) =>
        Number(putFirst.has(b.noteId)) - Number(putFirst.has(a.subject)) ||
        Number(weight(b) > 0) - Number(weight(a) > 0) ||
        byUrgency(a, b),
    )
    .map((c) => c.noteId);
  return { order, leftOut, parts, shares };
}
