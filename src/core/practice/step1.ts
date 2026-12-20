// The Practice planner, step 1 (PD-13): one call for a subject. It decides which sources the subject is practised from, finds
// problems for the problem bank, gives every Apply concept a recipe (where the user works and how the work is checked), and
// proposes capstones where the subject has them. The ladders are not in this step (step2.ts). Code checks the answer inside
// the same call (shapes.ts), so a bad answer goes back to the planner once.
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { openCodeTool, withCodeRules } from "../containers/code-tool.ts";
import type { LearnerContext, LearnerSubject } from "../learner.ts";
import { studyDayOf } from "../study-day.ts";
import { goalLines, goalsForCourse } from "../librarian/sifting.ts";
import type { PageDeps } from "../sources/page.ts";
import type { Allowed, PracticePlanAnswer } from "../../shared/practice.ts";
import { readPageTool } from "./page-tool.ts";
import { RECIPE_BLOCKS } from "./recipe-blocks.ts";
import { PageReads, step1Shape } from "./shapes.ts";
import type { IndexRow } from "./files-store.ts";
import type { CourseConcept, PracticeSettings } from "./store.ts";
import { otherSkills, type SkillOption } from "./overlap.ts";

export interface Step1Input {
  others?: ReadonlyMap<string, readonly SkillOption[]>;
  learner: LearnerContext;
  subject: LearnerSubject;
  /** The course's concepts that are still part of it, in teaching order (every depth). */
  concepts: readonly CourseConcept[];
  settings: PracticeSettings;
  allowed: Allowed;
  /** The languages whose checking container is built now; the other allowed languages are picked but not downloaded yet. */
  readyLanguages: readonly string[];
  /** The links the learner gave, each with its optional line. */
  links: readonly { url: string; line: string }[];
  /** The short index of the problems already read from the learner's own files (PD-14): never the problems themselves. */
  fileIndex: readonly IndexRow[];
  /** A refine or a plan made again: the plan so far and the learner's words, oldest first. */
  revision?: { previous: PracticePlanAnswer | null; words: readonly string[] };
}

export interface Step1Deps {
  call: CallDeps;
  page?: PageDeps;
}

export const PRACTICE_SYSTEM = `You are the practice planner of a personal study app. You plan how one learner practises one subject. The learner has a course of concepts; the ones planned at Apply depth are skills, and the learner practises each skill on a ladder of problems that goes from a plain first problem to harder, disguised and mixed ones.

${RECIPE_BLOCKS}

A subject never uses one mode for all its items. Pick, for every Apply concept, the recipe that fits that skill: the workspaces and checks its items use, with a one-line reason. The learner may change any recipe afterwards.

For each Apply concept name its task in a few plain words, including a required language, method or proof.
If a listed skill on this note asks for that work, reuse its entry id and exact task and recipe. Set target to the last rung this course needs passed. A harder version of the same task extends the ladder: set target above the existing top and the section call will add those rungs. If the ladder is empty you may leave target null. Differences in notation, examples or difficulty alone do not create a task.
For a new task set reuse and target to null. Writing code in Python, proving correctness and tracing by hand are different tasks. Do not mention reuse or other courses in the learner's text.

How you work:
1. Read the course's concepts in the request. Plan a recipe for every Apply concept, and only for those.
2. Look at the links the learner gave: read each with read_page to see what it offers.
3. Use WebSearch to find practice sites and problem collections that fit the course: sites that check answers themselves, lists of problems, past-exam collections, open problem sets. Read what you will use with read_page.
4. Record, for every source, what it offers, whether it checks answers itself, whether it needs a sign-in or a paid plan, and whether the app can read its pages. Some sites refuse to be read by a program: some answer a plain request with status 403 and a bot check. You never try to get around such a check, and you never claim a site can be read unless read_page read one of its pages in this call. A site the app cannot read can still be a source: the learner pastes the statement of a problem when they work on it.
5. Add to the problem bank the problems you saw on sites and lists that suit the course: their name, their own address, a one-line summary, the concepts they use, your guess at their difficulty and whether they need a figure. A problem's concepts include every concept of the course needed to find its answer, even when the problem does not name the method. Name only problems you saw. The learner's own practice files were read in calls of their own before you: their problems are in the bank already, and the request gives you a short index of them (each one's key, its place, a one-line summary and its skills). Do not list them again. Use the index to choose recipes: a skill whose problems in the learner's files are calculations suits an answer key and the judge, and one whose problems are essays suits the judge. A later step picks which of those problems each ladder serves.
6. Propose capstones only where the subject's ideas combine into a larger piece of work (any large piece of work that fits the subject: an essay, a proof, a program, a design, a translation). A capstone needs several skills from any sections; it opens once the learner passes this course's target on every one. A capstone's items are whole problems written by the app, so its recipe uses text_box or paper, never an outside site. For a large piece of work such as a design, a proof or a translation, a good recipe is text_box and paper with the checks judge and ticks: the learner types their answer or photographs their work for a verdict, or works on paper and ticks the reference's key points themselves (ticks needs paper). A subject of vocabulary or a set of commands has none: then say why in noCapstones.
7. Give the finished plan by calling the output tool.

Rules:
- There is no limit on how many sources, problems or capstones you give. Give what the subject needs.
- Use only the workspaces and checks the request says the learner allows. A recipe that needs the code box names one of the languages the request lists.
- Do not plan ladders: another call plans them, one section at a time.
- Write the paragraph and every reason to the learner, in plain everyday words, as "you". One idea per sentence.`;

