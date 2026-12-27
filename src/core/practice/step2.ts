// The Practice planner, step 2 (PD-44): one smaller call for one section. It plans the ladder of each of the section's
// entries, rung by rung: each rung's item is a bank problem, an outside problem (by name and address) or a problem the app writes
// (with what it should be like), with the insight it needs and the item it varies. The ladder is the same for any learner; the rung this
// learner starts on is suggested beside it, from About you and the studied-before marks (start.ts). For a concept a refine of the course
// added, which step 1 never saw, it also proposes the recipe. A job of its own, Ladder planning (practice_ladder_planner).
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { openCodeTool, withCodeRules } from "../containers/code-tool.ts";
import type { LearnerContext, LearnerSubject } from "../learner.ts";
import { wantsLines } from "../librarian/sifting.ts";
import { studyDayOf } from "../study-day.ts";
import type { PageDeps } from "../sources/page.ts";
import { CHECK_LABEL, WORKSPACE_LABEL, type Allowed, type Recipe, type RungSpec } from "../../shared/practice.ts";
import { readPageTool } from "./page-tool.ts";
import { RECIPE_BLOCKS } from "./recipe-blocks.ts";
import { PageReads, step2Shape } from "./shapes.ts";
import { fromText, type FileSourceRow } from "./files-store.ts";
import { deepestTaught, type Taught } from "../teach/taught.ts";
import { otherSkills, relatedSkills, type SkillEvidence, type SkillOption } from "./overlap.ts";
import { checkingHolders, hostOf, normalizeUrl, type BankRow, type CourseConcept, type EntryRow, type SourceRow } from "./store.ts";

export interface Step2Input {
  related?: ReadonlyMap<string, SkillEvidence[]>;
  options?: ReadonlyMap<string, SkillOption[]>;
  starts?: ReadonlyMap<string, readonly RungSpec[]>;
  known?: ReadonlyMap<string, Taught>;
  extend?: ReadonlyMap<string, readonly RungSpec[]>;
  learner: LearnerContext;
  subject: LearnerSubject;
  section: string;
  /** The section's entries, in teaching order; an entry with no recipe gets one proposed. */
  entries: readonly EntryRow[];
  /** The keys of the subject's concepts that count as studied before (a section's mark, or a concept's own tick). */
  studied: ReadonlySet<string>;
  /** The concepts of the section, and the prerequisites they name, for the notes on each skill. */
  concepts: readonly CourseConcept[];
  /** All of the subject's concepts, to name a prerequisite. */
  allConcepts: readonly CourseConcept[];
  /** The bank's problems (broken ones included, marked) and the subject's ticked sources. */
  bank: readonly BankRow[];
  /** The subject's practice files, which name where a problem of the bank came from. */
  files: readonly FileSourceRow[];
  sources: readonly SourceRow[];
  allowed: Allowed;
  words: string;
  /** The problems and links marked broken (PD-24): never picked. */
  broken: { problems: { key: string; title: string; url: string | null; reason: string }[]; links: { url: string; reason: string }[] };
}

export interface Step2Deps {
  call: CallDeps;
  page?: PageDeps;
}

/** One plain sentence for a recipe, as the screens say it: where the user works, and how the work is checked. */
export function recipeText(recipe: Recipe): string {
  const where = recipe.workspaces.map((w) => WORKSPACE_LABEL[w]).join(" or ");
  const how = recipe.checks.map((c) => CHECK_LABEL[c]).join(", and ");
  const code = recipe.codeLanguage === null ? "" : ` (${recipe.codeLanguage})`;
  const sentence = `${where}${code}${recipe.microphone ? ", with the microphone" : ""}; ${how}.`;
  return `${sentence[0]?.toUpperCase() ?? ""}${sentence.slice(1)}`;
}

/** Where the work of a recipe is done, in a few words, for a menu. */
const WHERE_SHORT: Record<Recipe["workspaces"][number], string> = {
  text_box: "In the app, typed",
  code_box: "In the app, code",
  paper: "On paper, with a photo",
  outside_site: "On an outside site",
};

