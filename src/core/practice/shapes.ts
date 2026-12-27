// The Practice planner's two output shapes and the checks code runs on them (R23). A shape with a problem goes back to the
// planner once, inside the same call; an answer refused twice fails the step (planner.ts shows it with Try again).
//
// Step 1 (PD-13) answers for the whole subject: its sources, the problems found for the bank, a recipe for every Apply concept,
// and the capstones. Step 2 (PD-44) answers for one section: each entry's ladder.
import * as z from "zod/v4";
import { defineShape, prose } from "../calls/output-shape.ts";
import {
  CHECKS,
  RUNG_KINDS,
  WORKSPACES,
  type Allowed,
  type Check,
  type PlanSource,
  type PracticePlanAnswer,
  type ProblemIdeas,
  type Recipe,
  type RungSpec,
  type Workspace,
} from "../../shared/practice.ts";
import { studiedStartRung } from "./start.ts";
import type { SkillOption, SkillEvidence } from "./overlap.ts";
import { hostOf, normalizeUrl, problemKeys, taskName } from "./store.ts";

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// ---- Recipes ----------------------------------------------------------------------------------------------

export const recipeSchema = z.object({
  workspaces: z.array(z.enum(WORKSPACES)).min(1).describe("Where the user does the work: text_box (a typed answer), code_box (code typed in the app, with a Run button), paper (the user works on paper and adds a photo) or outside_site (the user works on a site and reports back)."),
  checks: z
    .array(z.enum(CHECKS))
    .min(1)
    .describe("How the work is judged: answer_key (on text_box or paper: a final answer, given on a tab of its own, checked against the key by its meaning; alone it counts only the final answer, with judge a named part of the working is marked too), tests (the user's code run against tests in a container; needs code_box), outside_verdict (the outside site's own verdict, which the user passes on; needs outside_site), judge (a model scores the work against key points), ticks (the user ticks which key points their work had; only where nothing else can read the work, such as paper)."),
  codeLanguage: z.string().nullable().describe("The language of the code box, by its id (for example python), when workspaces has code_box; otherwise null."),
  microphone: z.boolean().describe("True when the user may speak the answer into the text box (needs text_box)."),
  sources: z.array(z.string()).describe("The addresses of the sources (from your sources list) whose problems the items come from. Empty when the app writes every problem itself."),
  reason: prose.min(8).describe("Why this recipe fits the skill, in one plain line to the learner."),
});

/** What a recipe may use: the switches and containers, and the sources the plan lists (as normalized addresses). */
export interface RecipeContext {
  allowed: Allowed;
  sourceUrls: ReadonlySet<string>;
  /** An existing recipe can keep its site's verdict on its own. */
  saved?: Recipe | null;
}

/** Everything wrong with one recipe, one plain sentence each; `at` says where it is ("recipes.two-pointers"). */
export function recipeProblems(recipe: Recipe, at: string, ctx: RecipeContext): string[] {
  const problems: string[] = [];
  const ws = new Set<Workspace>(recipe.workspaces);
  const checks = new Set<Check>(recipe.checks);
  if (ws.size !== recipe.workspaces.length) problems.push(`${at}: a workspace is listed twice.`);
  if (checks.size !== recipe.checks.length) problems.push(`${at}: a check is listed twice.`);
  const a = ctx.allowed;
  if (ws.has("outside_site") && !a.outsideSites) problems.push(`${at}: the learner turned outside sites off, so outside_site is not allowed.`);
  if (ws.has("paper") && !a.paper) problems.push(`${at}: the learner turned paper off, so paper is not allowed.`);
  if (ws.has("code_box")) {
    if (!a.codeBox) problems.push(`${at}: the code box is not allowed for this subject (it is switched off, or the subject has no checking container).`);
    else if (recipe.codeLanguage === null || !a.languages.includes(recipe.codeLanguage)) problems.push(`${at}: the code box needs codeLanguage set to one of: ${a.languages.join(", ")}.`);
  } else if (recipe.codeLanguage !== null) problems.push(`${at}: codeLanguage is set but the recipe has no code_box.`);
  if (ws.has("code_box") && !checks.has("tests")) problems.push(`${at}: a recipe with code_box needs the check "tests".`);
  if (checks.has("tests") && !ws.has("code_box")) problems.push(`${at}: the check "tests" runs the user's code, so the recipe needs code_box.`);
  if (checks.has("outside_verdict") && !ws.has("outside_site")) problems.push(`${at}: the check "outside_verdict" needs the workspace outside_site.`);
  const keptVerdict = ctx.saved?.checks.includes("outside_verdict") && !ctx.saved.checks.includes("judge");
  // Only in a course with code can a right verdict so often hide a wrong method; in any other the planner decides (recipe-blocks.ts; the user, 2026-12-26).
  if (checks.has("outside_verdict") && !checks.has("judge") && !keptVerdict && a.languages.length > 0)
    problems.push(`${at}: include judge alongside outside_verdict so the learner's work is checked too.`);
  if (checks.has("ticks") && !ws.has("paper")) problems.push(`${at}: the check "ticks" is only for work nothing else can read, which is paper.`);
  if (recipe.microphone && (!a.microphone || !ws.has("text_box"))) problems.push(`${at}: the microphone needs the text_box workspace, and the learner must not have turned it off.`);
  if (ws.has("outside_site") && recipe.sources.length === 0) problems.push(`${at}: outside_site needs at least one source from your sources list.`);
  for (const s of recipe.sources) {
    const n = normalizeUrl(s);
    if (n === null || !ctx.sourceUrls.has(n)) problems.push(`${at}: the source "${s}" is not in your sources list.`);
  }
  return problems;
}

