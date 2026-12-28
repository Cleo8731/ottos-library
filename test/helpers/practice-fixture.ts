// A study folder with an approved course, a Practice planner and a scripted model, for the Practice tests. The model answers the
// planner's two calls (the subject's plan, a section's ladders) the way a test says; the web is a fake that refuses one site (as
// LeetCode refuses a plain request, 403) and serves a page for the others. No real model is ever called.
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { PlanUsage } from "../../src/core/calls/plan-usage.ts";
import type { CodeChecking } from "../../src/core/containers/code-tool.ts";
import type { TextFigures } from "../../src/core/figures/figures.ts";
import { addUses, setMaterial } from "../../src/core/materials/uses.ts";
import { PracticeFiles } from "../../src/core/practice/files.ts";
import { takeFile } from "../../src/core/sources/files.ts";
import { SourceStore } from "../../src/core/sources/store.ts";
import type { MaterialUse } from "../../src/shared/materials.ts";
import type { StudyDb } from "../../src/core/db.ts";
import { PracticePlanner } from "../../src/core/practice/planner.ts";
import type { PracticeSchedules } from "../../src/core/practice/schedules.ts";
import { updateGoal } from "../../src/core/review/goals.ts";
import type { ScheduleResult } from "../../src/shared/practice-schedule.ts";
import type { GoalLevel } from "../../src/shared/review.ts";
import { PracticeWriter } from "../../src/core/practice/writer-queue.ts";
import { PAGE_HTML, firstRun, fixture, type Fixture } from "./librarian-fixture.ts";
import { assistantText, fakeQuery, rateLimitRejected, resultError, resultOk, type FakeQuery } from "./fake-query.ts";

export const LEETCODE = "https://leetcode.example/problems";
export const LIST = "https://docs.example/list";

export type Answer = Record<string, unknown>;

/** A recipe in the planner's shape. */
export const recipe = (over: Answer = {}): Answer => ({
  workspaces: ["text_box"],
  checks: ["judge"],
  codeLanguage: null,
  microphone: false,
  sources: [],
  reason: "A typed answer judged against key points fits this skill.",
  ...over,
});

/** What a good step 1 answer is for the test course: binary search and two pointers are its Apply concepts. */
export function goodStep1(over: Answer = {}): Answer {
  const plan = {
    paragraph: "You practise binary search on LeetCode and two pointers by typing your answers in the app.",
    sources: [
      { url: LEETCODE, title: "LeetCode", origin: "found", offers: "A large set of coding problems with its own judge.", checksAnswers: true, account: "sign_in", canRead: "no" },
      { url: LIST, title: "Search docs list", origin: "found", offers: "A list of search problems with notes.", checksAnswers: false, account: "none", canRead: "yes" },
    ],
    bank: [{ key: "two-sum", source: LEETCODE, title: "Two Sum", url: `${LEETCODE}/two-sum`, summary: "Find two numbers that add up to a target.", needs: ["two-pointers"], practises: ["two-pointers"], otherWays: [], beyond: null, difficulty: 1, needsFigure: false }],
    recipes: [
      { concept: "binary-search", recipe: recipe({ workspaces: ["outside_site", "text_box"], checks: ["outside_verdict", "judge"], sources: [LEETCODE], reason: "LeetCode has many binary search problems and checks them itself." }) },
      { concept: "two-pointers", recipe: recipe() },
    ],
    capstones: [],
    noCapstones: "Binary search and two pointers are small tools; they do not combine into a whole piece of work.",
    ...over,
  };
  return { ...plan, recipes: plan.recipes.map((r) => ({ task: r.concept === "binary-search" ? "Binary search" : "Two pointers", ...r })) };
}

/** The sources of the test course when the user gave the docs list as a link of their own. */
export const withUserList = (): Answer => ({
  sources: (goodStep1().sources as Answer[]).map((x) => (x["url"] === LIST ? { ...x, origin: "user" } : x)),
});

/** A capstone that needs both skills. */
export const capstone = (over: Answer = {}): Answer => ({
  key: "whole-searches",
  title: "Whole searches",
  needs: ["binary-search", "two-pointers"],
  recipe: recipe(),
  why: "It asks you to choose between the two ideas on one larger problem.",
  ...over,
});