/** How a recipe's work is checked, in a few words, for a menu. */
const CHECK_SHORT: Record<Recipe["checks"][number], string> = {
  answer_key: "an answer key",
  tests: "tests",
  outside_verdict: "the site's verdict",
  judge: "key points",
  ticks: "your own ticks",
};

/**
 * A recipe in a few words, short enough for a menu's line: "On leetcode.com; checked by the site's verdict and key points". An
 * outside site is named by its address, since which site it is matters to the user.
 */
export function recipeShort(recipe: Recipe): string {
  const hosts = [...new Set(recipe.sources.flatMap((s) => hostOf(s) ?? []))];
  const where = recipe.workspaces.map((w) => {
    if (w === "outside_site" && hosts.length > 0) return `On ${hosts.join(", ")}`;
    if (w === "code_box" && recipe.codeLanguage !== null) return `${WHERE_SHORT[w]} (${recipe.codeLanguage})`;
    return WHERE_SHORT[w];
  });
  const first = where[0] ?? WHERE_SHORT.text_box;
  const places = [first, ...where.slice(1).map((w) => `${w[0]?.toLowerCase() ?? ""}${w.slice(1)}`)].join(" or ");
  const checks = recipe.checks.map((c) => CHECK_SHORT[c]);
  const checked = checks.length <= 1 ? (checks[0] ?? "") : `${checks.slice(0, -1).join(", ")} and ${checks.at(-1)}`;
  return `${places}${recipe.microphone ? ", with the microphone" : ""}${checked === "" ? "" : `; checked by ${checked}`}`;
}

export const SECTION_SYSTEM = `You are the practice planner of a personal study app. You plan the ladders of one section of one subject, after another call has chosen each skill's recipe.

A ladder is an entry's problems in order, rung by rung. The rungs go from plain to hard, and you decide how many rungs the entry needs, of which kinds, and how many items a rung holds:
- plain: the skill shown plainly; the problem says what it is about.
- varied: the same idea in a new setting or with new numbers.
- harder: more steps, or a less usual case. In a maths or programming course: more steps, an edge case and, when the subject has such limits, a tighter time or space limit.
- disguised: the skill is not named and the problem does not look like the plain one.
- mixed: the skill together with one or more other skills, unnamed in the problem.
Rungs are levels of one skill. A skill needs only the rungs it really has; a small skill may have two, a large one six. Passing the top rung masters the skill.

Each item names where its problem comes from:
- "bank": a problem of the problem bank (give its key). The bank's problems are ordered by your own sense of difficulty, not the source's order. A problem of the learner's own files is served as itself, word for word, with its figure when it has one; give it the rung its difficulty and skills fit. When its file has no solution for it, the app writes the reference and marks it as its own. A problem that needs a figure the app could not keep cannot be served as itself: use it only as a model for written problems.
- "outside": a problem on an outside site that is not in the bank, by its name and web address. Use read_page and WebSearch to find real ones. Name only a problem you saw. If the app cannot read a site, you may still name a problem on it from what a search shows.
- "written": the app writes the problem later. Say what it should be like: its setting, its size, what it asks. It may be modelled on a bank problem (give the key in modelledOn): a new problem with new numbers or a new setting, which is how the learner's own problems also serve the rungs after the plain one. It may instead vary an earlier item of this ladder (give its place as "rung.item", counting from 1).
Each item also names the insight it needs: what the learner must notice or know.

Keep the kind of information given and the kind of work asked for the same as in the skill. A problem may ask for the reverse of what the skill does only when the skill itself runs both ways, as translating or naming does.
For outside and written problems, give the other concepts the answer needs in alsoUses. For a mixed problem the app writes, the writer chooses other skills from those learned by then. Leave alsoUses empty there unless the problem as described cannot do without a particular concept.
Follow the course's teaching order. Only a mixed rung may need a concept taught later than the entry. Put any part of the skill that needs a later concept on a mixed rung at the top, where it waits until the learner has learned that concept.

For a bank problem, needs lists what every solution requires. Choose it for a skill in practises, or for one in otherWays if judge checks that method. When beyond names a missing piece, use the problem as it stands only if the statement can supply it or the learner plainly knows it. Otherwise use it only as a model and say in "like" what the new problem must state.

Choose each item's workspace and checks from its recipe. On outside_site use both outside_verdict and judge when the recipe has both. An outside problem is done on its site. A written problem is done in the app or on paper. In "like" name any working that judge must check alongside answer_key. When several outputs are right, say in one phrase in "like" what makes an output right so tests check that rule instead of matching one stored output.

A capstone (marked "a capstone" below) is one whole piece of work that needs several skills together, such as an essay, a proof, a program or a design. It is never a bank problem or done on an outside site: every item is "written" by the app, a whole problem of its own, done in the app's text box, on paper or, for a program, in the code box, as the entry's recipe allows. Its rungs go from a small whole problem to a larger one with harder requirements and more trade-offs, and its first rung is already a whole problem, not a single skill shown plainly. A piece of work done on paper (a design, a proof, a translation) may use the check "ticks" (the learner does it, then ticks the reference answer's key points) beside "judge", where the entry's recipe allows both.

Build each ladder from the skill alone, the same for any learner. Rung 1 is always the skill at its plainest. Then choose the rung this learner starts on (start). A concept marked studied before starts at least on its middle rung (rung 2 of 3 or 4, rung 3 of 5 or 6). When there is no related work, start at that minimum or at rung 1 for an unmarked skill unless About me plainly shows the learner can already do more. Give a reason above rung 1 in one plain sentence to the learner as "you". The learner sees the start and can choose any other rung. A start is used only while the learner has no results on the entry.

For an entry whose recipe is marked "not set yet" (a concept the course gained later), also propose its recipe the way the course's other recipes were chosen: the workspaces and checks that fit that skill, with a one-line reason to the learner, as "you". Use only the workspaces and checks the request says the learner allows; a recipe that needs the code box names one of the languages the request lists, and a recipe on an outside site names only sites the learner has ticked. The building blocks:
${RECIPE_BLOCKS}
For every other entry, leave "recipe" null.

For an entry with related work, keep the full ladder. Compare each new demand with what the learner actually passed cleanly there. Match the required operation, novelty and checks. Consider dates, later misses and current weaknesses. A phase, mark, assisted attempt or reported familiarity is not a clean pass. Never copy a rung number or grant mastery. Start at the first unproven demand, respecting this course's own studied-before minimum. Cite the actual clean attempt ids in start.passes for every advance beyond that minimum. Even at rung 1 give a one-line reason naming what the learner has shown and what is new here, without ids or rung numbers.

Never use a problem or a link that is marked broken. There is no limit on rungs or items. Write in plain words. Give the answer by calling the output tool.`;

