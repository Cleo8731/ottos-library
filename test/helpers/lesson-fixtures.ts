// Small notes with claims files, a saved source, and lessons the Teacher might write about
// them, for the Learn tests.
import { writeFileSync } from "node:fs";
import type { Claim, ClaimsFile } from "../../src/shared/claims.ts";
import type { TeacherLesson } from "../../src/core/teach/lesson-shape.ts";
import type { NoteContext } from "../../src/core/teach/lesson-shape.ts";
import { NoteStore, modelWriter } from "../../src/core/notes/store.ts";
import { sourcePath } from "../../src/core/notes/paths.ts";
import type { NoteDraft } from "../../src/shared/notes.ts";
import { assistantText, fakeQuery, resultOk, type FakeQuery } from "./fake-query.ts";

export const SOURCE_TEXT = `Searching (sample).

Binary search finds a value in a sorted array. It compares the value with the middle item and throws away the half that cannot hold it. Each step halves the range.

An array keeps its items one after another in memory.
`;

const quote = (phrase: string): Claim["basis"] => ({ kind: "quote", source: "web-01", quote: phrase });

/** cd-01 and cd-05 are ready; cd-05's c3 is disputed, and c4 rests on it. */
export const CLAIMS: Record<string, ClaimsFile> = {
  "cd-01": {
    claims: [{ id: "c1", basis: quote("An array keeps its items one after another in memory."), status: "cited" }],
  },
  "cd-05": {
    claims: [
      { id: "c1", basis: quote("Binary search finds a value in a sorted array."), status: "cited" },
      { id: "c2", basis: quote("Each step halves the range."), status: "cited" },
      { id: "c3", basis: { kind: "reasoned", from: [] }, status: "disputed" },
      { id: "c4", basis: { kind: "reasoned", from: ["c3"] }, status: "cited" },
      { id: "c5", basis: { kind: "computed", detail: "log2(1024) = 10" }, status: "cited" },
    ],
  },
};

export const BODIES: Record<string, string> = {
  "cd-01": "An array keeps its items one after another in memory.⟦c1⟧",
  "cd-03": "Two pointers walk an array.⟦c1⟧",
  "cd-05":
    "Binary search finds a value in a sorted array.⟦c1⟧ Each step halves the range.⟦c2⟧ It is always the fastest search.⟦c3⟧ So it takes few steps.⟦c4⟧ A range of 1024 items takes about 10 halvings.⟦c5⟧",
};

const draft = (id: string, title: string, over: Partial<NoteDraft> = {}): NoteDraft => ({
  id,
  title,
  subject: "Coding",
  terms: [title.toLowerCase()],
  prerequisites: [],
  followsFrom: [],
  kindOf: null,
  sources: [{ id: "web-01", kind: "web" }],
  body: BODIES[id] ?? `Text of ${id}.`,
  ...over,
});

/** Writes the fixture notes: cd-01, cd-03 and cd-04 (no claims file, so not ready), cd-05 (builds on cd-01) and cd-09 (builds on cd-05, ready), and the saved source. */
export async function writeFixtureNotes(studyDir: string, store: NoteStore): Promise<void> {
  const by = modelWriter({ model: "test", effort: "none" });
  const put = async (d: NoteDraft, claims?: ClaimsFile): Promise<void> => {
    await store.write({ draft: d, by, what: `Add ${d.id}`, why: "test", ...(claims === undefined ? {} : { claims }) });
  };
  writeFileSync(sourcePath(studyDir, "web-01"), SOURCE_TEXT, "utf8");
  await put(draft("cd-01", "Array"), CLAIMS["cd-01"]);
  await put(draft("cd-03", "Two pointers"));
  await put(draft("cd-04", "Sliding window", { body: "No claims file." }));
  await put(draft("cd-05", "Binary search", { prerequisites: ["cd-01"] }), CLAIMS["cd-05"]);
  await put(
    draft("cd-09", "Halving", { prerequisites: ["cd-05"], body: "Halving a range again and again.⟦c1⟧" }),
    { claims: [{ id: "c1", basis: { kind: "computed", detail: "n / 2^k" }, status: "cited" }] },
  );
}

/** The note context the lesson checks need, for the fixture notes. */
export function noteContext(id: string, title: string, over: Partial<NoteContext> = {}): NoteContext {
  return {
    id,
    title,
    subject: "Coding",
    terms: [title.toLowerCase()],
    prerequisites: [],
    body: BODIES[id] ?? "",
    sources: [{ id: "web-01", kind: "web" }],
    claims: CLAIMS[id] as ClaimsFile,
    ...over,
  };
}