/** Normalized addresses of a plan's sources. */
export const sourceUrlSet = (sources: readonly Pick<PlanSource, "url">[]): Set<string> => new Set(sources.flatMap((s) => normalizeUrl(s.url) ?? []));

// ---- Problems found on sites and in files -------------------------------------------------------------------

const needsDescription = "Work through a solution. List every course concept the learner must already know to find the answer whichever way they solve it, including any the problem never names.";

export const problemFields = {
  needs: z.array(z.string()).describe(needsDescription),
  practises: z.array(z.string()).min(1, "Name at least one concept this problem practises.").describe("The course concepts this problem is good practice for."),
  otherWays: z.array(z.string()).describe("Other course concepts that each solve the problem in place of what it practises, or an empty list."),
  beyond: prose.trim().min(1, "Name the missing piece or give null.").nullable().describe("In one short phrase, what the learner would have to be told: a theorem, a formula, a notation or a library call the answer needs, which neither this course nor the problem's statement gives. Otherwise null. The insight the problem is there for is never this: a learner who has the concepts in needs can work it out from the problem."),
};

export const PROBLEM_IDEAS = `Use course keys for needs, practises and otherWays. If two skills are needed together and the problem practises both, put both in needs and practises. If either solves it alone and it practises both equally well, put both in practises and neither in needs. A method in otherWays never belongs in needs.`;

export function problemIdeaChecks(p: ProblemIdeas, at: string, concepts: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const k of problemKeys(p)) if (!concepts.has(k)) problems.push(`${at}: replace "${k}" with a concept key from this course.`);
  for (const k of p.otherWays) if (p.needs.includes(k)) problems.push(`${at}: keep "${k}" in needs if every solution requires it or in otherWays if it is an alternative.`);
  return problems;
}

// ---- Step 1: the subject (PD-13) ---------------------------------------------------------------------------------------

const keySchema = (what: string) => z.string().regex(KEY, `a key is lowercase words joined by dashes, such as past-tense, cell-division or two-pointers`).describe(what);