/** The prompt for one section. */
export function step2Prompt(input: Step2Input): string {
  const { learner, subject, section, entries, allowed } = input;
  const lines: string[] = [];
  lines.push(`Plan the ladders of the section "${section}" of ${subject.name} (subject code ${subject.code}).`, "");
  lines.push("The learner, in their own words (About me):");
  lines.push(learner.aboutMe.trim() === "" ? "(They wrote nothing.)" : learner.aboutMe.trim());
  lines.push("", ...wantsLines(subject), "");
  lines.push("What the learner allows:");
  lines.push(`- outside sites: ${allowed.outsideSites ? "yes" : "no"}; code box: ${allowed.codeBox ? `yes (${allowed.languages.join(", ")})` : "no"}; paper: ${allowed.paper ? "yes" : "no"}; microphone: ${allowed.microphone ? "yes" : "no"}`);
  if (input.words.trim() !== "") lines.push(`- how they want to practise: ${input.words.trim()}`);
  lines.push("", "The entries of this section, in teaching order:");
  const byKey = new Map(input.allConcepts.map((c) => [c.key, c]));
  for (const e of entries) {
    lines.push(`- ${e.key}: ${e.title} (${e.kind === "capstone" ? "a capstone" : "a skill"})`);
    if (e.kind === "skill" && !e.task) {
      const options = input.options?.get(e.key) ?? [];
      lines.push(`    Name this task in a few words. Skills on this note: ${JSON.stringify(options)}. Reuse an existing task by id and give its target. For reuse keep its recipe, supply only the extra rungs above its top (possibly none), and use start 1. For a new task propose a recipe and a full ladder.`);
    }
    const start = input.starts?.get(e.key);
    if (start) lines.push(`    Suggest only a start on this existing ladder, returning an empty rungs list: ${JSON.stringify(start)}`);
    if (e.task) lines.push(`    task: ${e.task}`);
    const ladder = input.extend?.get(e.key);
    if (ladder && e.target) lines.push(`    Existing ladder: ${JSON.stringify(ladder)}. Keep it. Return only ${e.target - ladder.length} additional rungs to reach target ${e.target}. Number varies within the additions. Give start rung 1 with an empty reason, since the start is kept.`);
    if (e.noteId) lines.push(`    knowledge of the note: ${JSON.stringify(input.known?.get(e.noteId) ?? "no lesson or mark yet")}`);
    const related = input.related?.get(e.key);
    if (related) lines.push(`    related work: ${JSON.stringify(related)}`);
    lines.push(`    recipe: ${e.recipe === null ? "not set yet (propose one)" : `workspaces ${e.recipe.workspaces.join(", ")}; checks ${e.recipe.checks.join(", ")}${e.recipe.codeLanguage === null ? "" : `; code language ${e.recipe.codeLanguage}`}${e.recipe.sources.length === 0 ? "" : `; sources ${e.recipe.sources.join(", ")}`}. Reason: ${e.recipe.reason}`}`);
    if (e.kind === "skill") {
      const c = byKey.get(e.conceptKey ?? "");
      if (c !== undefined) {
        lines.push(`    the idea: ${c.entry.idea}`);
        if (c.entry.keyInsight !== undefined && c.entry.keyInsight.trim() !== "") lines.push(`    key insight: ${c.entry.keyInsight.trim()}`);
        if (c.entry.prerequisites.length > 0) lines.push(`    builds on: ${c.entry.prerequisites.map((p) => byKey.get(p)?.title ?? p).join(", ")}`);
      }
      if (e.conceptKey !== null && input.studied.has(e.conceptKey)) lines.push("    studied before: yes (the learner marked it)");
    } else {
      lines.push(`    it needs these skills: ${e.needs.map((k) => byKey.get(k)?.title ?? k).join(", ")}`);
    }
    lines.push(e.phase === "new" ? "    results so far: none yet" : `    results so far: ${e.phase}, on rung ${e.rung}`);
  }
  // The planner needs the whole course to name concepts from other sections in alsoUses.
  if (input.allConcepts.length > 0) {
    lines.push("", "The course's concepts, in teaching order (name them by key in alsoUses; this section's are marked):");
    lines.push(...input.allConcepts.map((c) => `- ${c.key}: ${c.title}${c.section === section ? " (this section)" : ""}`));
  }
  lines.push("", "The sources the learner has ticked:");
  const sources = input.sources.filter((s) => s.ticked);
  lines.push(sources.length === 0 ? "(None.)" : sources.map(sourceLine).join("\n"));
  lines.push("", "The problem bank (use a problem by its key):");
  const bank = input.bank.filter((b) => b.brokenReason === null);
  lines.push(bank.length === 0 ? "(Empty.)" : bank.map((b) => bankLine(b, input.files)).join("\n"));
  lines.push("", "Problems and links marked broken (never use these):");
  const broken = input.broken;
  lines.push(
    broken.problems.length === 0 && broken.links.length === 0
      ? "(None.)"
      : [...broken.problems.map((p) => `- ${p.key} ${p.title}${p.url === null ? "" : ` (${p.url})`}: ${p.reason}`), ...broken.links.map((l) => `- ${l.url}: ${l.reason}`)].join("\n"),
  );
  return lines.join("\n");
}

