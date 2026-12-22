// What the user sees in Review and on Home (milestone 2a, step 4), rendered from made-up data with no model: the quiz
// (no key or feedback, Skip apart, "I don't know" muted), the corner notice and the skip notice, the review screen
// (misses open, passes folded, carried rows, pre-tick lines, "The key is wrong"), the end card, Home's Review card
// with its notices, the lessons and the progress lines.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import type { Question, Response } from "../src/shared/lesson.ts";
import type { ConceptSkip } from "../src/shared/goals.ts";
import type { EndSummary, GoalProgress, HomeReview, QuizQuestion, ReviewedAnswer, ReviewRow, ReviewScreen } from "../src/shared/review-session.ts";
import { active, choice, course, end, home } from "./helpers/review-page.ts";
import { pickQuestion } from "./helpers/review-fixture.ts";
import { givenInWords, keyInWords, stemSaysChooseAll } from "../src/shared/question-words.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
type Component = ComponentType<Record<string, unknown>>;
let QuizView: Component;
let SkippedBar: Component;
let QuizForms: { canSubmit: (body: QuizQuestion["body"], draft: unknown) => boolean; responseOf: (body: QuizQuestion["body"], draft: unknown) => Response | null; initialDraft: (body: QuizQuestion["body"]) => unknown };
let ReviewScreenView: Component;
let continueWords: (ticked: number) => { count: string; button: string; working: string };
let EndCard: Component;
let ReviewOverview: Component;
let ReviewCardView: Component;
let WhyPlan: Component;
let ProgressLinesView: Component;
let progress: { countsOf: (l: GoalProgress, today: string, show: boolean) => string };
let HomeLessonsView: Component;
let QuestionBlockView: Component;
let citations: { buildCiteIndex: (l: Record<string, unknown>) => unknown };

before(async () => {
  r = await startRenderer();
  const quiz = await r.load<{ QuizView: Component; SkippedBar: Component }>("src/renderer/review/QuizView.tsx");
  QuizView = quiz.QuizView;
  SkippedBar = quiz.SkippedBar;
  QuizForms = await r.load<typeof QuizForms>("src/renderer/review/QuizForms.tsx");
  const rows = await r.load<{ ReviewScreenView: Component; continueWords: typeof continueWords }>("src/renderer/review/ReviewRows.tsx");
  ReviewScreenView = rows.ReviewScreenView;
  continueWords = rows.continueWords;
  ReviewOverview = (await r.load<{ ReviewOverview: Component }>("src/renderer/review/ReviewOverview.tsx")).ReviewOverview;
  EndCard = (await r.load<{ EndCard: Component }>("src/renderer/review/EndCard.tsx")).EndCard;
  const card = await r.load<{ ReviewCardView: Component; WhyPlan: Component }>("src/renderer/home/ReviewCard.tsx");
  ReviewCardView = card.ReviewCardView;
  WhyPlan = card.WhyPlan;
  const lines = await r.load<{ ProgressLinesView: Component } & typeof progress>("src/renderer/home/ProgressLines.tsx");
  ProgressLinesView = lines.ProgressLinesView;
  progress = lines;
  HomeLessonsView = (await r.load<{ HomeLessonsView: Component }>("src/renderer/home/HomeLessons.tsx")).HomeLessonsView;
  QuestionBlockView = (await r.load<{ QuestionBlockView: Component }>("src/renderer/learn/QuestionBlock.tsx")).QuestionBlockView;
  citations = await r.load<typeof citations>("src/renderer/learn/citations.ts");
});
after(async () => {
  await r.close();
});

const none = (): void => undefined;

const pickBody: QuizQuestion["body"] = { format: "pick", options: [{ id: "o1", text: "The right one" }, { id: "o2", text: "A wrong one" }] };
const quizQuestion: QuizQuestion = { answerId: 7, questionId: 3, noteId: "cd-05", title: "Binary search", subject: "Coding", stem: "What must be true of the array?", body: pickBody };

const quizProps = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  question: quizQuestion,
  number: 3,
  total: 12,
  corner: null,
  showTargets: false,
  busy: false,
  onSubmit: none,
  onSkip: none,
  onFinish: none,
  onCornerBack: none,
  onCornerMore: none,
  ...over,
});