export const step1Schema = z.object({
  paragraph: prose.min(20).describe("One short paragraph to the learner, as 'you': how this subject will be practised, and why."),
  sources: z
    .array(
      z.object({
        url: z.string().describe("The source's web address, starting with https://."),
        title: prose.min(2).describe("Its name."),
        origin: z.enum(["user", "found"]).describe('"user" for a link the learner gave (every one of them must be listed); "found" for a site you found.'),
        offers: prose.min(8).describe("What it offers, in one plain line."),
        checksAnswers: z.boolean().describe("True when the site checks answers itself, as a site with an automatic grader does."),
        account: z.enum(["none", "sign_in", "paid"]).describe("What the site needs: nothing, a free sign-in, or a paid plan."),
        canRead: z
          .enum(["yes", "no", "unknown"])
          .describe('Whether the app can read the site\'s pages. "yes" only if read_page read one of its pages in this call; "no" only if read_page was refused on it in this call; "unknown" when you did not try it. Never get around a refusal.'),
      }),
    )
    .describe("The sources you will use: every link the learner gave, and the sites you found. Empty when you will use none."),
  bank: z
    .array(
      z.object({
        key: keySchema("A short name for the problem, such as verb-endings, balance-the-equation or two-sum."),
        source: z.string().describe("The address of the source (from your sources list) it was found on."),
        title: prose.min(2),
        url: z.string().describe("The problem's own web address."),
        summary: prose.min(8).describe("What it asks, in one line."),
        ...problemFields,
        difficulty: z.number().int().min(1).max(5).describe("Your guess at its difficulty, from 1 (easiest) to 5 (hardest)."),
        needsFigure: z.boolean().describe("True when the problem needs a figure."),
      }),
    )
    .describe("Problems you found on sites and lists that are good for this subject, for the problem bank. Empty when you found none. Name only problems you saw."),
  recipes: z
    .array(z.object({
      concept: z.string().describe("The key of an Apply concept."),
      recipe: recipeSchema,
      task: prose.trim().min(3).describe("The task in a short action phrase, including language or proof where relevant."),
      reuse: z.number().int().positive().nullable().optional().describe("The existing skill id for this task on this note. Null for a new task."),
      target: z.number().int().positive().nullable().optional().describe("Last rung this course needs passed on a reused skill, including any new rungs above the top."),
    }))
    .describe("One recipe for every Apply concept, in teaching order: exactly one for each, none for any other concept."),
  capstones: z
    .array(
      z.object({
        key: keySchema("A short name for the capstone, such as short-essay, whole-proof or whole-url-shortener."),
        title: prose.min(2).describe('The capstone\'s name, such as "Whole essays: Argument", "Whole proofs: Induction" or "Whole designs: Caching".'),
        needs: z.array(z.string()).min(1).describe("The keys of the Apply concepts it needs, from any section."),
        recipe: recipeSchema,
        why: prose.min(8).describe("Why the subject has this capstone, in one line to the learner."),
      }),
    )
    .describe("Capstones: whole problems that use many skills at once. Only where the subject's ideas combine into a larger piece of work (any large piece of work that fits the subject: an essay, a proof, a program, a design, a translation). Empty when none fit."),
  noCapstones: prose.nullable().describe("When capstones is empty: why the subject has none, in one plain line to the learner. When capstones has some: null."),
});

/** What the step 1 checks need to know about the subject. */
export interface Step1Context {
  others?: ReadonlyMap<string, readonly SkillOption[]>;
  /** The keys of the subject's Apply concepts, in teaching order. */
  applyKeys: readonly string[];
  /** The keys of every concept of the course (a bank problem may use one that is not Apply). */
  conceptKeys: ReadonlySet<string>;
  allowed: Allowed;
  /** The links the learner gave. */
  userLinks: readonly string[];
  /** What read_page did in this call, by host. */
  reads: PageReads;
  /** The keys of the problems already in the bank from the learner's files: a problem found on a site may not take one. */
  fileKeys?: ReadonlySet<string>;
}