const ACCOUNT_TEXT: Record<NonNullable<SourceRow["account"]>, string> = {
  none: "",
  sign_in: " It needs a free sign-in.",
  paid: " It needs a paid plan.",
};

/** One ticked source as the section call reads it: what it offers and needs, the learner's own line about it, and whether the app can read it. */
function sourceLine(s: SourceRow): string {
  const line = s.line.trim() === "" ? "" : ` The learner's line about it: ${s.line.trim()}`;
  const read = s.canRead === "yes" ? "can" : s.canRead === "no" ? "cannot" : "may not be able to";
  return `- ${s.url} (${s.title}): ${s.offers}${s.checksAnswers === true ? " It checks answers itself." : ""}${s.account === null ? "" : ACCOUNT_TEXT[s.account]}${line} The app ${read} read its pages.`;
}

/** One problem of the bank as the section call reads it: where it came from, and what the app has of it. */
function bankLine(b: BankRow, files: readonly FileSourceRow[]): string {
  const base = `- ${b.key}: ${b.title}, difficulty ${b.difficulty ?? "not guessed"} of 5. ${b.summary} ` +
    `needs [${b.needs.join(", ")}], practises [${b.practises.join(", ")}], otherWays [${b.otherWays.join(", ")}], beyond ${b.beyond ?? "none"}.`;
  if (b.origin !== "file") return `${base} (${b.url ?? "no address"})`;
  const figure = b.needsFigure ? (b.figureFile === null ? "; it needs a figure that is not kept, so use it only as a model" : "; its figure is kept") : "";
  return `${base} (from the learner's file ${fromText(files, b) ?? "unknown"}; ${b.solution === null ? "the file has no solution for it" : "the file has its own solution"}${figure})`;
}

