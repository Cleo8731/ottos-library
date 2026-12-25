// A study folder, a Librarian and a scripted model for the Librarian's tests. The model
// answers each kind of call (course plan, note) the way a test says; the
// web is a fake that serves one saved page.
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { CodexBackend } from "../../src/core/calls/codex-backend.ts";
import { completeFirstRun } from "../../src/core/learner.ts";
import { Librarian, type LibrarianOptions } from "../../src/core/librarian/librarian.ts";
import { devPlanSize, type PlanSize } from "../../src/core/librarian/planner.ts";
import { kindFields, type CourseKind } from "../../src/shared/first-run.ts";
import { NoteStore } from "../../src/core/notes/store.ts";
import { SourceStore } from "../../src/core/sources/store.ts";
import type { CoursePlan } from "../../src/shared/courses.ts";
import { assistantText, fakeQuery, rateLimitRejected, resultError, resultOk, type FakeQuery, type ScriptContext } from "./fake-query.ts";
import { tempStudy, type TempStudy } from "./temp.ts";

export const PAGE_URL = "https://docs.example/search";

/** The text the fake web serves: long enough to be saved. */
export const PAGE_TEXT = [
  "# Binary search",
  "Binary search finds an item in a sorted list by halving the range at each step. It needs the list to be sorted.",
  "Each step halves the range, so a list of one million items needs at most about twenty steps.",
  "A hash map finds an item by turning its key into a position, so a lookup takes one step on average.",
  "A heap keeps its smallest item on top, so reading the minimum takes one step and removing it takes about log n steps.",
  "The two pointers pattern keeps two positions in a sorted array and moves them toward each other.",
].join("\n\n");

export const PAGE_HTML = `<html><head><title>Search docs</title></head><body><main>${PAGE_TEXT.split("\n\n")
  .map((p) => (p.startsWith("# ") ? `<h1>${p.slice(2)}</h1>` : `<p>${p}</p>`))
  .join("")}</main></body></html>`;

export const fakeWeb = (async () => new Response(PAGE_HTML, { status: 200, headers: { "content-type": "text/html" } })) as unknown as typeof fetch;

/** What the planner returns for the test's subject: three small concepts in a chain. */
export function planFor(): CoursePlan {
  const passage = (about: string, startsWith: string) => ({ source: "web-01", startsWith, about });
  return {
    summary: "A small test course of three concepts, sized for a test.",
    references: [{ title: "A syllabus", url: "https://example.edu/syllabus" }],
    sections: [
      {
        title: "Basics",
        concepts: [
          {
            key: "hash-map",
            title: "Hash map",
            idea: "A hash map turns a key into a position so a lookup takes one step on average.",
            terms: ["hash map"],
            kind: "idea",
            depth: "Understand",
            depthReason: "It supports most coding patterns.",
            whyHere: "You need it for this course.",
            prerequisites: [],
            kindOf: null,
            existingNote: null,
            passages: [passage("how a lookup works", "A hash map finds an item by turning its key")],
          },
          {
            key: "binary-search",
            title: "Binary search",
            idea: "Binary search finds an item in a sorted list by halving the range at each step.",
            terms: ["binary search"],
            kind: "pattern",
            keyInsight: "Throw away half of the range each step, because a sorted order says which half cannot hold the item.",
            depth: "Apply",
            depthReason: "Interviews ask for it directly.",
            whyHere: "You need it for this course.",
            prerequisites: [],
            kindOf: null,
            existingNote: null,
            passages: [passage("the halving rule", "Binary search finds an item in a sorted list")],
          },
        ],
      },
      {
        title: "Patterns",
        concepts: [
          {
            key: "two-pointers",
            title: "Two pointers",
            idea: "Two pointers walk a sorted array from both ends to replace a nested loop.",
            terms: ["two pointers"],
            kind: "pattern",
            keyInsight: "In a sorted array the sum tells you which pointer to move.",
            depth: "Apply",
            depthReason: "A common interview pattern.",
            whyHere: "You need it for this course.",
            prerequisites: ["binary-search"],
            kindOf: null,
            existingNote: null,
            passages: [passage("the pattern", "The two pointers pattern keeps two positions")],
          },
        ],
      },
    ],
    forwardLinks: [{ earlier: "binary-search", later: "two-pointers", detail: "the halving of a sorted range, written as lo and hi" }],
  };
}