/** An address without its scheme, for comparing two forms of one page; null when it is not a web address. */
function pageOf(address: string): string | null {
  return normalizeUrl(address)?.replace(/^https?:\/\//, "") ?? null;
}

/**
 * The pages read_page tried in one call, by site and by address: the tool notes each, so a source's "canRead" can be checked against its
 * site and an item's problem against its own page.
 */
export class PageReads {
  private readonly ok = new Set<string>();
  private readonly refused = new Set<string>();
  private readonly pages = new Set<string>();
  note(address: string, ok: boolean): void {
    const host = hostOf(address);
    if (host !== null) (ok ? this.ok : this.refused).add(host);
    const page = pageOf(address);
    if (ok && page !== null) this.pages.add(page);
  }
  read(host: string): boolean {
    return this.ok.has(host);
  }
  /** Whether this very page was read, http or https alike; for an address with no query, a read of it with a query counts too. */
  readPage(address: string): boolean {
    const want = pageOf(address);
    if (want === null) return false;
    return [...this.pages].some((p) => p === want || (!want.includes("?") && p.split("?")[0] === want));
  }
  wasRefused(host: string): boolean {
    return this.refused.has(host);
  }
  tried(host: string): boolean {
    return this.ok.has(host) || this.refused.has(host);
  }
}

/** Everything wrong with a step 1 answer, one plain sentence each; empty when it passes. */
export function step1Problems(answer: PracticePlanAnswer, ctx: Step1Context): string[] {
  const problems: string[] = [];
  const urls = new Set<string>();
  answer.sources.forEach((s, i) => {
    const at = `sources.${i} (${s.title})`;
    const n = normalizeUrl(s.url);
    if (n === null) {
      problems.push(`${at}: "${s.url}" is not a web address (it must start with https://).`);
      return;
    }
    if (urls.has(n)) problems.push(`${at}: the address is listed twice.`);
    urls.add(n);
    const host = hostOf(s.url) ?? "";
    const tried = ctx.reads.tried(host);
    if (s.canRead === "yes" && !ctx.reads.read(host)) problems.push(`${at}: canRead is "yes" but read_page did not read any page of ${host} in this call. Read one, or use "unknown".`);
    if (s.canRead === "no" && !ctx.reads.wasRefused(host)) problems.push(`${at}: canRead is "no" but read_page was not refused on ${host} in this call. Try read_page, or use "unknown".`);
    if (s.canRead === "unknown" && tried) problems.push(`${at}: read_page tried ${host} in this call, so canRead must say what happened ("yes" or "no").`);
  });
  const userUrls = new Set(ctx.userLinks.flatMap((u) => normalizeUrl(u) ?? []));
  for (const link of ctx.userLinks) {
    const n = normalizeUrl(link);
    const listed = answer.sources.find((s) => normalizeUrl(s.url) === n);
    if (listed === undefined) problems.push(`The learner's link ${link} is not in your sources list. List every link the learner gave, with origin "user".`);
    else if (listed.origin !== "user") problems.push(`${link} is a link the learner gave, so its origin is "user".`);
  }
  answer.sources.forEach((s, i) => {
    const n = normalizeUrl(s.url);
    if (s.origin === "user" && n !== null && !userUrls.has(n)) problems.push(`sources.${i} (${s.title}): the origin is "user" but the learner gave no such link; a site you found has origin "found".`);
  });

  const bankKeys = new Set<string>();
  answer.bank.forEach((p, i) => {
    const at = `bank.${i} (${p.key})`;
    if (bankKeys.has(p.key)) problems.push(`${at}: the key is used for two problems.`);
    if (ctx.fileKeys?.has(p.key) === true) problems.push(`${at}: the key is already a problem of the learner's own files, which are in the bank. Give a problem of a site its own key.`);
    bankKeys.add(p.key);
    const source = normalizeUrl(p.source);
    if (source === null || !urls.has(source)) problems.push(`${at}: its source "${p.source}" is not in your sources list.`);
    if (normalizeUrl(p.url) === null) problems.push(`${at}: its address "${p.url}" is not a web address.`);
    problems.push(...problemIdeaChecks(p, at, ctx.conceptKeys));
  });

  const sourceUrls = urls;
  const recipeCtx: RecipeContext = { allowed: ctx.allowed, sourceUrls };
  const wanted = new Set(ctx.applyKeys);
  const seen = new Set<string>();
  answer.recipes.forEach((r) => {
    if (!wanted.has(r.concept)) problems.push(`recipes: "${r.concept}" is not an Apply concept of this course; give recipes only for the Apply concepts.`);
    else if (seen.has(r.concept)) problems.push(`recipes: "${r.concept}" has two recipes.`);
    seen.add(r.concept);
    if (!r.task?.trim()) problems.push(`${r.concept}: name the task in a few words.`);
    const options = ctx.others?.get(r.concept) ?? [];
    const same = options.find((o) => taskName(o.task).toLowerCase() === taskName(r.task ?? "").toLowerCase());
    if (r.reuse != null) {
      const skill = options.find((o) => o.entry === r.reuse);
      if (!skill) problems.push(`${r.concept}: reuse must name a skill listed for this concept's note.`);
      else {
        if (skill !== same) problems.push(`${r.concept}: keep the existing skill's task.`);
        if (skill.recipe && skill.recipe.codeLanguage !== r.recipe.codeLanguage) problems.push(`${r.concept}: these code requirements differ.`);
        if (skill.current && skill.holders.length === 1) problems.push(...recipeProblems(r.recipe, `recipes.${r.concept}`, { ...recipeCtx, saved: skill.recipe }));
        if (skill.ladder.length && r.target == null) problems.push(`${r.concept}: give this course's target rung.`);
      }
    } else {
      if (same) problems.push(`${r.concept}: this task already exists on the note. Reuse skill ${same.entry}.`);
      if (r.target != null) problems.push(`${r.concept}: a new task has no target until its ladder is planned.`);
      problems.push(...recipeProblems(r.recipe, `recipes.${r.concept}`, recipeCtx));
    }
  });
  for (const k of ctx.applyKeys) if (!seen.has(k)) problems.push(`recipes: the Apply concept "${k}" has no recipe.`);

  const capKeys = new Set<string>();
  answer.capstones.forEach((c) => {
    const at = `capstones.${c.key}`;
    if (capKeys.has(c.key)) problems.push(`${at}: the key is used for two capstones.`);
    capKeys.add(c.key);
    if (ctx.conceptKeys.has(c.key)) problems.push(`${at}: the key is a concept's key; give a capstone its own key.`);
    for (const k of c.needs) if (!wanted.has(k)) problems.push(`${at}: it needs "${k}", which is not an Apply concept of this course.`);
    if (new Set(c.needs).size !== c.needs.length) problems.push(`${at}: a skill is listed twice in needs.`);
    problems.push(...recipeProblems(c.recipe, at, recipeCtx));
  });
  if (answer.capstones.length === 0 && (answer.noCapstones ?? "").trim() === "") problems.push('noCapstones: with no capstones, say why in one line ("noCapstones"), as a subject whose ideas do not combine into a larger piece of work may have none.');
  if (answer.capstones.length > 0 && answer.noCapstones !== null) problems.push("noCapstones: the plan has capstones, so noCapstones must be null.");
  return problems;
}

/** The step 1 shape for one call, with the checks for one subject. */
export function step1Shape(ctx: Step1Context) {
  return defineShape({
    name: "give_practice_plan",
    description: "Give the finished practice plan for the subject: its sources, the problems found for the bank, a recipe for every Apply concept, and the capstones.",
    schema: step1Schema,
    extraChecks: (answer) => step1Problems(answer as PracticePlanAnswer, ctx),
  });
}

// ---- Step 2: a section's ladders (PD-44) -----------------------------------------------------------------------------------

export const itemSchema = z.object({
  origin: z.enum(["bank", "outside", "written"]).describe('"bank": a problem of the problem bank; "outside": a problem on an outside site that is not in the bank, by name and address; "written": the app writes the problem.'),
  bank: z.string().nullable().describe('For "bank": the problem\'s key from the bank list. Otherwise null.'),
  name: prose.nullable().describe('For "outside": the problem\'s name. Otherwise null.'),
  url: z.string().nullable().describe('For "outside": the problem\'s web address. Otherwise null.'),
  like: prose.nullable().describe('For "written": what the problem should be like (its setting, its size, what it asks), in a sentence or two. Otherwise null.'),
  insight: prose.min(8).describe("The insight this item needs: what the learner must notice or know, in one line."),
  varies: z.string().nullable().describe('The earlier item of this ladder it varies, as "rung.item" counted from 1 (for example "2.1"), or null.'),
  modelledOn: z.string().nullable().describe("The key of a bank problem a written item is modelled on, or null."),
  workspace: z.enum(WORKSPACES).describe("Where the user does this item; one of the entry's recipe."),
  checks: z.array(z.enum(CHECKS)).min(1).describe("How this item is checked; each one of the entry's recipe."),
  codeAnswer: z
    .boolean()
    .nullable()
    .optional()
    .describe("For an item done on an outside site: true when the answer the learner reports is code (a programming problem), false when it is words, a number or a worked answer (a language exercise, a science or maths problem). Otherwise null."),
  alsoUses: z
    .array(z.string())
    .nullable()
    .optional()
    .describe(`For "outside" and "written", take the problem as described. ${needsDescription} Give the keys except for this entry's own, or an empty list if none. For "bank" give null.`),
});

export const step2Schema = z.object({
  entries: z
    .array(
      z.object({
        task: prose.trim().min(3).nullable().optional().describe("For a concept without a task, name the task in a short action phrase."),
        reuse: z.number().int().positive().nullable().optional().describe("Only for a concept without a task. The skill id on this note to use."),
        target: z.number().int().positive().nullable().optional().describe("The last rung the course needs on the reused ladder."),
        entry: z.string().describe("The key of one of the section's entries."),
        recipe: recipeSchema.nullable().describe("For an entry whose recipe is marked 'not set yet': the recipe you propose for it. For every other entry: null."),
        rungs: z
          .array(z.object({ kind: z.enum(RUNG_KINDS).describe("plain: the skill shown plainly; varied: a new setting or new numbers; harder: more steps, a less usual case or, in a maths or programming course, an edge case or a tighter limit; disguised: the skill is not named; mixed: the skill together with other skills, unnamed."), items: z.array(itemSchema).min(1) }))
          .describe("The ladder, in order from the plainest rung to the hardest. You decide how many rungs, of which kinds, and how many items a rung holds."),
        start: z
          .object({
            rung: z.number().int().min(1).describe("The rung the learner starts on, counted from 1 (the plainest)."),
            reason: prose.describe("For a related skill or a start above rung 1, give the reason in one plain sentence to the learner as \"you\". Otherwise empty."),
            passes: z.array(z.number().int().positive()).optional().describe("The clean attempt ids on the related skill that demonstrate the lower demands. Empty if none."),
          })
          .describe("Where the learner starts on this ladder, judged from demonstrated demands, About me and the studied-before marks."),
      }),
    )
    .describe("One ladder for every entry of the section."),
});

export interface Step2Context {
  /** The section's entries and each one's recipe (null when the call must propose it); `studied` when its concept counts as studied before. */
  entries: readonly { key: string; position?: number; recipe: Recipe | null; studied?: boolean; related?: SkillEvidence[] | undefined; add?: number; startOnly?: number; options?: SkillOption[] }[];
  /** What can be served from the bank, what each problem needs and when the method must be checked. */
  bank: ReadonlyMap<string, { broken: boolean; figureMissing?: boolean; needs?: readonly string[]; otherWays?: readonly string[] }>;
  /** The broken problems' and links' addresses, as normalized addresses. */
  brokenUrls: ReadonlySet<string>;
  allowed: Allowed;
  /** The normalized addresses of the subject's sources. */
  sourceUrls: ReadonlySet<string>;
  /** The teaching position of every active concept, including those outside this section. */
  positions?: ReadonlyMap<string, number>;
}

export interface AnswerEntry {
  task?: string | null;
  reuse?: number | null;
  target?: number | null;
  entry: string;
  recipe: Recipe | null;
  rungs: { kind: RungSpec["kind"]; items: RungSpec["items"] }[];
  start: { rung: number; reason: string; passes?: number[] };
}

/** Everything wrong with a step 2 answer, one plain sentence each; empty when it passes. */
export function step2Problems(answer: { entries: readonly AnswerEntry[] }, ctx: Step2Context, lenient = false): string[] {
  const problems: string[] = [];
  const byKey = new Map(ctx.entries.map((e) => [e.key, e]));
  const seen = new Set<string>();
  for (const e of answer.entries) {
    const known = byKey.get(e.entry);
    if (known === undefined) {
      problems.push(`entries: "${e.entry}" is not an entry of this section.`);
      continue;
    }
    if (seen.has(e.entry)) problems.push(`entries: "${e.entry}" has two ladders.`);
    seen.add(e.entry);
    let recipe = known.recipe;
    const reuse = known.options?.find((o) => o.entry === e.reuse);
    if (e.reuse != null && !reuse) problems.push(`${e.entry}: reuse must name a listed skill on this note.`);
    if (known.options && !reuse) {
      if (!e.task) problems.push(`${e.entry}: name the new task.`);
      else if (known.options.some((o) => taskName(o.task).toLowerCase() === taskName(e.task!).toLowerCase())) problems.push(`${e.entry}: this task already exists. Reuse its skill.`);
    }
    if (reuse) {
      recipe = reuse.recipe;
      if (!e.target || e.rungs.length !== Math.max(0, e.target - reuse.ladder.length)) problems.push(`${e.entry}: give a target and just the rungs needed above the existing top.`);
    } else if (known.recipe === null) {
      if (e.recipe === null) {
        problems.push(`${e.entry}: its recipe is not set yet, so propose one.`);
        continue;
      }
      problems.push(...recipeProblems(e.recipe, `${e.entry}.recipe`, { allowed: ctx.allowed, sourceUrls: ctx.sourceUrls }));
      recipe = e.recipe;
    } else if (e.recipe !== null) {
      problems.push(`${e.entry}: it already has a recipe; leave "recipe" null.`);
    }
    if (known.add && e.rungs.length !== known.add) problems.push(`${e.entry}: add exactly ${known.add} rungs above the current top.`);
    const count = known.startOnly ?? e.rungs.length;
    if (known.startOnly && e.rungs.length) problems.push(`${e.entry}: only suggest a start. Return an empty rungs list.`);
    if (!reuse && !known.add) {
      if (e.start.rung > count) problems.push(`${e.entry}: start rung ${e.start.rung} is not on its ladder of ${count} ${count === 1 ? "rung" : "rungs"}.`);
      else if ((e.start.rung > 1 || known.related) && (e.start.reason.trim().length < 10 || /[\r\n]/.test(e.start.reason))) problems.push(`${e.entry}: this start needs its reason, one sentence to the learner.`);
      const clean = new Set(known.related?.flatMap((p) => p.results).filter((a) => a.result === "pass").map((a) => a.attempt));
      const passes = e.start.passes ?? [];
      if (passes.some((id) => !clean.has(id))) problems.push(`${e.entry}: cite only clean pass attempt ids from this skill's related work.`);
      if (known.related && e.start.rung > (known.studied ? studiedStartRung(count) : 1) && passes.length === 0)
        problems.push(`${e.entry}: give the clean pass attempt ids that show the lower demands or start at the first unproven demand.`);
      if (known.studied === true && e.start.rung < studiedStartRung(count))
        problems.push(`${e.entry}: its concept is marked studied before, so it starts at least on its middle rung, rung ${studiedStartRung(count)}.`);
    }
    if (recipe === null) continue;
    const position = ctx.positions?.get(e.entry) ?? known.position;
    const usedBank = new Set<string>();
    e.rungs.forEach((rung, ri) => {
      rung.items.forEach((item, ii) => {
        const at = `${e.entry} rung ${ri + 1} item ${ii + 1}`;
        if (!recipe.workspaces.includes(item.workspace)) problems.push(`${at}: the workspace ${item.workspace} is not in the entry's recipe (${recipe.workspaces.join(", ")}).`);
        for (const c of item.checks) if (!recipe.checks.includes(c)) problems.push(`${at}: the check ${c} is not in the entry's recipe (${recipe.checks.join(", ")}).`);
        if (item.checks.includes("tests") && item.workspace !== "code_box") problems.push(`${at}: the check "tests" needs the workspace code_box.`);
        if (item.workspace === "code_box" && !item.checks.includes("tests")) problems.push(`${at}: an item done in the code box is checked by tests, so its checks must include "tests".`);
        if (item.checks.includes("outside_verdict") && item.workspace !== "outside_site") problems.push(`${at}: the check "outside_verdict" needs the workspace outside_site.`);
        if (item.workspace === "outside_site" && recipe.checks.includes("outside_verdict") && recipe.checks.includes("judge")
          && (!item.checks.includes("outside_verdict") || !item.checks.includes("judge")))
          problems.push(`${at}: use both outside_verdict and judge for this item on the site.`);
        if (item.checks.includes("ticks") && item.workspace !== "paper") problems.push(`${at}: the check "ticks" needs the workspace paper (the work stays on paper and the learner ticks the reference's key points).`);
        // A key is read only beside a final answer given in the app, which only text_box and paper ask for (fair judging).
        if (item.checks.includes("answer_key") && item.workspace !== "text_box" && item.workspace !== "paper") problems.push(`${at}: the check "answer_key" needs the workspace text_box or paper, where the learner gives a final answer in the app.`);
        const row = item.origin === "bank" && item.bank !== null ? ctx.bank.get(item.bank) : undefined;
        if (item.origin === "bank") {
          if (item.bank === null || row === undefined) problems.push(`${at}: "bank" must name a problem key from the bank list; "${item.bank ?? ""}" is not one.`);
          else if (row.broken) problems.push(`${at}: the problem "${item.bank}" is marked broken; never use it.`);
          else if (row.figureMissing === true) problems.push(`${at}: the problem "${item.bank}" needs a figure the app could not keep, so it cannot be served as itself. Use it only as a model (origin "written", modelledOn).`);
          else if (usedBank.has(item.bank)) problems.push(`${at}: the problem "${item.bank}" is used twice in this ladder.`);
          else if (row.otherWays?.includes(e.entry) && !item.checks.includes("judge"))
            problems.push(`${at}: include judge to check the method or choose a problem that requires this skill.`);
          if (item.bank !== null) usedBank.add(item.bank);
        } else if (item.origin === "outside") {
          const n = item.url === null ? null : normalizeUrl(item.url);
          if ((item.name ?? "").trim() === "" || n === null) problems.push(`${at}: an outside problem needs its name and its web address.`);
          else if (ctx.brokenUrls.has(n)) problems.push(`${at}: the link ${item.url} is marked broken; never use it.`);
          if (item.workspace !== "outside_site") problems.push(`${at}: an outside problem is done on its site, so the workspace is outside_site.`);
        } else {
          if ((item.like ?? "").trim().length < 10) problems.push(`${at}: a written problem needs "like", saying what it should be like.`);
          if (item.workspace === "outside_site") problems.push(`${at}: a problem the app writes cannot be done on an outside site.`);
        }
        if (item.origin !== "bank") {
          if (item.alsoUses == null) problems.push(`${at}: list the other concepts this problem needs in alsoUses, using an empty list if there are none.`);
          for (const k of item.alsoUses ?? []) {
            if (k === e.entry) problems.push(`${at}: leave the entry's own concept out of alsoUses.`);
            else if (ctx.positions && !ctx.positions.has(k)) problems.push(`${at}: replace "${k}" in alsoUses with a concept key from this course.`);
          }
        }
        if (!lenient && rung.kind !== "mixed" && position !== undefined) {
          const needs = item.origin === "bank" ? row?.needs : item.alsoUses;
          const later = needs?.filter((k) => (ctx.positions?.get(k) ?? position) > position);
          if (later?.length) problems.push(`${at}: choose a problem that avoids later material (${later.join(", ")}) or move this one to a mixed rung at the top.`);
        }
        if (item.modelledOn !== null && !ctx.bank.has(item.modelledOn)) problems.push(`${at}: modelledOn "${item.modelledOn}" is not a problem key from the bank list.`);
        if (item.varies !== null) {
          const m = /^(\d+)\.(\d+)$/.exec(item.varies);
          const [r, i] = m === null ? [0, 0] : [Number(m[1]), Number(m[2])];
          const exists = r >= 1 && i >= 1 && r <= e.rungs.length && i <= (e.rungs[r - 1]?.items.length ?? 0);
          const earlier = r < ri + 1 || (r === ri + 1 && i < ii + 1);
          if (!exists || !earlier) problems.push(`${at}: varies "${item.varies}" must name an earlier item of this ladder, as "rung.item" (for example "1.1").`);
        }
      });
    });
  }
  for (const e of ctx.entries) if (!seen.has(e.key)) problems.push(`entries: the entry "${e.key}" has no ladder.`);
  return problems;
}

export function step2Shape(ctx: Step2Context) {
  // Ask once about teaching order (the user, 2026-12-21). The serving check covers a later concept on the rewrite.
  let lenient = false;
  return defineShape({
    name: "give_section_ladders",
    description: "Give the ladders of every entry of this section, rung by rung, and a recipe for each entry whose recipe is not set yet.",
    schema: step2Schema,
    extraChecks: (answer) => step2Problems(answer as { entries: AnswerEntry[] }, ctx, lenient),
    onRefused: () => { lenient = true; },
  });
}