/** A step 2 answer for these entries, each with a ladder of two rungs. */
export function goodStep2(entries: string[], over: Record<string, Answer> = {}): Answer {
  return {
    entries: entries.map((entry) => ({
      entry,
      recipe: null,
      rungs: [
        {
          kind: "plain",
          items: [
            entry === "binary-search"
              ? { origin: "outside", alsoUses: [], bank: null, name: `Plain ${entry}`, url: `${LEETCODE}/${entry}`, like: null, insight: "Notice that the input is sorted.", varies: null, modelledOn: null, workspace: "outside_site", checks: ["outside_verdict", "judge"] }
              : { origin: "written", alsoUses: [], bank: null, name: null, url: null, like: "A plain problem on a short sorted list.", insight: "Notice that the input is sorted.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] },
          ],
        },
        {
          kind: "varied",
          items: [{ origin: "written", alsoUses: [], bank: null, name: null, url: null, like: "The same idea on a list of names instead of numbers.", insight: "The order, not the type, is what matters.", varies: "1.1", modelledOn: null, workspace: "text_box", checks: ["judge"] }],
        },
      ],
      start: { rung: 1, reason: "" },
      ...(over[entry] ?? {}),
    })),
  };
}

/** How many good item answers were made, so each gets its own numbers. */
let written = 0;

/** What a good item answer is for a skill done in the text box and judged by key points. */
export function goodItem(over: Answer = {}): Answer {
  written += 1;
  return {
    // Each item gets its own numbers, as a real writer's would: the app refuses a variant that copies the problem it varies.
    statement: `Given a sorted list of ${11 + written} numbers, say how many steps a halving search needs at most, and why.`,
    minutes: 10,
    nudge: "Notice what the sorted order tells you about each half.",
    reference: "Each step halves the range, so at most 4 steps are needed for 12 items: 12 to 6 to 3 to 2 to 1.",
    keyPoints: ["Each step halves the range.", "The count is about log2 of the length.", "A sorted order is what lets a half be dropped."],
    costs: null,
    codeAnswer: null,
    answerKey: null,
    // What the key is, for an item that asks for a final answer; the app keeps it only for such an item.
    answerKind: { kind: "number", several: false, form: null },
    handIn: null,
    showWork: null,
    basis: "key_points",
    code: null,
    // A problem the app writes names the course's other ideas its answer needs; this one needs none.
    alsoUses: [],
    ...over,
  };
}

/** A judge answer for an item that already has its key points: every point covered, with the usual fields. */
export function goodVerdict(over: Answer = {}): Answer {
  return {
    reference: null,
    verdicts: [1, 2, 3].map((point) => ({ point, covered: true, why: `Point ${point} is covered.` })),
    reasons: "Your work covers the key points.",
    yours: null,
    slower: false,
    finalAnswer: null,
    wentWrong: "",
    weak: [],
    ...over,
  };
}

/** A judge answer for a pasted problem: the judge writes the reference too. */
export function pastedVerdict(over: Answer = {}): Answer {
  return goodVerdict({
    reference: { solution: "Keep two indexes at the ends of the sorted array and move the one that overshoots.", keyPoints: ["Uses two pointers.", "Moves the pointer by comparing the sum.", "Runs in one pass."], costs: { time: "O(n)", space: "O(1)" } },
    yours: { time: "O(n)", space: "O(1)" },
    ...over,
  });
}

// ---- A Practice conversation's fake Teacher (PD-30) ----------------------------------------------------------------------

/** What an assessment of a Practice conversation says about the ladder (the tool's input). */
export const ladderStep = (over: Answer = {}): Answer => ({ decision: "stay", rung: null, skills: [], reason: "The gap was this rung's own demand, so a new problem on the same idea comes next.", ...over });

/** An assessment with one cause on Two pointers (cd-03), which covers the item's concept, and the ladder's step. */
export const assessmentTurn = (over: { cause?: Answer; ladder?: Answer } = {}): Answer => ({
  explanation: "",
  citations: [],
  next: {
    type: "assessment",
    causes: [{ note: "cd-03", knows: "That it searches a list.", breaks: "Does not see that the order lets half the range be thrown away.", misconceptions: ["Thinks every item must be looked at."], buildFrom: "Guessing a number between 1 and 100.", covers: ["cd-03"], ...(over.cause ?? {}) }],
    ladder: ladderStep(over.ladder),
  },
});

/** A turn that asks a written question. */
export const writtenTurn = (question = "How would you start on this problem?"): Answer => ({ explanation: "", citations: [], next: { type: "written", question } });

/** A re-teach with one unit for the first cause. */
export const goodReteach = (note = "cd-03"): Answer => ({
  units: [
    {
      cause: 1,
      win: "You will be able to say why binary search needs a sorted list.",
      goalLine: "",
      taught: "Told it as guessing a number between 1 and 100.",
      blocks: [
        { kind: "heading", text: "Why the order matters" },
        { kind: "text", text: "Binary search finds an item in a sorted list by halving the range at each step. The middle item tells you which half to keep.", source: { type: "note", refs: [{ note, claim: "c1" }] } },
      ],
    },
  ],
});

/** A contest answer that keeps the verdict. */
export const keepAnswer = (reason = "The work does not say how many steps the search takes, so that key point stays missed."): Answer => ({ decision: "keep", reason, verdicts: [], passes: null, slower: false });

/** A contest answer that changes the verdict: every key point of the item covered. */
export const changeAnswer = (points = 3, reason = "You are right: your second paragraph does cover the point."): Answer => ({
  decision: "change",
  reason,
  verdicts: Array.from({ length: points }, (_, i) => ({ point: i + 1, covered: true, why: `Point ${i + 1} is covered.` })),
  passes: null,
  slower: false,
});

export interface Behaviour {
  /** The answer to a live hint (the call number counts the tries, and a refused answer is asked for again). */
  hint?: (n: number, prompt: string) => Answer | "error" | "limit";
  /** The answer to a judge call. */
  judge?: (n: number, prompt: string, images: number) => Answer | "error" | "limit";
  /** The answer to the item writer's call for an entry (by its title); the call number counts the tries for that entry. */
  item?: (title: string, n: number, prompt: string) => Answer | "error" | "limit";
  /** The pages the item writer reads with read_page before it answers. */
  itemReads?: string[];
  /** What the item writer does with the app's tools (run_code, run_tests) before it answers: it is given the way to call one. */
  itemTools?: (call: (name: string, input: Record<string, unknown>) => Promise<{ text: string; isError: boolean }>, prompt: string) => Promise<void>;
  /** The answer to a step 1 call (the tool's input); the call number counts the tries, and a refused answer is asked for again. */
  step1?: (n: number, prompt: string) => Answer | "error" | "limit";
  /** The answer to a section's call. */
  step2?: (section: string, n: number, prompt: string) => Answer | "error" | "limit";
  /** The pages step 1 reads with read_page before it answers. */
  reads?: string[];
  /** The answer to a turn of a Practice conversation (the Teacher's probe_turn); the call number counts the tries, and a refused answer is asked for again. */
  probe?: (n: number, prompt: string, images: number) => Answer | "error" | "limit";
  /** The answer to the Practice re-teach (write_reteach). */
  reteach?: (n: number, prompt: string) => Answer | "error" | "limit";
  /** The answer to a contest (give_contest_answer). */
  contest?: (n: number, prompt: string, images: number) => Answer | "error" | "limit";
  /** The answer to the call that reads a file for its problems (give_file_problems), by the file's name; the call number counts the tries for that file. */
  file?: (name: string, n: number, prompt: string) => Answer | "error" | "limit";
  /** The answer to the call that decides whether solutions answer the problems they may belong to (decide_solutions), by the pairs' numbers. */
  solutions?: (pairs: number[], prompt: string) => Answer | "error" | "limit";
  /** The answer to the practice scheduler (give_schedule); by default `goodSchedule` of its prompt. */
  schedule?: (n: number, prompt: string) => Answer | "error" | "limit";
  /** The answer to the call that reads what a schedule covers (give_scope); by default every section its prompt lists. */
  covers?: (n: number, prompt: string) => Answer | "error" | "limit";
}

/** An answer to the call that reads what a schedule covers. */
export const coversAnswer = (over: Answer): Answer => ({ summary: "It covers what is ticked.", sections: [], concepts: [], leftOut: [], onlyExplained: [], notInCourse: [], ...over });

/** The schedule of a goal the test has saved: made as one described on a course's form is, looked at as it stands, and planned. */
export async function scheduleFor(schedules: PracticeSchedules, db: StudyDb, goalId: number, level: GoalLevel): Promise<ScheduleResult> {
  updateGoal(db, goalId, { level });
  // The course's own fixture has a goal too; only the one the test is about gets a schedule.
  db.prepare("UPDATE goals SET done_at = 'x' WHERE id <> ? AND done_at IS NULL AND id NOT IN (SELECT goal_id FROM practice_schedules)").run(goalId);
  schedules.adopt();
  await schedules.settle();
  return schedules.planNow(goalId);
}

/**
 * A practice scheduler's answer for the entries its prompt lists, in the prompt's order: 10 minutes a rung, 15 a lesson, Good to rung 1,
 * Strong and Amazing to the top. `over` replaces fields of the whole answer.
 */
export function goodSchedule(prompt: string, over: Answer = {}): Answer {
  const topics: Answer[] = [];
  let current: { entry: number; lesson: boolean; top: number } | null = null;
  const close = (): void => {
    if (current === null) return;
    topics.push({ entry: current.entry, lessonMinutes: current.lesson ? 15 : null, rungMinutes: 10, good: Math.min(1, current.top), strong: current.top, amazing: current.top, why: "It is what the goal asks for most." });
  };
  for (const line of prompt.split("\n")) {
    const head = /^E(\d+) · (?:skill|capstone) · /.exec(line);
    if (head !== null) {
      close();
      current = { entry: Number(head[1]), lesson: false, top: 0 };
    } else if (current !== null && line.startsWith("  Now: lesson first")) current.lesson = true;
    else if (current !== null && /^ {2}Rung \d+ /.test(line)) current.top += 1;
  }
  close();
  return { summary: "You climb each skill in order.", topics, ...over };
}

export interface PracticeRig {
  f: Fixture;
  planner: PracticePlanner;
  /** The reader of the course's files that hold problems, with the fake model. */
  files: PracticeFiles;
  /** The item writer; made when the rig is asked for one. */
  writer: PracticeWriter;
  model: FakeQuery;
  /** "step1", "step2:<section>", "item:<title>:<rung>", "file:<name>", "solutions", "hint", "judge", "probe", "reteach" and "contest" for each call, in order. */
  calls: string[];
  changes: { count: number };
  dispose(): void;
}

const fakePages = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.startsWith("https://leetcode.example")) return new Response("Just a moment", { status: 403, headers: { "content-type": "text/html" } });
  return new Response(PAGE_HTML, { status: 200, headers: { "content-type": "text/html" } });
}) as unknown as typeof fetch;