test("the quiz shows the question, its options and the three buttons, and never a grade, a key or feedback", () => {
  const html = r.html(createElement(QuizView, quizProps()));
  assert.match(html, /Coding · Question 3 of 12/);
  assert.match(html, /What must be true of the array\?/);
  assert.match(html, /The right one/);
  assert.match(html, /A wrong one/);
  // Submit waits for a choice; "I don't know" and Skip are there.
  assert.match(html, /<button[^>]*disabled=""[^>]*>Submit(<kbd[^>]*>[^<]*<\/kbd>)?(<\/span>)?<\/button>/);
  assert.match(html, /I don&#x27;t know(<kbd[^>]*>[^<]*<\/kbd>)?(<\/span>)?<\/button>/);
  assert.match(html, />Skip(<kbd[^>]*>[^<]*<\/kbd>)?(<\/span>)?<\/button>/);
  assert.match(html, /Finish for now/);
  for (const word of ["Right.", "Not quite", "The answer", "Answer from", "feedback"]) assert.ok(!html.includes(word), `nothing says ${word}`);
  // The concept's name is not given away above the question.
  assert.doesNotMatch(html, /Binary search/);
});

test("an answer being made is the app's to keep: the quiz opened again shows the option that was picked, and another question starts empty", async () => {
  const store = await r.load<{ setLasting: (key: string, next: unknown, initial: unknown) => void; forgetLasting: (key: string) => void }>("src/renderer/lasting.ts");
  store.setLasting("quiz-draft/7", { kind: "pick", choice: "o2" }, { kind: "pick", choice: null });
  const html = r.html(createElement(QuizView, quizProps()));
  assert.equal((html.match(/checked=""/g) ?? []).length, 1, "one option is picked");
  assert.doesNotMatch(html, /<button[^>]*disabled=""[^>]*>Submit/, "Submit is ready");
  const other = r.html(createElement(QuizView, quizProps({ question: { ...quizQuestion, answerId: 8 } })));
  assert.doesNotMatch(other, /checked=""/, "the next question has nothing picked");
  store.forgetLasting("quiz-draft/7");
  assert.doesNotMatch(r.html(createElement(QuizView, quizProps())), /checked=""/);
});

test("the quiz has one row of actions under the answers: Skip at the left end, then I don't know and Submit at the right end (M1, M46)", () => {
  const html = r.html(createElement(QuizView, quizProps()));
  const row = /<div class="quiz-actions bottom-bar action-row">(.*?)<\/div>/s.exec(html)?.[1] ?? "";
  assert.match(row, /^<button[^>]*row-start[^>]*>Skip/, "Skip comes first and holds the left end");
  assert.ok(row.indexOf("Skip") < row.indexOf("I don&#x27;t know") && row.indexOf("I don&#x27;t know") < row.indexOf("Submit"), "Skip, I don't know, Submit");
  assert.match(row, /lesson-button primary[^>]*>Submit/, "Submit is the filled button and the last one");
  assert.ok(html.indexOf("choices") < html.indexOf("quiz-actions"), "the row sits right under the last answer");
  assert.match(html, /class="quiz-actions bottom-bar/, "a question taller than the window keeps the row at the bottom of the panel");
});

test("the quiz names its keys: a chip on each option and button, each key told to screen readers, and no hint line", () => {
  const html = r.html(createElement(QuizView, quizProps()));
  assert.match(html, /<kbd class="key-chip" aria-hidden="true">1<\/kbd><\/label>/, "option 1 has its chip");
  assert.match(html, /<kbd class="key-chip" aria-hidden="true">2<\/kbd><\/label>/);
  assert.doesNotMatch(html, /key-hint/);
  assert.match(html, /aria-keyshortcuts="S"[^>]*>Skip<kbd class="key-chip" aria-hidden="true">S<\/kbd>/);
  assert.match(html, /aria-keyshortcuts="0"[^>]*>I don&#x27;t know<kbd class="key-chip" aria-hidden="true">0<\/kbd>/);
  assert.match(html, /aria-keyshortcuts="Enter"[^>]*>Submit<kbd class="key-chip" aria-hidden="true">Enter<\/kbd>/);
});

test("Finish for now is offered before any answer", () => {
  assert.match(r.html(createElement(QuizView, quizProps())), /Finish for now/);
});

test("a concept skipped before comes up with the corner notice and its two buttons; its words name no target unless targets are on", () => {
  const skip: ConceptSkip = { subjectName: "System Design", target: 0.84, normalTarget: 0.9, liftedByGoal: true };
  const plain = r.html(createElement(QuizView, quizProps({ corner: skip })));
  assert.match(plain, /You skipped this before, so it comes up less often than the rest of System Design\./);
  assert.match(plain, />Back to normal<\/button>/);
  assert.match(plain, />See it more often again<\/button>/);
  assert.doesNotMatch(plain, /84%/);
  const targets = r.html(createElement(QuizView, quizProps({ corner: skip, showTargets: true })));
  assert.match(targets, /Its target is 84%; the goal&#x27;s is 90%\./);
});

test("the notice after a Skip names the concept and offers Undo; with targets on it gives the new target", () => {
  const skipped = { answerId: 7, noteId: "cd-05", title: "Hash tables", target: 0.82 };
  const plain = r.html(createElement(SkippedBar, { skipped, showTargets: false, onUndo: none, busy: false }));
  assert.match(plain, /Skipped: Hash tables\. It will come up a little less often\./);
  assert.match(plain, />Undo<\/button>/);
  assert.doesNotMatch(plain, /82%/);
  assert.match(r.html(createElement(SkippedBar, { skipped, showTargets: true, onUndo: none, busy: false })), /Its target is now 82%\./);
});

test("each format's answer becomes a response only when it is complete", () => {
  const { canSubmit, responseOf, initialDraft } = QuizForms;
  const pick = pickBody;
  assert.equal(canSubmit(pick, initialDraft(pick)), false);
  assert.deepEqual(responseOf(pick, { kind: "pick", choice: "o2" }), { kind: "pick", choice: "o2" });
  const all: QuizQuestion["body"] = { format: "select_all", items: [{ id: "a", text: "A" }, { id: "b", text: "B" }] };
  assert.equal(responseOf(all, initialDraft(all)), null, "nothing chosen yet");
  assert.deepEqual(responseOf(all, { kind: "select_all", chosen: ["b"] }), { kind: "select_all", chosen: ["b"] });
  const order: QuizQuestion["body"] = { format: "order", pieces: [{ id: "p2", text: "Second" }, { id: "p1", text: "First" }] };
  assert.deepEqual(responseOf(order, initialDraft(order)), { kind: "order", order: ["p2", "p1"] }, "the order shown is the answer until it is moved");
  const match: QuizQuestion["body"] = { format: "match", left: [{ id: "l1", text: "L1" }, { id: "l2", text: "L2" }], right: [{ id: "r1", text: "R1" }, { id: "r2", text: "R2" }] };
  assert.equal(responseOf(match, { kind: "match", pairs: { l1: "r1" } }), null, "every item needs its partner");
  assert.deepEqual(responseOf(match, { kind: "match", pairs: { l1: "r1", l2: "r2" } }), { kind: "match", pairs: { l1: "r1", l2: "r2" } });
});

test("a match question in the quiz is two columns of items that can be pressed, and no drop-down", () => {
  const body: QuizQuestion["body"] = { format: "match", left: [{ id: "l1", text: "Round robin" }, { id: "l2", text: "IP hash" }], right: [{ id: "r1", text: "Takes turns" }, { id: "r2", text: "Same client, same server" }] };
  const html = r.html(createElement(QuizView, quizProps({ question: { ...quizQuestion, body } })));
  assert.doesNotMatch(html, /<select/);
  assert.equal((html.match(/data-match-side="left"/g) ?? []).length, 2);
  assert.equal((html.match(/data-match-side="right"/g) ?? []).length, 2);
  assert.equal((html.match(/role="button"[^>]*tabindex="0"|tabindex="0"[^>]*role="button"/g) ?? []).length, 4, "every item takes the keyboard focus");
  assert.match(html, /Round robin/);
  assert.match(html, /Same client, same server/);
  assert.match(html, /aria-label="How to join the pairs"/, "a small ? holds the two ways to join a pair");
  assert.match(html, /role="tooltip"[^>]*>Press an item and then its partner, or drag from one to the other\./);
  assert.doesNotMatch(r.html(createElement(QuizView, quizProps())), /role="tooltip"/, "a multiple-choice question has no ?");
});

test("a partially paired answer is still joined when its question is resumed", async () => {
  const store = await r.load<{ setLasting: (key: string, next: unknown, initial: unknown) => void; forgetLasting: (key: string) => void }>("src/renderer/lasting.ts");
  const body = { format: "match", left: [{ id: "l1", text: "Left" }, { id: "l2", text: "Other" }], right: [{ id: "r1", text: "One" }, { id: "r2", text: "Two" }] };
  store.setLasting("quiz-draft/7", { kind: "match", pairs: { l1: "r2" } }, null);
  const draw = () => r.html(createElement(QuizView, quizProps({ question: { ...quizQuestion, body } })));
  assert.match(draw(), /joined to: Two/);
  assert.match(draw(), /joined to: Left/);
  store.forgetLasting("quiz-draft/7");
  assert.doesNotMatch(draw(), /joined to:/);
});

test("joining two items of a match takes the place of the line either one had", async () => {
  const { pairsAfterJoin } = await r.load<{ pairsAfterJoin: (pairs: Record<string, string>, left: string, right: string) => Record<string, string> }>("src/renderer/review/MatchBoard.tsx");
  assert.deepEqual(pairsAfterJoin({}, "l1", "r2"), { l1: "r2" });
  assert.deepEqual(pairsAfterJoin({ l1: "r2", l2: "r1" }, "l1", "r1"), { l1: "r1" }, "l1 leaves r2, and r1 leaves l2");
  assert.deepEqual(pairsAfterJoin({ l1: "r2", l2: "r1" }, "l3", "r3"), { l1: "r2", l2: "r1", l3: "r3" });
  assert.deepEqual(pairsAfterJoin({ l1: "r2" }, "l1", "r2"), { l1: "r2" }, "the same pair again changes nothing");
});

// ---- The review screen ------------------------------------------------------------------

function answered(noteId: string, grade: ReviewedAnswer["grade"], over: { stem?: string; id?: number; day?: string } = {}): ReviewedAnswer {
  const written = pickQuestion(noteId, over.stem === undefined ? {} : { stem: over.stem });
  const response: Response = grade === "pass" ? { kind: "pick", choice: "o1" } : grade === "idk" ? { kind: "idk" } : { kind: "pick", choice: "o2" };
  return { answerId: over.id ?? 1, questionId: over.id ?? 1, day: over.day ?? "2026-12-15", grade, written, response };
}

const row = (noteId: string, title: string, current: ReviewedAnswer | null, over: Partial<ReviewRow> = {}): ReviewRow => ({ noteId, title, subject: "Coding", current, earlier: [], ticked: false, note: "", preTick: null, ...over });

function screenHtml(screen: ReviewScreen): string {
  return r.html(createElement(ReviewScreenView, { screen, busy: false, today: "2026-12-15", onTick: none, onKeyWrong: none, onContinue: none }));
}

test("removing the last answer keeps Finish sitting and clears the controls for marking rows", () => {
  const html = screenHtml({ sessionId: 24, carried: [], rows: [] });
  assert.match(html, /class="page-message".*No answers left to review\..*class="button-row".*Finish sitting/s);
  assert.doesNotMatch(html, /marked unclear|go on to a conversation|review-continue/);
});

test("returning to a disputed answer restores its open row and reason in that sitting alone", async () => {
  const store = await r.load<{ setLasting: (key: string, next: unknown, initial: unknown) => void; forgetLastingUnder: (key: string) => void }>("src/renderer/lasting.ts");
  const place = "review/12/row/cd-01";
  const rows = [row("cd-01", "Array", answered("cd-01", "pass", { id: 42 }))];
  try {
    store.setLasting(`${place}/expanded`, true, false);
    store.setLasting(`${place}/confirm`, 42, null);
    store.setLasting(`${place}/reason/42`, "Both options fit.", "");
    const html = screenHtml({ sessionId: 12, rows, carried: [] });
    assert.match(html, /class="review-row pass" open=""/);
    assert.match(html, /class="key-wrong-confirm".*value="Both options fit\.".*Take it out.*Cancel/s);
    assert.doesNotMatch(screenHtml({ sessionId: 13, rows, carried: [] }), /key-wrong-confirm|Both options fit/);
  } finally {
    store.forgetLastingUnder(place);
  }
});

test("the review screen opens the misses and folds the passes to their stem and answer", () => {
  const html = screenHtml({
    sessionId: 1,
    carried: [],
    rows: [row("cd-05", "Binary search", answered("cd-05", "miss", { id: 1, stem: "Why must the array be sorted?" })), row("cd-01", "Array", answered("cd-01", "pass", { id: 2, stem: "What is an array?" }))],
  });
  const miss = /<details class="review-row miss" open=""[^>]*>/.test(html);
  const pass = /<details class="review-row pass"(?! open)[^>]*>/.test(html);
  assert.ok(miss, "a miss is open");
  assert.ok(pass, "a pass is folded");
  assert.match(html, /Your answer: <div class="lesson-prose inline"><p>The right one<\/p>/, "the folded pass shows what the user gave");
  assert.match(html, /class="grade-tag miss">Not quite</, "the open miss shows its grade");
  assert.doesNotMatch(html, /class="verdict"/, "the row heading already has the current grade");
  assert.match(html, />Finish sitting(<kbd[^>]*>[^<]*<\/kbd>)?(<\/span>)?<\/button>/, "with nothing ticked the button says the sitting ends");
  assert.doesNotMatch(html, /key-hint/);
  assert.match(html, /aria-keyshortcuts="Enter"[^>]*>(<span class="work-face">)?Finish sitting<kbd/, "the button says its key to screen readers");
  assert.match(html, />The key is wrong<\/button>/);
  assert.match(html, /Open the note: Binary search/);
  assert.match(html, /Unclear<\/span>/);
  assert.ok(html.indexOf("Binary search") < html.indexOf("Array"), "misses come first");
});

test("the bar at the bottom of the review screen counts the ticked rows, and its button says what happens next", () => {
  assert.deepEqual(continueWords(0), { count: "Nothing marked unclear", button: "Finish sitting", working: "Finishing…" });
  assert.equal(continueWords(1).count, "1 marked unclear");
  assert.equal(continueWords(2).count, "2 marked unclear");
  assert.equal(continueWords(2).button, "Continue");
  const none = screenHtml({ sessionId: 1, carried: [], rows: [row("cd-05", "Binary search", answered("cd-05", "miss"))] });
  assert.match(none, /class="review-continue bottom-bar action-row"/, "the row is the page's bottom bar");
  assert.match(none, /<p class="review-count" role="status">Nothing marked unclear<\/p>/);
  assert.match(none, /Unclear answers go on to a conversation\. The rest are done\./, "the bar says what the ticks lead to");
  const some = screenHtml({
    sessionId: 1,
    carried: [row("cd-02", "Hash map", null, { earlier: [answered("cd-02", "miss")], ticked: true, preTick: "carried" })],
    rows: [row("cd-05", "Binary search", answered("cd-05", "miss"), { ticked: true }), row("cd-01", "Array", answered("cd-01", "pass", { id: 2 }))],
  });
  assert.match(some, /<p class="review-count" role="status">2 marked unclear<\/p>/, "rows that come ticked are counted");
  assert.match(some, /aria-keyshortcuts="Enter"[^>]*>(<span class="work-face">)?Continue<kbd/, "with rows ticked the button is Continue, and keeps its Enter chip");
  assert.doesNotMatch(some, /Finish sitting/);
});

test("a folded answer with maths or code shows it drawn, not as raw markup", () => {
  const pass = answered("cd-01", "pass", { id: 3 });
  const body = pass.written.question.body;
  assert.equal(body.format, "pick");
  if (body.format === "pick") body.options = body.options.map((o) => (o.id === "o1" ? { ...o, text: "$O(n^2)$ with `seen`" } : o));
  const html = screenHtml({ sessionId: 1, carried: [], rows: [row("cd-01", "Array", pass)] });
  const given = html.slice(html.indexOf('class="row-given"'), html.indexOf("</summary>"));
  assert.match(given, /class="katex"/, "the maths is drawn");
  assert.match(given, /<code>seen<\/code>/, "the code is drawn as code");
  assert.ok(!given.includes("$O("), "no dollar signs show");
});

test("a choose-all question says so once: the form adds the line only when the question's own words lack it", () => {
  assert.equal(stemSaysChooseAll("Which of these are true of a hash map? Choose all that apply."), true);
  assert.equal(stemSaysChooseAll("Select ALL THAT APPLY: which hold?"), true);
  assert.equal(stemSaysChooseAll("Which of these are true of a hash map?"), false);
});

test("a select-all answer in words joins its items without a full stop before each semicolon", () => {
  const question = pickQuestion("cd-02").question;
  const all: Question = { ...question, body: { format: "select_all", items: [{ id: "a", text: "Fast on average.", in: true, why: "" }, { id: "b", text: "Keys collide.", in: true, why: "" }, { id: "c", text: "Sorted.", in: false, why: "" }] } };
  assert.equal(givenInWords(all, { kind: "select_all", chosen: ["a", "b"] }), "Fast on average; Keys collide");
  assert.equal(keyInWords(all), "Fast on average; Keys collide");
});

test("a row can come ticked, with the line that says why and the user's note", () => {
  const twice = screenHtml({ sessionId: 1, carried: [], rows: [row("cd-05", "Binary search", answered("cd-05", "miss"), { ticked: true, preTick: "missed_twice" })] });
  assert.match(twice, /Missed at its last two reviews, so it is ticked for you\./);
  assert.match(twice, /<input type="checkbox" checked=""/);
  const carried = screenHtml({ sessionId: 1, carried: [row("cd-02", "Hash map", null, { earlier: [answered("cd-02", "miss", { day: "2026-12-10" })], ticked: true, note: "I mix it up with a set", preTick: "carried" })], rows: [] });
  assert.match(carried, /You ticked this before and did not finish it\./);
  assert.match(carried, /value="I mix it up with a set"/);
  assert.match(carried, /From before/);
  assert.match(carried, /class="grade-tag miss">Not quite</, "a row from before says how its answer went, as every row does");
  assert.match(carried, /<p class="review-answer-heading">Answered December 10, 2026<\/p>/);
  assert.doesNotMatch(carried, /Carried|Earlier miss|class="verdict"/, "the section's name and the grade are said once");
  const plain = screenHtml({ sessionId: 1, carried: [], rows: [row("cd-05", "Binary search", answered("cd-05", "miss"))] });
  assert.doesNotMatch(plain, /ticked for you|ticked this before/);
});

test("a concept missed again sits in one row with its earlier miss shown inside", () => {
  const html = screenHtml({ sessionId: 1, carried: [], rows: [row("cd-05", "Binary search", answered("cd-05", "miss", { id: 5 }), { earlier: [answered("cd-05", "miss", { id: 2, day: "2026-12-12" })] })] });
  assert.equal((html.match(/<details/g) ?? []).length, 1, "one row");
  assert.equal((html.match(/review-answer"/g) ?? []).length, 2, "both answers are inside it");
  assert.match(html, /<p class="review-answer-heading">Earlier miss, December 12, 2026<\/p>/, "the earlier one says how it went and when");
  assert.doesNotMatch(html, /class="verdict"/);
  const unknown = screenHtml({ sessionId: 1, carried: [], rows: [row("cd-05", "Binary search", answered("cd-05", "miss", { id: 5 }), { earlier: [answered("cd-05", "idk", { id: 2, day: "2026-12-12" })] })] });
  assert.match(unknown, /<p class="review-answer-heading">Earlier “I don&#x27;t know”, December 12, 2026<\/p>/);
});

test("a screen with nothing answered says the rows are still open from before", () => {
  const html = screenHtml({ sessionId: 1, carried: [row("cd-02", "Hash map", null, { earlier: [answered("cd-02", "miss")] })], rows: [] });
  assert.match(html, /From before\s<span class="count">\(1\)<\/span>/);
  assert.doesNotMatch(html, /Nothing was answered|class="review-lead"/);
});

test("an answered match question draws its pairs and the right partner where they differ", () => {
  const base = pickQuestion("sd-01").question;
  const question: Question = {
    ...base,
    body: {
      format: "match",
      left: [{ id: "l1", text: "Round robin" }, { id: "l2", text: "IP hash" }],
      right: [{ id: "r1", text: "Takes turns" }, { id: "r2", text: "Same client, same server" }],
      key: { l1: "r1", l2: "r2" },
      feedback: { right: "Yes.", wrong: "Round robin takes turns." },
    },
  };
  const index = citations.buildCiteIndex({ blocks: [{ kind: "question", question }], citations: {} });
  const html = r.html(createElement(QuestionBlockView, { question, response: { kind: "match", pairs: { l1: "r1", l2: "r1" } }, onAnswer: none, index }));
  assert.match(html, /Round robin/);
  assert.match(html, /<li class="choice match-pair key">/, "the right pair");
  assert.match(html, /<li class="choice match-pair wrong">/, "the wrong pair");
  assert.match(html, /The answer: .*Same client, same server/s);
  assert.match(html, /Round robin takes turns\./);
});

// ---- The end card --------------------------------------------------------------------------------

const endHtml = (e: EndSummary) => r.html(createElement(EndCard, { end: e, openFailure: none }));
const cardHtml = (review: HomeReview) => r.html(createElement(ReviewCardView, { review, onOpenGoals: none, whyButton: null }));
const page = (day: HomeReview) => r.html(createElement(ReviewOverview, { day, refresh: none, onFinish: none, openFailure: none }));
const words = (html: string) => html.replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'").replaceAll("\u00a0", " ");
const failure = { ids: ["ab-01", "ab-02"], reason: null, retrying: false };

test("the finish page names the sitting, gives the result and keeps Done primary on an early finish", () => {
  const html = endHtml(end({ left: { questions: 10, minutes: 4.2 } }));
  assert.match(words(html), /Mixed review4 of 5 answers rightQuestions left today \(10\)About 4 minutes/);
  assert.match(html, /quiet.*Continue quiz.*class="primary".*>Done</);
  const other = { questions: 4, minutes: 2 };
  const c = end({ courseName: "AB", courseCode: "ab", skipped: 1, other });
  assert.match(words(endHtml(c)), /AB4 of 5 answers rightSkipped \(1\)Questions left in other courses \(4\)About 2 minutesDone/);
  assert.match(words(endHtml({ ...c, left: other, kind: "extra" })), /Extra questions left in AB \(4\).*Continue quiz/);
  assert.match(words(endHtml(end({ answered: 0, skipped: 2 }))), /No questions answered\.Skipped \(2\)/);
  assert.match(words(endHtml(end({ answered: 0, earlierReviewed: 3 }))), /Earlier answers reviewed \(3\)/);
  assert.match(words(endHtml(end({ how: "conversation_skipped" }))), /Your unclear answers are saved\./);
});

test("Keep going offers the chosen course, with All only above ten", () => {
  const more = endHtml(end({ courseName: "AB", courseCode: "ab", planDone: true, keepGoing: { available: 24 } }));
  assert.match(words(more), /Today's plan is done\.DoneMore questions due in ABKeep going \(10\)All \(24\)/);
  assert.doesNotMatch(endHtml(end()), /Keep going/);
  assert.doesNotMatch(endHtml(end({ keepGoing: { available: 7 } })), /All /);
});

test("a failed day and a failed sitting have one retry and Open, without a promise about tomorrow", () => {
  for (const html of [endHtml(end({ failure, how: "nothing_asked", answered: 0 })), page(home({ mixed: choice({ failure }) })), cardHtml(home({ mixed: choice({ failure }) }))]) {
    assert.match(words(html), /Questions that couldn't be written \(2\).*Try all againOpen/);
    assert.doesNotMatch(html, /tomorrow|Nothing is due|done for today|answers right/);
  }
  assert.match(words(endHtml(end({ failure: { ...failure, ids: ["ab-01"] } }))), /Try againOpen/);
  assert.match(words(page(home({ mixed: choice({ failure: { ...failure, retrying: true } }) }))), /Trying again…/);
});

test("empty states take the place of the course list", () => {
  const mixed = choice();
  assert.match(page(home({ mixed })), /Nothing is due for review today\./);
  assert.match(page(home({ mixed, courses: [] })), /There are no courses to review yet\./);
  assert.match(page(home({ mixed, courses: [{ ...course("ab", 0), priority: "off" }] })), /Review is off for every course\./);
  const done = page(home({ mixed: choice({ answeredToday: 4, skippedToday: 2 }) }));
  assert.match(words(done), /Review done for today\.Answered \(4\) Skipped \(2\)/);
  assert.doesNotMatch(done, /<button|<ul/);
});

test("a single course appears once, and the mixed choice and tip appear only for overlapping counts in several courses", () => {
  const one = page(home());
  assert.match(words(one), /ABQuestions left \(23\)About 9 minutesStart review/);
  assert.doesNotMatch(one, /mixed|<ul/);
  const courses = [...home().courses, course("ef", 1)];
  assert.match(page(home({ courses })), /Other courses/);
  assert.doesNotMatch(page(home({ courses })), /Shared questions/);
  courses.push(course("gh", 2, { left: { questions: 1, minutes: 0.4 }, ready: 1 }));
  const html = page(home({ courses, sharedQuestions: 1 }));
  assert.match(html, /Start mixed review/);
  assert.match(html, /Start GH review, 1 question/);
  assert.match(html, /Under 1 min/);
  // FloatTip keeps the description at the heading and draws the tip against the window when it opens.
  const heading = html.match(/<h2[^>]*>Questions by course.*?<\/h2>/)?.[0] ?? "";
  assert.match(heading, /<button[^>]*aria-label="About shared questions"[^>]*aria-describedby="([^"]+)".*<span id="\1" hidden[^>]*>Shared questions count in each course\. You answer them once\./);
  assert.equal((html.match(/Shared questions/g) ?? []).length, 1);
});

test("course groups, the paused quiz and the writing wait", () => {
  const ready = { ready: 1, left: { questions: 1, minutes: 2 } };
  const courses = [course("ab", 0), course("cd", 1, { extras: 12, canKeepGoing: true }), course("ef", 2, { ...ready, ready: 0, writing: 1 }), course("gh", 3, ready)];
  const html = page(home({ courses, active: active({ courseCode: "gh" }) }));
  assert.match(words(html), /In progress.*Question 2 of 4Finish for nowResume quiz.*Please finish this sitting/);
  assert.match(html, /data-course="gh".*data-course="ef".*Writing questions….*data-course="cd".*data-course="ab"/);
  assert.match(html, /aria-label="Start GH review, 1 question"[^>]*disabled/);
  assert.match(words(html), /Outside today's planKeep going \(10\)All \(12\)/);
  assert.match(words(page(home({ active: active({ state: "writing" }) }))), /Writing questions…Finish for nowOpen/);
});

test("Home opens the day's choices, except for a named resume", () => {
  const start = cardHtml(home());
  assert.match(words(start), /Questions left \(23\)About 9 minutesOpen Review/);
  assert.match(start, />Goals<\/button>/);
  assert.match(words(cardHtml(home({ active: active() }))), /ABQuestion 2 of 4Resume quiz/);
  assert.match(words(cardHtml(home({ mixed: choice({ left: { questions: 1, minutes: 0.3 } }) }))), /Questions left \(1\)About 1 minute/);
});

test("Home counts extras and leaves the choice to Review", () => {
  const mixed = choice({ hadPlan: true, extras: 31, canKeepGoing: true });
  const done = cardHtml(home({ mixed }));
  assert.match(words(done), /Today's plan is done\.More due \(31\)Open Review/);
  assert.doesNotMatch(done, /Keep going/);
  assert.match(cardHtml(home({ mixed: { ...mixed, hadPlan: false } })), /No questions are planned for today/);
  assert.match(cardHtml(home({ mixed: choice() })), /Nothing is due for review today\./);
});

test("Home asks for minutes and reports failed and paused writing", () => {
  assert.match(cardHtml(home({ minutesSet: false })), /How many minutes a day can you give Review\?/);
  const busy = cardHtml(home({ mixed: { ...home().mixed, writing: 3, failure } }));
  assert.doesNotMatch(busy, /written ahead|to go/);
  assert.match(words(busy), /Open Review.*Try all again/);
  const held = "Writing questions is paused.";
  assert.match(cardHtml(home({ held })), /Writing questions is paused/);
  assert.doesNotMatch(page(home({ held })), /Writing questions is paused/);
  assert.match(page(home({ held, mixed: { ...home().mixed, held: 1 } })), /Starting this review will use some of your remaining allowance/);
});

test("Why shows the day's plan with its numbers", () => {
  const plan = {
    studyDay: "2026-12-15",
    madeAt: "t",
    limitMinutes: 30,
    heldMinutes: 2,
    extraMinutes: 3.2,
    roomMinutes: 28,
    carried: [],
    order: ["cd-05"],
    leftOut: ["cd-01"],
    trace: [
      { noteId: "cd-05", title: "Binary search", subject: "cd", dueDay: "2026-12-14", recall: 0.714, target: 0.85, minutes: 0.5, minutesFromQuestion: true, relearn: true, part: "rest", share: null, place: 1, fit: true },
      { noteId: "cd-01", title: "Array", subject: "cd", dueDay: "2026-12-15", recall: 0.8, target: 0.85, minutes: 0.5, minutesFromQuestion: true, relearn: false, part: "rest", share: null, place: null, fit: false },
    ],
    cuts: { answered_today: 0, skipped_today: 0, taught_today: 0, no_question: 0 },
    putFirstMinutes: 0,
    putFirstOverLimit: false,
    noteHashes: {},
  };
  const html = r.html(createElement(WhyPlan, { plan }));
  assert.match(html, /The day&#x27;s limit is 30 minutes\. 2 are already held/);
  assert.match(html, /Extra questions use about 3 minutes outside the plan/);
  assert.match(html, /Asked, number 1/);
  assert.match(html, /Left out by the limit/);
  assert.match(html, />71%</);
  assert.match(html, />85%</);
});

test("each course's next lesson is on Home, with Start, and Continue for one begun", () => {
  const html = r.html(createElement(HomeLessonsView, { lessons: [{ noteId: "cd-06", title: "Halving a range", subject: "Coding", status: "written" }, { noteId: "sd-04", title: "Sharding", subject: "System design", status: "in_progress" }], onStart: none }));
  assert.match(html, /Halving a range/);
  assert.match(html, /System design/);
  assert.match(html, />Start<\/button>/);
  assert.match(html, />Continue<\/button>/);
  const empty = r.html(createElement(HomeLessonsView, { lessons: [], onStart: none }));
  assert.match(empty, /<h2 class="home-box-title">Lessons<\/h2>/);
  assert.match(empty, /No lesson is waiting yet\./);
});

const dated: GoalProgress = { goalId: 1, name: "Interviews", readyToday: 0.24, lessonsToTake: 6, practiceToReach: 4, dated: { date: "2027-01-14", level: "strong", target: 0.9, ready: 18, needReviews: 42, notStarted: 142 }, undated: null };
const undated: GoalProgress = { goalId: 2, name: "Understand databases", readyToday: 0.5, lessonsToTake: 0, practiceToReach: 0, dated: null, undated: { started: 62, notStarted: 140 } };

test("each goal shows recall on Home and only the work still outstanding, and nothing when there are no goals", () => {
  const html = r.html(createElement(ProgressLinesView, { lines: [dated, undated], today: "2026-12-15", showTargets: false, onOpenGoals: none }));
  assert.match(html, /Interviews/);
  assert.match(html, /Ready today: 24%/);
  assert.match(html, /Lessons to take \(6\)/);
  assert.match(html, /Practice to reach \(4\)/);
  assert.match(html, /Understand databases/);
  assert.match(html, /Ready today: 50%/);
  assert.doesNotMatch(html.split("Understand databases")[1]!, /Lessons to take|Practice to reach/);
  assert.doesNotMatch(html, /overdue|on track/i);
  assert.match(html, /<h2 id="home-goals-title" class="home-goals-title">Your goals<\/h2>/);
  assert.doesNotMatch(html, />Why</, "no Why (the user, 2026-12-04)");
  assert.equal(r.html(createElement(ProgressLinesView, { lines: [], today: "2026-12-15", showTargets: false, onOpenGoals: none })), "");
});

test("the counts in a progress line's tooltip: three for a dated goal, two for an undated one, with the target when targets are on", () => {
  assert.match(progress.countsOf(dated, "2026-12-15", false), /^For .*14.*: 18 ready, 42 need reviews before then, 142 not started$/);
  assert.match(progress.countsOf(dated, "2026-12-15", true), /18 already at 90%, 42 need reviews before then, 142 not started/);
  assert.equal(progress.countsOf(undated, "2026-12-15", false), "62 started, 140 not started");
});