/** The body of a good note, with three anchored claims over the fake page. */
export function goodNote(opts: { prerequisites?: string[]; unsavedSource?: boolean; title?: string } = {}) {
  return {
    terms: [opts.title ?? "term"],
    prerequisites: opts.prerequisites ?? [],
    kindOf: null,
    followsFrom: [],
    body: [
      "Binary search finds an item in a sorted list by halving the range at each step.⟦c1⟧ It only works when the list is sorted.⟦c2⟧",
      "",
      "**Why it matters.** A million items need at most about twenty steps.⟦c3⟧ That is why interviewers ask for it.",
      "",
      "**Definition.** Look at the middle item and keep the half that can hold the target. **Example.** In a list of 8 items, three halvings leave one item.⟦c4⟧",
      "",
      "**Traps.**",
      "- Searching an unsorted list. Correction: sort it first, or use another method.",
    ].join("\n"),
    claims: [
      { id: "c1", basis: { kind: "quote", source: opts.unsavedSource === true ? "web-77" : "web-01", quote: "Binary search finds an item in a sorted list by halving the range at each step." } },
      { id: "c2", basis: { kind: "quote", source: "web-01", quote: "It needs the list to be sorted." } },
      { id: "c3", basis: { kind: "quote", source: "web-01", quote: "needs at most about twenty steps" } },
      { id: "c4", basis: { kind: "computed", detail: "2^3 = 8" } },
    ],
  };
}

/** The ids of the prerequisites a note writer's request names: each note's line, with its quoted text, up to the next blank line. */
const prerequisitesIn = (prompt: string): string[] => {
  const section = /\nPrerequisites, each with its whole text[^\n]*\n([\s\S]*?)(?:\n\n|$)/.exec(prompt)?.[1] ?? "";
  return [...section.matchAll(/^- (\w+-\d+) /gm)].map((m) => m[1] as string);
};

/** A good note, from a saved page, with the prerequisites its writer was told. */
export const notesFrom = (id: string, _n: number, prompt: string) => goodNote({ prerequisites: prerequisitesIn(prompt), title: id });

export interface Behaviour {
  /** Hold a planner after it receives the index, until a test lets it answer. */
  beforePlan?: (subject: string) => Promise<void>;
  /** The answer to a plan call; return null to make the call fail like an outage. */
  plan?: (subject: string, n: number) => CoursePlan | "limit" | "error";
  /** The answer to a writer call for a note id, given how many times it has been called. */
  note?: (noteId: string, n: number, prompt: string) => Record<string, unknown> | "limit" | "error" | "declined" | undefined;
  /** When true a writer call waits a moment before answering (to look at what runs together). */
  hold?: boolean;
  /** A usage limit comes without a reset time. */
  noReset?: boolean;
  /** The answer (the tool's input) to an imported course's plan call; the call number counts the tries, and a refused answer is asked for again. */
  imported?: (subject: string, n: number, prompt: string) => Record<string, unknown> | "limit" | "error";
  /** The answer to a refine of a plan that waits for its yes (the tool's input); the call number counts the tries, and a refused answer is asked for again. */
  refine?: (subject: string, n: number, prompt: string) => Record<string, unknown> | "limit" | "error";
  /** The answer to a course's depths gone over again (the tool's input); a refused answer is asked for again. */
  depths?: (n: number, prompt: string) => Record<string, unknown> | "limit" | "error";
  /** The answer to the plan call for pages added later to an imported course. */
  more?: (subject: string, n: number, prompt: string) => Record<string, unknown> | "limit" | "error";
  /** The writer saves the fake web page before it answers, as a note written from the web does. */
  savesPage?: boolean;
  /** The course planner reads these Library notes with read_note before it answers; what the tool said comes back in `Fixture.noteReads`. */
  planReads?: (subject: string) => string[];
  /** The notes the note writer opens with read_note while it writes. */
  writerReads?: (noteId: string) => string[];
  /** The answer to the call that trims an older note after a split: the note id, how many times it was called, and the prompt. */
  trim?: (noteId: string, n: number, prompt: string) => Record<string, unknown> | "limit" | "error" | undefined;
  /** The answer to the call that adds to a written note from extra reading: the note id, how many times it was called, and the prompt. */
  improve?: (noteId: string, n: number, prompt: string) => Record<string, unknown> | "limit" | "error" | Promise<Record<string, unknown>>;
  /** The Codex a job set to Codex runs on; none by default, so a test never reaches the real one. */
  codex?: CodexBackend;
}