/** An approved course "cd" (Hash map: Understand; Binary search and Two pointers: Apply), and a planner over it. */
export async function practiceRig(behaviour: Behaviour = {}, options: { usage?: (f: Fixture) => PlanUsage; schedule?: () => { cancel(): void }; autoLadders?: () => boolean; onConceptsAdded?: boolean; approveCourse?: boolean; writer?: boolean; codeChecking?: CodeChecking; figures?: (f: Fixture) => TextFigures } = {}): Promise<PracticeRig> {
  let planner: PracticePlanner | undefined;
  const f = await fixture({}, options.onConceptsAdded === true ? { onConceptsAdded: (s: string) => planner?.conceptsAdded(s) } : {});
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  if (options.approveCourse !== false) {
    f.librarian.approve("cd");
    await f.librarian.idle();
  }
  const calls: string[] = [];
  const counts = new Map<string, number>();
  const bump = (key: string): number => {
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return n;
  };
  const limit = (): SDKMessage[] => [rateLimitRejected(), assistantText("limit", "rate_limit"), resultError("usage limit reached")];
  const model = fakeQuery(async (ctx): Promise<SDKMessage[]> => {
    const tool = ctx.options.allowedTools?.[0] ?? "";
    const respond = async (next: (attempt: number) => Answer | "error" | "limit"): Promise<SDKMessage[]> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = next(attempt);
        if (answer === "limit") return limit();
        if (answer === "error") return [resultError("something odd")];
        if (!(await ctx.callTool(answer)).isError) break;
      }
      return [resultOk()];
    };
    if (tool.endsWith("give_practice_plan")) {
      calls.push("step1");
      for (const url of behaviour.reads ?? [LEETCODE, LIST]) await ctx.callAppTool("read_page", { url });
      return respond(() => behaviour.step1?.(bump("step1"), ctx.prompt) ?? goodStep1());
    }
    if (tool.endsWith("write_practice_item")) {
      const title = /for (?:the skill|the capstone) "(.*?)" in/.exec(ctx.prompt)?.[1] ?? "?";
      const rung = /Rung (\d+) of/.exec(ctx.prompt)?.[1] ?? "?";
      calls.push(`item:${title}:${rung}`);
      for (const url of behaviour.itemReads ?? []) await ctx.callAppTool("read_page", { url });
      await behaviour.itemTools?.((name, input) => ctx.callAppTool(name, input), ctx.prompt);
      return respond(() => behaviour.item?.(title, bump(`item:${title}`), ctx.prompt) ?? goodItem());
    }
    if (tool.endsWith("give_practice_hint")) {
      calls.push("hint");
      return respond(() => behaviour.hint?.(bump("hint"), ctx.prompt) ?? { hint: "Look again at what the sorted order lets you rule out." });
    }
    if (tool.endsWith("give_practice_verdict")) {
      calls.push("judge");
      const images = ctx.attachments.filter((a) => a.mediaType.startsWith("image/")).length;
      return respond(() => behaviour.judge?.(bump("judge"), ctx.prompt, images) ?? goodVerdict());
    }
    if (tool.endsWith("probe_turn")) {
      calls.push("probe");
      const images = ctx.attachments.filter((a) => a.mediaType.startsWith("image/")).length;
      return respond(() => behaviour.probe?.(bump("probe"), ctx.prompt, images) ?? assessmentTurn());
    }
    if (tool.endsWith("write_reteach")) {
      calls.push("reteach");
      return respond(() => behaviour.reteach?.(bump("reteach"), ctx.prompt) ?? goodReteach());
    }
    if (tool.endsWith("give_contest_answer")) {
      calls.push("contest");
      const images = ctx.attachments.filter((a) => a.mediaType.startsWith("image/")).length;
      return respond(() => behaviour.contest?.(bump("contest"), ctx.prompt, images) ?? keepAnswer());
    }
    if (tool.endsWith("give_file_problems")) {
      const name = /learner's file "(.*?)" \(titled/.exec(ctx.prompt)?.[1] ?? "?";
      calls.push(`file:${name}`);
      return respond(() => behaviour.file?.(name, bump(`file:${name}`), ctx.prompt) ?? "error");
    }
    if (tool.endsWith("decide_solutions")) {
      calls.push("solutions");
      return respond(() => behaviour.solutions?.([...ctx.prompt.matchAll(/^=== Pair (\d+) ===$/gm)].map((m) => Number(m[1])), ctx.prompt) ?? "error");
    }
    if (tool.endsWith("give_scope")) {
      calls.push("covers");
      return respond(() => behaviour.covers?.(bump("covers"), ctx.prompt) ?? coversAnswer({ sections: [...ctx.prompt.matchAll(/^Section: (.*)$/gm)].map((m) => m[1] as string) }));
    }
    if (tool.endsWith("give_schedule")) {
      calls.push("schedule");
      return respond(() => behaviour.schedule?.(bump("schedule"), ctx.prompt) ?? goodSchedule(ctx.prompt));
    }
    if (tool.endsWith("give_section_ladders")) {
      const section = /the section "(.*?)" of/.exec(ctx.prompt)?.[1] ?? "?";
      const entries = [...ctx.prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);
      calls.push(`step2:${section}`);
      return respond(() => behaviour.step2?.(section, bump(`step2:${section}`), ctx.prompt) ?? goodStep2(entries));
    }
    throw new Error(`the fake model got a call it does not know: ${tool}`);
  });
  const changes = { count: 0 };
  const usage = options.usage === undefined ? undefined : options.usage(f);
  const writer = new PracticeWriter({
    db: f.study.db,
    studyDir: f.study.dir,
    notes: f.notes,
    ...(options.figures === undefined ? {} : { figures: options.figures(f) }),
    clock: () => f.now.value,
    call: { query: model, tempRoot: f.study.dir, ...(options.codeChecking === undefined ? {} : { codeChecking: options.codeChecking }) },
    page: { fetch: fakePages },
    onChange: () => void (changes.count += 1),
    schedule: options.schedule ?? (() => ({ cancel: () => undefined })),
    ...(usage === undefined ? {} : { usage }),
  });
  const files = new PracticeFiles({ db: f.study.db, studyDir: f.study.dir, clock: () => f.now.value, call: { query: model, tempRoot: f.study.dir }, onChange: () => void (changes.count += 1) });
  planner = new PracticePlanner({
    notes: f.notes,
    db: f.study.db,
    clock: () => f.now.value,
    call: { query: model, tempRoot: f.study.dir },
    page: { fetch: fakePages },
    onChange: () => void (changes.count += 1),
    filesBusy: (subject) => files.busy(subject),
    schedule: options.schedule ?? (() => ({ cancel: () => undefined })),
    ...(usage === undefined ? {} : { usage }),
    ...(options.autoLadders === undefined ? {} : { autoLadders: options.autoLadders }),
    ...(options.writer === true ? { onLaddersPlanned: (ids: number[]) => writer.enqueue(ids), onConceptStarted: () => writer.rescan() } : {}),
  });
  return {
    f,
    planner,
    files,
    writer,
    model,
    calls,
    changes,
    dispose() {
      planner?.stop();
      writer.stop();
      f.dispose();
    },
  };
}