/** The prompt for a subject. */
export function step1Prompt(input: Step1Input): string {
  const { learner, subject, concepts, settings, allowed } = input;
  const lines: string[] = [];
  lines.push(`Plan how ${subject.name} is practised (subject code ${subject.code}).`, "");
  lines.push("The learner, in their own words (About me):");
  lines.push(learner.aboutMe.trim() === "" ? "(They wrote nothing; assume an adult who is new to this subject.)" : learner.aboutMe.trim());
  lines.push("", ...goalLines(goalsForCourse(learner.goals, subject.code), studyDayOf(new Date())), "");
  lines.push("What the learner allows (their switches):");
  lines.push(`- Outside sites (work on a site and report back): ${allowed.outsideSites ? "allowed" : "NOT allowed; use no outside_site and no outside_verdict"}`);
  lines.push(`- The code box: ${allowed.codeBox ? `allowed, in these languages: ${allowed.languages.join(", ")}` : settings.codeBox ? "NOT possible: the subject has no checking container, so use no code_box and no tests" : "NOT allowed; use no code_box and no tests"}`);
  const waiting = allowed.languages.filter((l) => !input.readyLanguages.includes(l));
  if (allowed.codeBox && waiting.length > 0) lines.push(`  (${waiting.join(", ")} is picked but its checking container is not downloaded yet. The learner downloads it in the course's settings.)`);
  lines.push(`- Paper with photos: ${allowed.paper ? "allowed" : "NOT allowed; use no paper"}`);
  lines.push(`- The microphone beside the text box: ${allowed.microphone ? "allowed" : "NOT allowed; leave microphone false"}`);
  lines.push("");
  lines.push("How the learner wants to practise this subject (their words):");
  lines.push(settings.words.trim() === "" ? "(They wrote nothing.)" : settings.words.trim());
  lines.push("");
  lines.push("Links the learner gave (list every one in your sources, with origin user):");
  lines.push(input.links.length === 0 ? "(None.)" : input.links.map((l) => `- ${l.url}${l.line.trim() === "" ? "" : ` (their line: ${l.line.trim()})`}`).join("\n"));
  lines.push("");
  lines.push("The course's concepts, in teaching order. Plan a recipe for each concept marked APPLY:");
  const section = (c: CourseConcept): string => c.section;
  let last = "";
  for (const c of concepts) {
    if (section(c) !== last) {
      lines.push(`Section: ${section(c)}`);
      last = section(c);
    }
    const prereq = c.entry.prerequisites.length === 0 ? "" : ` Builds on: ${c.entry.prerequisites.join(", ")}.`;
    const insight = c.entry.keyInsight === undefined || c.entry.keyInsight.trim() === "" ? "" : ` Key insight: ${c.entry.keyInsight.trim()}`;
    lines.push(`- ${c.key}: ${c.title} [${c.depth === "Apply" ? "APPLY" : c.depth}] ${c.entry.idea}${insight}${prereq}`);
    for (const { holders: _, ...other } of input.others?.get(c.key) ?? []) lines.push(`  Library skill for ${c.key}: ${JSON.stringify(other)}`);
  }
  lines.push("");
  if (input.fileIndex.length === 0) {
    lines.push("The learner gave no practice files, so the problem bank holds only the problems you find on sites and lists.");
  } else {
    lines.push("The learner's own practice files have been read. Their problems are in the bank already. This is the short index (key, where it is, what it asks, the skills it uses). Do not list them again:");
    for (const p of input.fileIndex) lines.push(`- ${p.key}: ${p.title}${p.from === "" ? "" : ` (${p.from})`}${p.difficulty === null ? "" : `, difficulty ${p.difficulty} of 5`}. ${p.summary} Uses: ${p.skills.length === 0 ? "no listed concept" : p.skills.join(", ")}.`);
  }
  const rev = input.revision;
  if (rev !== undefined) {
    lines.push("");
    if (rev.previous !== null) {
      lines.push("The plan so far (the learner has seen it). Keep what is good and change what the learner's words ask for:");
      lines.push(JSON.stringify(rev.previous));
    } else {
      lines.push("An earlier plan was made and is being made again with the learner's current switches and links.");
    }
    if (rev.words.length > 0) lines.push("", "What the learner asked to change, oldest first:", ...rev.words.map((w, i) => `${i + 1}. ${w}`));
  }
  return lines.join("\n");
}

