// Which item an entry's next item is (PD-17, PD-19): after a miss, a variant of the item that was missed; otherwise the first item of the
// entry's rung that has not been written yet, or, when every item of the rung has been used, a variant of the latest one. A pure function
// of the ladder, the entry's items and its attempts, so the item writer and the Practice page read the same answer. A bank or outside
// problem that also needs a concept the user has not started is replaced, on any rung but a mixed one, by a problem the app writes on
// the same idea (partners.ts; on a mixed rung the other skill is the point, so the problem waits instead).
import type { ItemSpec, Recipe } from "../../shared/practice.ts";
import type { AttemptRow, ItemRow } from "./items.ts";
import type { EntryRow, RungRow } from "./store.ts";

export interface ItemPlan {
  rung: number;
  /** Which item of the rung's list this is (from 1). A variant carries its original's slot. */
  slot: number;
  spec: ItemSpec;
  kind: "ladder" | "variant";
  /** For a variant: the item whose idea it keeps. */
  variantOf: ItemRow | null;
}

/** The ladder's top rung number; 0 when the ladder is not planned. */
export const topRung = (rungs: readonly RungRow[]): number => rungs.reduce((top, r) => Math.max(top, r.number), 0);

/**
 * The rung the entry's next item belongs to: a mastered entry's upkeep uses its top rung; a climbing or new entry uses the rung it is on,
 * kept inside the ladder.
 */
export function workingRung(entry: Pick<EntryRow, "phase" | "rung">, rungs: readonly RungRow[]): number {
  const top = topRung(rungs);
  return entry.phase === "mastered" ? top : Math.min(Math.max(entry.rung, 1), top);
}

/** An item that is out of the ladder: withdrawn (its ladder was planned again) or set aside. */
const unusable = (i: ItemRow): boolean => i.state === "set_aside" || i.state === "withdrawn";

/** Whether an item still holds its place in the rung's list. A set-aside problem of a site or the bank is never used again; a written one is written anew. */
const holdsSlot = (i: ItemRow): boolean => i.state !== "withdrawn" && !(i.state === "set_aside" && i.spec.origin === "written");

/**
 * A spec for a variant when the latest item cannot be varied as it is: an outside problem, which the app cannot invent another of
 * (it never writes an outside problem from memory), and a problem of the bank. The variant is a problem the app writes about the same
 * idea, done in the app.
 */
function writtenVariantSpec(spec: ItemSpec, recipe: Recipe | null): ItemSpec {
  const inApp = recipe?.workspaces.find((w) => w !== "outside_site") ?? "text_box";
  const checks = spec.workspace === inApp ? spec.checks : inApp === "text_box" || inApp === "paper" ? (["judge"] as ItemSpec["checks"]) : spec.checks;
  return {
    ...spec,
    origin: "written",
    bank: null,
    name: null,
    url: null,
    like: `A new problem about the same idea as "${spec.name ?? spec.bank ?? "the last one"}": ${spec.insight}`,
    modelledOn: spec.origin === "bank" ? spec.bank : spec.modelledOn,
    workspace: inApp,
    checks: [...checks],
  };
}

/**
 * A spec for a bank problem the user was already given as itself for another skill: a new problem the app writes on the same idea, modelled
 * on it, in the same place and with the same checks. An item done on an outside site is done in the app instead, as for a variant.
 */
function modelledSpec(spec: ItemSpec, recipe: Recipe | null): ItemSpec {
  if (spec.workspace === "outside_site") return writtenVariantSpec(spec, recipe);
  return {
    ...spec,
    origin: "written",
    bank: null,
    name: null,
    url: null,
    like: `A new problem on the same idea as the bank problem "${spec.bank ?? ""}", which another skill already gives as itself: ${spec.insight}`,
    modelledOn: spec.bank,
  };
}

/**
 * A spec for a bank or outside problem that also needs a concept the user has not started: a problem the app writes on the same idea,
 * with only what the user has started, in the app.
 */