export interface Step2Answer {
  entries: import("./shapes.ts").AnswerEntry[];
}

/** Runs step 2 for one section. A failed call comes back as it is; only this section is lost. */
export async function runStep2(deps: Step2Deps, input: Step2Input): Promise<CallResult<Step2Answer>> {
  const reads = new PageReads();
  const options = otherSkills(deps.call.db, input.subject.code, input.concepts.filter((c) => input.entries.some((e) => c.key === e.key && !e.task)));
  const related = input.related ?? relatedSkills(deps.call.db, input.entries);
  const courses = [...input.entries.flatMap((e) => checkingHolders(deps.call.db, e)), ...[...options.values()].flatMap((opts) => opts.flatMap((o) => o.holders))];
  const code = await openCodeTool({ db: deps.call.db, ...(deps.call.clock === undefined ? {} : { clock: deps.call.clock }), ...(deps.call.codeChecking === undefined ? {} : { codeChecking: deps.call.codeChecking }) }, { courses }, "practice_ladder_planner");
  const result = await runModelCall(deps.call, {
    job: "practice_ladder_planner",
    system: withCodeRules(SECTION_SYSTEM, code),
    prompt: step2Prompt({ ...input, options, related, known: deepestTaught(deps.call.db) }),
    shape: step2Shape({
      entries: input.entries.map((e) => ({ key: e.key, position: e.position, recipe: e.recipe,
        ...(input.starts?.has(e.key) ? { startOnly: input.starts.get(e.key)!.length } : {}),
        ...(e.kind === "skill" && !e.task ? { options: options.get(e.key) ?? [] } : {}),
        add: input.extend?.has(e.key) ? e.target! - input.extend.get(e.key)!.length : 0,
        related: input.extend?.has(e.key) ? undefined : related.get(e.key), studied: !input.extend?.has(e.key) && e.kind === "skill" && e.conceptKey !== null && input.studied.has(e.conceptKey) })),
      bank: new Map(input.bank.map((b) => [b.key, { needs: b.needs, otherWays: b.otherWays, broken: b.brokenReason !== null, figureMissing: b.origin === "file" && b.needsFigure && b.figureFile === null }])),
      brokenUrls: new Set([...input.broken.problems.flatMap((p) => (p.url === null ? [] : (normalizeUrl(p.url) ?? []))), ...input.broken.links.flatMap((l) => normalizeUrl(l.url) ?? [])]),
      allowed: input.allowed,
      sourceUrls: new Set(input.sources.filter((s) => s.ticked).flatMap((s) => normalizeUrl(s.url) ?? [])),
      positions: new Map(input.allConcepts.map((c) => [c.key, c.position])),
    }),
    webSearch: true,
    tools: [readPageTool(reads, deps.page), ...(code?.tools ?? [])],
  });
  return result as CallResult<Step2Answer>;
}