/**
 * Runs step 1 for one subject. The call may search the web, read pages (read_page) and run code. A failed call comes back as it is;
 * the course's Practice plan page shows it with Try again, and never starts it again by itself.
 */
export async function runStep1(deps: Step1Deps, input: Step1Input): Promise<CallResult<PracticePlanAnswer>> {
  const reads = new PageReads();
  const others = input.others ?? otherSkills(deps.call.db, input.subject.code, input.concepts);
  const courses = [input.subject.code, ...[...others.values()].flatMap((options) => options.flatMap((o) => o.holders))];
  const code = await openCodeTool({ db: deps.call.db, ...(deps.call.clock === undefined ? {} : { clock: deps.call.clock }), ...(deps.call.codeChecking === undefined ? {} : { codeChecking: deps.call.codeChecking }) }, { courses }, "practice_planner");
  const result = await runModelCall(deps.call, {
    job: "practice_planner",
    system: withCodeRules(PRACTICE_SYSTEM, code),
    prompt: step1Prompt({ ...input, others }),
    shape: step1Shape({
      others,
      applyKeys: input.concepts.filter((c) => c.depth === "Apply").map((c) => c.key),
      conceptKeys: new Set(input.concepts.map((c) => c.key)),
      allowed: input.allowed,
      userLinks: input.links.map((l) => l.url),
      reads,
      fileKeys: new Set(input.fileIndex.map((p) => p.key)),
    }),
    webSearch: true,
    tools: [readPageTool(reads, deps.page), ...(code?.tools ?? [])],
  });
  if (result.ok) {
    for (const proposal of result.value.recipes) {
      const used = others.get(proposal.concept)?.find((s) => s.entry === proposal.reuse);
      if (used?.recipe && (!used.current || used.holders.length > 1)) proposal.recipe = used.recipe;
    }
  }
  return result as CallResult<PracticePlanAnswer>;
}