const note = (claim: string, note = "cd-05") => ({ type: "note" as const, refs: [{ note, claim }] });

/** A lesson the Teacher might write about cd-05 that passes every check. */
export function goodLesson(over: Partial<TeacherLesson> = {}): TeacherLesson {
  return {
    win: "You will be able to say how binary search narrows a sorted array.",
    goalLine: "",
    taught: "Told it as guessing a number between 1 and 100.",
    blocks: [
      { kind: "text", text: "Binary search finds a value in a **sorted** array.", source: note("c1") },
      {
        kind: "example",
        title: "Finding 7 in a sorted row",
        steps: [
          { text: "Look at the middle item.", source: note("c1") },
          { text: "Each step halves the range.", source: note("c2") },
        ],
      },
      {
        kind: "reveal",
        prompt: "How many halvings does a range of 1024 items need? Predict, then press reveal.",
        answer: { text: "About 10: $\\log_2 1024 = 10$.", source: note("c5") },
      },
      {
        kind: "question",
        stem: "What must be true of the array for binary search to work?",
        source: note("c1"),
        explanation: "The array must be sorted, because the middle item only tells you which half holds the value if the items are in order.",
        answer: {
          format: "pick",
          options: [
            { text: "It is sorted", right: true, feedback: "Right: the order is what lets you throw half away." },
            { text: "It has no repeated items", right: false, feedback: "Repeats do not stop it; order does matter." },
            { text: "It has an even length", right: false, feedback: "Length does not matter." },
          ],
        },
      },
      { kind: "excerpt", note: "cd-05", claim: "c2" },
      {
        kind: "question",
        stem: "Which of these are true of each step? Choose all that apply.",
        source: note("c2"),
        explanation: "Each step looks at the middle and halves the range.",
        answer: {
          format: "select_all",
          items: [
            { text: "It halves the range", in: true, why: "Yes: each step halves the range." },
            { text: "It looks at the middle item", in: true, why: "Yes: the middle decides which half stays." },
            { text: "It visits every item", in: false, why: "No: half is thrown away without being visited." },
          ],
        },
      },
      {
        kind: "question",
        stem: "Put the steps of one round in order.",
        source: note("c2"),
        explanation: "Look at the middle, compare, throw half away.",
        answer: {
          format: "order",
          steps: ["Look at the middle item", "Compare it with the value", "Throw away the half that cannot hold it"],
          feedback: { right: "Yes.", wrong: "Look first, compare, then throw away." },
        },
      },
    ],
    ...over,
  };
}

/** A short lesson that cites one claim of a note (cd-01's c1 by default), for tests that do not care what it says. */
export function simpleLesson(noteId = "cd-01", claim = "c1"): TeacherLesson {
  const source = note(claim, noteId);
  return {
    win: "You will be able to say what the note says.",
    goalLine: "",
    taught: "Plainly.",
    blocks: [
      { kind: "text", text: "The note says it.", source },
      {
        kind: "question",
        stem: "Which is right?",
        source,
        explanation: "The first one, because the note says so.",
        answer: {
          format: "pick",
          options: [
            { text: "The first", right: true, feedback: "Yes." },
            { text: "The second", right: false, feedback: "No." },
          ],
        },
      },
      {
        kind: "question",
        stem: "Which is wrong?",
        source,
        explanation: "The second one, because the note does not say so.",
        answer: {
          format: "pick",
          options: [
            { text: "The first", right: false, feedback: "No." },
            { text: "The second", right: true, feedback: "Yes." },
          ],
        },
      },
      { kind: "text", text: "That is all.", source },
    ],
  };
}

/**
 * A fake model that writes the given lessons in turn: it calls the lesson tool with the
 * first; if the call layer refuses it (a failed check), it calls again with the next.
 */
export function scriptedTeacher(outputs: readonly unknown[]): FakeQuery {
  const queue = [...outputs];
  return fakeQuery(async ({ callTool }) => {
    while (queue.length > 0) {
      const reply = await callTool(queue.shift() as Record<string, unknown>);
      if (!reply.isError) break;
    }
    return [assistantText("done"), resultOk({ "claude-opus-5-5": { inputTokens: 900, outputTokens: 1800, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
  });
}