export interface Fixture {
  study: TempStudy;
  notes: NoteStore;
  sources: SourceStore;
  librarian: Librarian;
  model: FakeQuery;
  /** Every call the fake model got, as "job:detail" in order. */
  calls: string[];
  /** What read_note answered to each note the planner or the note writer read (see `Behaviour.planReads` and `writerReads`). */
  noteReads: string[];
  /** The largest number of writer calls that were running together. */
  peak: () => number;
  now: { value: Date };
  changes: { count: number; committed: string[] };
  dispose(): void;
}

export const RESET = "2026-11-25T01:00:00.000Z";

/** Builds a Librarian over a fresh study folder whose model follows `behaviour`. */
export async function fixture(behaviour: Behaviour = {}, options: Partial<LibrarianOptions> = {}): Promise<Fixture> {
  const study = tempStudy();
  const now = { value: new Date("2026-11-24T20:00:00.000Z") };
  const notes = await NoteStore.open(study.dir, study.db, () => now.value);
  const sources = new SourceStore(study.dir, () => now.value);
  const calls: string[] = [];
  const noteReads: string[] = [];
  const counts = new Map<string, number>();
  let running = 0;
  let peak = 0;
  const bump = (key: string): number => {
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return n;
  };

  const model = fakeQuery(async (ctx: ScriptContext): Promise<SDKMessage[]> => {
    const tool = (ctx.options as Options).allowedTools?.[0] ?? "";
    const limit = (): SDKMessage[] => [behaviour.noReset === true ? rateLimitRejected() : rateLimitRejected(Math.floor(Date.parse(RESET) / 1000)), assistantText("limit", "rate_limit"), resultError("usage limit reached")];
    if (tool.endsWith("give_refined_plan")) {
      const subject = /subject code (\w+)/.exec(ctx.prompt)?.[1] ?? "cd";
      calls.push(`refine:${subject}`);
      if (behaviour.refine === undefined) throw new Error("the test gave no answer for a refine");
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = behaviour.refine(subject, bump(`refine:${subject}`), ctx.prompt);
        if (answer === "limit") return limit();
        if (answer === "error") return [resultError("something odd")];
        if (!(await ctx.callTool(answer)).isError) break;
      }
      return [resultOk()];
    }
    if (tool.endsWith("give_depths")) {
      calls.push("depths");
      if (behaviour.depths === undefined) throw new Error("the test gave no answer for the depths");
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = behaviour.depths(bump("depths"), ctx.prompt);
        if (answer === "limit") return limit();
        if (answer === "error") return [resultError("something odd")];
        if (!(await ctx.callTool(answer)).isError) break;
      }
      return [resultOk()];
    }
    if (tool.endsWith("give_new_concepts") || (tool.endsWith("give_course_plan") && ctx.prompt.includes("from the learner's own pages"))) {
      // An imported course's planner reads only the user's pages: it has no web tools.
      const more = tool.endsWith("give_new_concepts");
      const kind = more ? "more" : "imported";
      const subject = /subject code (\w+)/.exec(ctx.prompt)?.[1] ?? "sd";
      calls.push(`${kind}:${subject}`);
      const answerOf = more ? behaviour.more : behaviour.imported;
      if (answerOf === undefined) throw new Error("the test gave no answer for the imported planner");
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = answerOf(subject, bump(`${kind}:${subject}`), ctx.prompt);
        if (answer === "limit") return limit();
        if (answer === "error") return [resultError("something odd")];
        if (!(await ctx.callTool(answer)).isError) break;
      }
      return [resultOk()];
    }
    if (tool.endsWith("give_course_plan")) {
      const subject = /subject code (\w+)/.exec(ctx.prompt)?.[1] ?? "cd";
      calls.push(`plan:${subject}`);
      if (behaviour.beforePlan) await behaviour.beforePlan(subject);
      await ctx.callAppTool("save_page", { url: PAGE_URL, short_name: "Search docs" });
      for (const id of behaviour.planReads?.(subject) ?? []) noteReads.push((await ctx.callAppTool("read_note", { id })).text);
      // A refused answer is asked for again inside the call (once), as for the other planners.
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = behaviour.plan?.(subject, bump(`plan:${subject}`)) ?? planFor();
        if (answer === "limit") return limit();
        if (answer === "error") return [resultError("something odd")];
        if (!(await ctx.callTool(answer as unknown as Record<string, unknown>)).isError) break;
      }
      return [resultOk()];
    }
    if (tool.endsWith("give_trimmed_note")) {
      const noteId = /Trim the note (\w+-\d+)/.exec(ctx.prompt)?.[1] ?? "??";
      const general = /prerequisites must include (\w+-\d+)/.exec(ctx.prompt)?.[1] ?? "??";
      calls.push(`trim:${noteId}`);
      const answer = behaviour.trim?.(noteId, bump(`trim:${noteId}`), ctx.prompt) ?? goodNote({ prerequisites: [general], title: noteId });
      if (answer === "limit") return limit();
      if (answer === "error") return [resultError("something odd")];
      const reply = await ctx.callTool(answer);
      if (reply.isError) await ctx.callTool(answer);
      return [resultOk({ "claude-opus-5-5": { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
    }
    if (tool.endsWith("give_additions")) {
      const noteId = /Add to the note (\w+-\d+)/.exec(ctx.prompt)?.[1] ?? "??";
      calls.push(`improve:${noteId}`);
      if (behaviour.improve === undefined) throw new Error("the test gave no answer for an addition");
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = await behaviour.improve(noteId, bump(`improve:${noteId}`), ctx.prompt);
        if (answer === "limit") return limit();
        if (answer === "error") return [resultError("something odd")];
        if (!(await ctx.callTool(answer)).isError) break;
      }
      return [resultOk({ "claude-opus-5-5": { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
    }
    if (tool.endsWith("give_note")) {
      const noteId = /Write the note (\w+-\d+)/.exec(ctx.prompt)?.[1] ?? "??";
      calls.push(`write:${noteId}`);
      running += 1;
      peak = Math.max(peak, running);
      try {
        await new Promise((r) => setTimeout(r, behaviour.hold === true ? 25 : 0));
        for (const id of behaviour.writerReads?.(noteId) ?? []) noteReads.push((await ctx.callAppTool("read_note", { id })).text);
        if (behaviour.savesPage === true) await ctx.callAppTool("save_page", { url: PAGE_URL, short_name: "Search docs" });
        const answer = behaviour.note?.(noteId, bump(`note:${noteId}`), ctx.prompt) ?? notesFrom(noteId, 0, ctx.prompt);
        if (answer === "limit") return limit();
        if (answer === "error") return [resultError("something odd")];
        if (answer === "declined") return (await ctx.callAppTool("decline", { why: "I will not write this note." }), [resultOk()]);
        const reply = await ctx.callTool(answer);
        if (reply.isError) await ctx.callTool(answer);
        return [resultOk({ "claude-opus-5-5": { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
      } finally {
        running -= 1;
      }
    }
    throw new Error(`the fake model got a call it does not know: ${tool}`);
  });

  const changes = { count: 0, committed: [] as string[] };
  const librarian = new Librarian({
    db: study.db,
    notes,
    sources,
    call: { query: model, tempRoot: study.dir, ...(behaviour.codex === undefined ? {} : { codex: behaviour.codex }) },
    clock: () => now.value,
    page: { fetch: fakeWeb },
    planSize: devPlanSize("3") as PlanSize,
    onChange: () => void (changes.count += 1),
    onNoteCommitted: (id) => void changes.committed.push(id),
    // Waking is driven by the tests, which move the clock and kick the Librarian.
    schedule: () => ({ cancel: () => undefined }),
    ...options,
  });
  return {
    study,
    notes,
    sources,
    librarian,
    model,
    calls,
    noteReads,
    peak: () => peak,
    now,
    changes,
    dispose() {
      librarian.stop();
      study.dispose();
    },
  };
}

/** The names the tests give their subject codes. */
const SUBJECT_NAMES: Record<string, string> = { cd: "Coding", sd: "System design" };

/** Saves the first run (two goals, and a subject of the given kind for each code in `modes`), so the subjects and their plans are queued. */
export function firstRun(f: Fixture, modes: Record<string, CourseKind> = { cd: "taught", sd: "taught" }): void {
  completeFirstRun(
    f.study.db,
    {
      background: { known: "I know Python.", style: "", toward: "" },
      goals: [
        { name: "Get ready for interviews", dueDate: "2026-12-24" },
        { name: "Understand how large systems are built", dueDate: "" },
      ],
      subjects: Object.entries(modes).map(([code, kind]) => ({ code, name: SUBJECT_NAMES[code] ?? code, ...kindFields(kind) })),
    },
    () => f.now.value,
  );
}