function startedOnlySpec(spec: ItemSpec, recipe: Recipe | null): ItemSpec {
  const base = spec.workspace === "outside_site" ? writtenVariantSpec(spec, recipe) : { ...spec, origin: "written" as const, bank: null, name: null, url: null, modelledOn: spec.origin === "bank" ? spec.bank : spec.modelledOn };
  return {
    ...base,
    alsoUses: null,
    like: `A new problem on the same idea as "${spec.name ?? spec.bank ?? "the planned problem"}", which also needs a concept the learner has not started; use only this skill and what it builds on: ${spec.insight}`,
  };
}

/**
 * The item whose variant the entry's next item is (PD-11, PD-19): the entry's latest result that counts is a miss (Give up too) on the rung it
 * works at now, and no variant of that item is waiting or done. A pass or a pass after hints answers the miss, and a contest that turned the
 * miss into a pass does too (`attempts` count as their latest changed regrade says). A result after Study or for nothing leaves it standing.
 * Null when no variant is due.
 */
export function missedItemAwaitingVariant(entry: EntryRow, rungs: readonly RungRow[], items: readonly ItemRow[], attempts: readonly AttemptRow[]): ItemRow | null {
  const latest = [...attempts].reverse().find((a) => a.countedAs === "pass" || a.countedAs === "assisted" || a.countedAs === "miss");
  if (latest === undefined || latest.countedAs !== "miss" || rungs.length === 0) return null;
  const item = items.find((i) => i.id === latest.itemId);
  if (item === undefined || item.rung !== workingRung(entry, rungs)) return null;
  // A variant that is waiting, being done or done answers it; one that was withdrawn (its ladder was planned again) or set aside does not.
  const answered = items.some((i) => i.variantOf === item.id && i.state !== "withdrawn" && i.state !== "set_aside");
  return answered ? null : item;
}

/**
 * The entry's next item, or null when its ladder is not planned. `missed` is the item a variant is due for (`missedItemAwaitingVariant`).
 * `givenElsewhere` holds the bank problems other skills were already given as themselves (`bankGivenElsewhere`): a rung that names one gets
 * a new problem modelled on it, so the user never meets the same problem under two skills. `needsUnstarted` says whether a bank or outside
 * problem also needs a concept the user has not learned (`unlearnedNeeds`).
 */
export function nextItemPlan(
  entry: EntryRow,
  rungs: readonly RungRow[],
  items: readonly ItemRow[],
  missed: ItemRow | null = null,
  givenElsewhere: ReadonlySet<string> = new Set(),
  needsUnstarted: (spec: ItemSpec) => boolean = () => false,
): ItemPlan | null {
  if (rungs.length === 0) return null;
  const number = workingRung(entry, rungs);
  const rung = rungs.find((r) => r.number === number);
  if (rung === undefined) return null;
  if (missed !== null) {
    // A miss is answered by a variant of the missed item: the same idea with a new surface, written with what the conversation found (PD-19).
    const base = missed.spec;
    return { rung: number, slot: missed.slot, spec: base.origin === "written" ? base : writtenVariantSpec(base, entry.recipe), kind: "variant", variantOf: missed };
  }
  const here = items.filter((i) => i.rung === number && i.kind === "ladder" && !i.variantOf);
  const taken = new Set(here.filter(holdsSlot).map((i) => i.slot));
  const free = rung.items.findIndex((_, idx) => !taken.has(idx + 1));
  if (free >= 0) {
    const spec = rung.items[free] as ItemSpec;
    const repeat = spec.origin === "bank" && spec.bank !== null && givenElsewhere.has(spec.bank);
    const early = rung.kind !== "mixed" && spec.origin !== "written" && needsUnstarted(spec);
    return { rung: number, slot: free + 1, spec: repeat ? modelledSpec(spec, entry.recipe) : early ? startedOnlySpec(spec, entry.recipe) : spec, kind: "ladder", variantOf: null };
  }
  // Every item of the rung is used: a variant of the latest one that is not set aside, so the user always has a next item.
  const last = [...items].reverse().find((i) => i.rung === number && !unusable(i));
  const slot = last?.slot ?? rung.items.length;
  const base = last?.spec ?? (rung.items[slot - 1] as ItemSpec);
  const keepsKind = base.origin === "written";
  return { rung: number, slot, spec: keepsKind ? base : writtenVariantSpec(base, entry.recipe), kind: "variant", variantOf: last ?? null };
}