/** Marks a concept's note started, as a finished lesson does. */
export function startConcept(rig: PracticeRig, noteId: string): void {
  rig.f.study.db.prepare("INSERT OR IGNORE INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES (?, ?, '2026-11-24', 'lesson', NULL)").run(noteId, rig.f.now.value.toISOString());
}

/** Plans and approves the course's Practice. */
export async function approvePlan(rig: PracticeRig): Promise<void> {
  rig.planner.setUp("cd");
  await rig.planner.idle();
  const result = rig.planner.approve("cd");
  if (!result.ok) throw new Error(result.reason);
  await rig.planner.idle();
}

/** A rig with an item writer whose plan has its yes, whose skills Binary search (cd-02) and Two pointers (cd-03) are started, their ladders planned and their first items written. */
export async function writtenRig(behaviour: Behaviour = {}, options: Parameters<typeof practiceRig>[1] = {}): Promise<PracticeRig> {
  const rig = await practiceRig(behaviour, { writer: true, ...options });
  await approvePlan(rig);
  for (const note of ["cd-02", "cd-03"]) {
    startConcept(rig, note);
    rig.planner.conceptStarted(note);
  }
  await rig.planner.idle();
  await rig.writer.idle();
  return rig;
}

/**
 * Gives a course files with these uses (problems, unless others are named), as the user does on the course's Materials: each is
 * saved as a source and marked, and the reader is told. Returns the ids of the saved sources.
 */
export async function giveFiles(r: PracticeRig, subject: string, files: readonly { name: string; read: () => Promise<Uint8Array> }[], uses: readonly MaterialUse[] = ["problems"]): Promise<string[]> {
  const store = new SourceStore(r.f.study.dir, () => r.f.now.value);
  const ids: string[] = [];
  for (const file of files) {
    const added = await takeFile(store, subject, file.name, await file.read());
    if (added.had) addUses(r.f.study.db, subject, added.record.id, uses, "user");
    else setMaterial(r.f.study.db, subject, added.record.id, { uses, sortedBy: "user" });
    ids.push(added.record.id);
  }
  r.files.syncCourse(subject);
  return ids;
}
