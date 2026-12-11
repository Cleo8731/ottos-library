// What the user sees in the probing conversation, the re-teach, the end card after it and Home's notice for a saved
// conversation (milestone 2a, step 5), rendered from made-up data with no model: the Teacher's turns with their pop-up
// marks, the choice and written forms with "I don't know", the thinking box and "Teach me now", the turn being written,
// the stop notice, the saved conversation, "Writing your re-teach", "Write my re-teach", and a re-teach's units.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import type { Answers, Lesson } from "../src/shared/lesson.ts";
import type { ConversationView, ProbeTurnView, ReteachView } from "../src/shared/probe.ts";
import type { EndSummary, HomeReview } from "../src/shared/review-session.ts";
import { choiceReply, emptyDraft, pickOption, selectOther, typeOther } from "../src/renderer/review/answer-draft.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
type Component = ComponentType<Record<string, unknown>>;
let ConversationScreen: Component;
let ReteachScreen: Component;
let EndCard: Component;
let ReviewCardView: Component;
let probeText: { linkMarks: (text: string, known: ReadonlySet<number>) => string; namesInShort: (names: readonly string[]) => string };
// Loaded through the same Vite server as the screens, so the byline choice a test sets is the one they read.
let readingStore: { saveShowByline: (shown: boolean) => void };

before(async () => {
  r = await startRenderer();
  ConversationScreen = (await r.load<{ ConversationScreen: Component }>("src/renderer/review/Conversation.tsx")).ConversationScreen;
  ReteachScreen = (await r.load<{ ReteachScreen: Component }>("src/renderer/review/Reteach.tsx")).ReteachScreen;
  EndCard = (await r.load<{ EndCard: Component }>("src/renderer/review/EndCard.tsx")).EndCard;
  ReviewCardView = (await r.load<{ ReviewCardView: Component }>("src/renderer/home/ReviewCard.tsx")).ReviewCardView;
  probeText = await r.load<typeof probeText>("src/renderer/review/probe-text.ts");
  readingStore = await r.load<typeof readingStore>("src/renderer/reading-store.ts");
});
after(async () => {
  await r.close();
});

const none = (): void => undefined;

// ---- The marks ---------------------------------------------------------------------------------

test("a citation mark the Teacher listed becomes a link to its pop-up; marks in code, and ones it did not list, are left alone", () => {
  const text = "Binary search needs a sorted array [1]. See `items[2]` and `[1]`, and ```\nx = [1]\n``` and a note [3].";
  assert.equal(
    probeText.linkMarks(text, new Set([1])),
    "Binary search needs a sorted array [1](#cite-1). See `items[2]` and `[1]`, and ```\nx = [1]\n``` and a note [3].",
  );
  assert.equal(probeText.linkMarks("a[1] and b [2](link)", new Set([1, 2])), "a[1] and b [2](link)", "an index is not a mark, and a link's text is not either");
});

// ---- The conversation ------------------------------------------------------------------------------

const turn = (over: Partial<ProbeTurnView> = {}): ProbeTurnView => ({
  number: 1,
  explanation: "Binary search needs a sorted array [1]. Each step throws half away.",
  marks: [{ n: 1, ref: { note: "cd-05", claim: "c1" } }],
  citations: {
    "cd-05#c1": {
      ref: { note: "cd-05", claim: "c1" },
      noteTitle: "Binary search",
      mark: "(web: Arrays and searching)",
      basis: "quote",
      claimText: "Binary search finds a value in a sorted array.",
      quote: { sourceId: "web-01", sourceTitle: "Arrays and searching", text: "Binary search finds a value in a sorted array.", before: "", after: "" },
    },
  },
  noteTitles: { "cd-05": "Binary search" },
  question: {
    type: "choice",
    question: "Why must the array be sorted?",
    options: [
      { id: "o1", text: "So that the first item is the smallest" },
      { id: "o2", text: "The middle item tells you which half to keep" },
      { id: "o3", text: "So that there are no repeated items" },
    ],
  },
  reply: null,
  thinking: "",
  ...over,
});

const conversation = (over: Partial<ConversationView> = {}): ConversationView => ({
  ticked: [
    { noteId: "cd-05", title: "Binary search", note: "I do not get halving" },
    { noteId: "cd-09", title: "Halving", note: "" },
  ],
  turns: [turn()],
  now: { state: "reply" },
  ...over,
});

const screen = (c: ConversationView, busy = false, place: Record<string, unknown> = {}): string =>
  r.html(createElement(ConversationScreen, { name: "review/1", mode: "review", activity: "Talking it through", ...place, conversation: c, busy, onReply: none, onContinue: none, onTeachMeNow: none, onLeave: none }));

test("every conversation page has one head: where the user is, one title that names what it is about, and one opening sentence", () => {
  const review = screen(conversation());
  assert.equal((review.match(/<h1/g) ?? []).length, 1, "one title");
  assert.match(review, /<p class="task-where">.*<span class="task-activity">Talking it through<\/span><\/p>/, "the line says what the user is doing");
  assert.match(review, /<h1 class="task-title">Binary search and Halving<\/h1>/, "Review's title names what was marked unclear");
  assert.match(review, /<p class="task-lead">You marked these as unclear: /);
  assert.doesNotMatch(review, /class="back/, "the way back is the title strip's Back button");
  assert.ok(review.indexOf("task-head") < review.indexOf('class="turns"'), "the head comes before the turns");

  const practice = screen(conversation({ intro: "You asked what went wrong on a problem about Sliding window." }), false, {
    mode: "practice",
    activity: "Find what went wrong",
    title: "Sliding window",
    footer: createElement("p", { className: "way-out" }, "Leave it for now"),
  });
  assert.doesNotMatch(practice, /class="back|Back to the lists/, "Practice's conversation has no way back of its own either");
  assert.match(practice, /<span class="task-activity">Find what went wrong<\/span>/);
  assert.match(practice, /<h1 class="task-title">Sliding window<\/h1>/);
  assert.match(practice, /<p class="task-lead">You asked what went wrong on a problem about Sliding window\.<\/p>/);
  assert.equal((practice.match(/<h1/g) ?? []).length, 1);
  assert.ok(practice.indexOf('class="way-out"') > practice.indexOf('class="turns"'), "the mode's way out follows the turns");
});

test("a title made of names: one as it is, two joined, and from three on the first and how many more", () => {
  assert.equal(probeText.namesInShort(["Binary search"]), "Binary search");
  assert.equal(probeText.namesInShort(["Binary search", "Halving"]), "Binary search and Halving");
  assert.equal(probeText.namesInShort(["Binary search", "Halving", "Big O"]), "Binary search and 2 more");
  assert.equal(probeText.namesInShort([]), "");
});

test("the open turn shows the explanation with its pop-up mark, the choices, Send, I don't know, a thinking box and Teach me now, and never the key", () => {
  const html = screen(conversation());
  assert.match(html, /Talking it through/);
  assert.match(html, /<strong>Binary search<\/strong>[^<]*<span> \(I do not get halving\)<\/span>/);
  assert.match(html, /needs a sorted array/);
  assert.match(html, /class="cite-button"[^>]*>\[1\]<\/button>/, "the mark is a pop-up number");
  assert.match(html, /Why must the array be sorted\?/);
  assert.equal((html.match(/type="radio"/g) ?? []).length, 4, "the three options and the Other row");
  assert.match(html, />Send(<kbd[^>]*>[^<]*<\/kbd>)?(<\/span>)?<\/button>/);
  assert.match(html, />I don&#x27;t know(<kbd[^>]*>[^<]*<\/kbd>)?(<\/span>)?<\/button>/);
  assert.match(html, />Teach me now(<\/span>)?<\/button>/);
  // One row: the step-aside buttons at the left, then Send as the last, forward button (M1).
  assert.doesNotMatch(html, /key-hint/, "the chips already name the keys");
  assert.match(html, /aria-keyshortcuts="Enter"[^>]*>(<span class="work-face">)?Send<kbd class="key-chip" aria-hidden="true">Enter<\/kbd>/, "Enter sends a chosen answer");
  assert.equal((html.match(/<kbd class="key-chip" aria-hidden="true">\d<\/kbd><\/label>/g) ?? []).length, 4, "the three options and the Other row are numbered");
  assert.ok(html.indexOf(">Teach me now<") < html.indexOf("I don&#x27;t know<kbd") && html.indexOf("I don&#x27;t know<kbd") < html.indexOf(">Send<kbd"), "Teach me now, I don't know, then Send");
  assert.match(html, /Your thinking \(optional\)/);
  assert.doesNotMatch(html, /\bidea\b|"right"|The answer|Right\.|Not quite/, "an answer here is evidence, not a grade");
  assert.match(html, /<button type="button"[^>]*class="work-button lesson-button primary"[^>]*disabled=""[^>]*>(<span class="work-face">)?Send/, "Send waits for a choice");
});

test("a choice ends with an Other row: a radio row like the options, with a text box inline, before I don't know; a written question has none", () => {
  const html = screen(conversation());
  const row = html.slice(html.indexOf('class="choice choice-other-row'));
  assert.match(row, /^class="choice choice-other-row ">\s*<input type="radio"[^>]*aria-label="Other: your own answer"/, "a radio in the same group, styled as a sibling");
  assert.match(row, /<input[^>]*type="text"[^>]*class="choice-other"[^>]*aria-label="Your own answer"[^>]*placeholder="Other…"/);
  assert.ok(html.indexOf("choice-other-row") > html.indexOf("The middle item tells you which half to keep"), "it comes after the options");
  assert.ok(html.indexOf("choice-other-row") < html.indexOf("I don&#x27;t know<kbd"), "and before the buttons");
  assert.match(html, /Your thinking \(optional\)/, "the thinking box stays, apart from Other");
  const written = screen(conversation({ turns: [turn({ question: { type: "written", question: "Why?" } })] }));
  assert.doesNotMatch(written, /choice-other/);
});

test("the choice form: picking an option keeps what was typed in Other, typing in Other selects its row, and an empty Other is not ready to send", () => {
  let d = typeOther("Because the halves must be in order");
  assert.equal(d.selected, "other", "typing selects the Other row");
  assert.deepEqual(choiceReply(d), { kind: "other", text: "Because the halves must be in order" });
  d = pickOption(d, "o2");
  assert.equal(d.other, "Because the halves must be in order", "picking an option never clears the typed words");
  assert.deepEqual(choiceReply(d), { kind: "choice", optionId: "o2" }, "and the option is what is sent");
  d = selectOther(d);
  assert.deepEqual(choiceReply(d), { kind: "other", text: "Because the halves must be in order" }, "the words come back when Other is selected again");
  d = typeOther("  ");
  assert.equal(choiceReply(d), null, "Other with no words waits");
  assert.equal(choiceReply(emptyDraft), null, "nothing chosen waits");
  assert.deepEqual(choiceReply(typeOther("  trimmed  ")), { kind: "other", text: "trimmed" });
});

test("a turn answered in the user's own words shows them as typed, with the question's options none picked; an older choice and written reply still show", () => {
  const other = turn({ reply: { kind: "other", text: "Because *the* halves $x" }, thinking: "not sure" });
  const html = screen(conversation({ turns: [other, turn({ number: 2 })] }));
  assert.match(html, /<p class="turn-said">Because \*the\* halves \$x<\/p>/, "typed words are not read as Markdown");
  assert.doesNotMatch(html.slice(0, html.indexOf("turn open")), /class="picked"/, "no option was picked");
  assert.match(html, /Your thinking: not sure/);
  const old = screen(conversation({ turns: [turn({ reply: { kind: "choice", optionId: "o2" } }), turn({ number: 2, question: { type: "written", question: "Why?" }, reply: { kind: "written", text: "Because" } }), turn({ number: 3 })] }));
  assert.match(old, /<li class="picked">/);
  assert.match(old, /<p class="turn-said">Because<\/p>/);
});

test("a written question has a box for the answer; a turn with no question ends with Go on", () => {
  const written = screen(conversation({ turns: [turn({ explanation: "", marks: [], question: { type: "written", question: "In your own words, what does one step do?" } })] }));
  assert.match(written, /<textarea[^>]*aria-label="Your answer"/);
  assert.match(written, />I don&#x27;t know(<kbd[^>]*>[^<]*<\/kbd>)?(<\/span>)?<\/button>/);
  assert.doesNotMatch(written, /key-hint/);
  assert.match(written, /aria-keyshortcuts="Control\+Enter"[^>]*>(<span class="work-face">)?Send<kbd class="key-chip" aria-hidden="true">Ctrl\+Enter<\/kbd>/, "Enter types a line in a written answer, so the Send chip reads Ctrl+Enter");
  const goOn = screen(conversation({ turns: [turn({ question: null })] }));
  assert.match(goOn, />Go on(<kbd[^>]*>[^<]*<\/kbd>)?(<\/span>)?<\/button>/);
  assert.doesNotMatch(goOn, /I don&#x27;t know/);
  assert.match(goOn, />Teach me now(<\/span>)?<\/button>/);
});

test("earlier turns stay above as a transcript with what the user answered and thought", () => {
  const html = screen(
    conversation({
      turns: [
        turn({ reply: { kind: "choice", optionId: "o1" }, thinking: "It was about the first item" }),
        turn({ number: 2, explanation: "Let us try it another way.", marks: [], question: { type: "written", question: "What happens at each step?" } }),
      ],
    }),
  );
  assert.match(html, /<li class="picked"><div class="lesson-prose inline"><p>So that the first item is the smallest/);
  assert.match(html, /<div class="turn-said"><div class="lesson-prose"><p>So that the first item is the smallest<\/p>/, "a picked option is drawn as Markdown");
  assert.match(html, /Your thinking: It was about the first item/);
  assert.match(html, /Let us try it another way\./);
  assert.equal((html.match(/class="turn open"/g) ?? []).length, 1, "only the last turn takes an answer");
});

test("a picked option with maths shows the maths drawn, not its dollar signs; a typed answer stays as typed", () => {
  const maths = turn({
    question: { type: "choice", question: "Which cost?", options: [{ id: "o1", text: "$O(n \log n)$, because it sorts" }] },
    reply: { kind: "choice", optionId: "o1" },
  });
  const typed = turn({ number: 2, question: { type: "written", question: "Why?" }, reply: { kind: "written", text: "Because *it* sorts $x" } });
  const html = screen(conversation({ turns: [maths, typed, turn({ number: 3 })] }));
  const said = html.slice(html.indexOf('class="turn-said"'));
  assert.match(said.slice(0, 400), /class="katex"/, "the picked option's maths is drawn");
  assert.ok(!said.slice(0, 400).includes("$O("), "no dollar signs show");
  assert.match(html, /<p class="turn-said">Because \*it\* sorts \$x<\/p>/, "typed words are not read as Markdown");
});

test("the turn being written shows its words so far, and Teach me now is on the wait", () => {
  const html = screen(conversation({ turns: [], now: { state: "writing", text: "Binary search needs a so" } }));
  assert.match(html, /Binary search needs a so/);
  assert.match(html, /Still writing/);
  assert.match(html, />Teach me now(<\/span>)?<\/button>/);
  const first = screen(conversation({ turns: [], now: { state: "writing", text: "" } }));
  assert.match(first, /Thinking about what to say next/);
});

test("a stopped call tells why and that the conversation is saved, with Try again; a saved conversation offers Continue", () => {
  const stopped = screen(conversation({ turns: [turn({ reply: { kind: "idk" } })], now: { state: "stopped", notice: "Claude is signed out. Open a terminal, run `claude auth login`, then try again. Your conversation is saved." } }));
  assert.match(stopped, /role="alert"/);
  assert.match(stopped, /Claude is signed out\./);
  assert.match(stopped, /Your conversation is saved\./);
  assert.match(stopped, />Try again<\/button>/);
  assert.match(stopped, />Leave it for now<\/button>/);
  assert.match(stopped, /come back on your next review screen/);
  assert.match(stopped, /<p class="turn-said">I don&#x27;t know<\/p>/);
  const paused = screen(conversation({ now: { state: "paused" }, turns: [turn({ reply: { kind: "choice", optionId: "o2" } })] }));
  assert.match(paused, /Your conversation is saved/);
  assert.match(paused, />Continue the conversation<\/button>/);
  assert.match(paused, />Teach me now(<\/span>)?<\/button>/);
});

// ---- The re-teach ------------------------------------------------------------------------------------

const lesson = (title: string): Lesson => ({
  conceptId: "cd-05",
  conceptTitle: title,
  subject: "Coding",
  win: `You will be able to explain ${title}.`,
  goalLine: null,
  taught: "Told as a guessing game.",
  citations: {},
  blocks: [
    { kind: "heading", text: "Why the order matters" },
    { kind: "text", text: "The middle item tells you which half to keep.", source: { type: "beyond" } },
    {
      kind: "question",
      question: {
        id: "q1",
        stem: "What does the middle item tell you?",
        source: { type: "computed", how: "x" },
        explanation: "Which half to keep.",
        body: {
          format: "pick",
          options: [
            { id: "o1", text: "Which half to keep", right: true, feedback: "Yes." },
            { id: "o2", text: "Where the value is", right: false, feedback: "No." },
          ],
        },
      },
    },
  ],
});

const byline = { by: "model" as const, model: "claude-opus-5-5", at: "2026-12-02T09:00:00.000Z" };
const units = [
  { noteId: "cd-05", title: "Binary search", covers: [{ noteId: "cd-05", title: "Binary search", note: "" }], lesson: lesson("Binary search"), byline },
  { noteId: "cd-09", title: "Halving", covers: [{ noteId: "cd-09", title: "Halving", note: "" }], lesson: lesson("Halving"), byline },
];

const reteach = (v: ReteachView, place: Record<string, unknown> = {}): string =>
  r.html(createElement(ReteachScreen, { name: "review/1", mode: "review", ...place, reteach: v, busy: false, onWrite: none, onFinish: none, onLeave: none }));

test("Writing your re-teach, and Write my re-teach with the reason it stopped", () => {
  const writing = reteach({ state: "writing" });
  assert.match(writing, /Writing your re-teach/);
  assert.doesNotMatch(writing, /minute/i, "no re-teach time is shown (Neon decisions row 6)");
  const write = reteach({ state: "write", notice: "Claude could not be reached. Check your internet connection, then try again. Your conversation is saved." });
  assert.match(write, /Your conversation is finished/);
  assert.match(write, /Claude could not be reached\./);
  assert.match(write, />Write my re-teach<\/button>/);
  assert.match(write, />Leave it for now<\/button>/);
  assert.match(reteach({ state: "write", notice: null }), />Write my re-teach<\/button>/);
  assert.doesNotMatch(reteach({ state: "write", notice: null }), /Leave it for now/, "nothing has stopped, so there is nothing to leave");
});

test("a re-teach opens at the unit the user stopped on, drawn as a lesson, and stops at its practice question until it is answered", () => {
  const html = reteach({ state: "reading", reteachId: 1, units, unitAt: 1, answers: {} });
  assert.match(html, /<span class="task-activity">Your re-teach<\/span><span class="task-detail">Lesson 2 of 2 · for Halving<\/span>/, "the head's line says which lesson this is and what it is for");
  assert.match(html, /<h1>Halving<\/h1>/, "the lesson's title is the page's one title");
  assert.equal((html.match(/<h1/g) ?? []).length, 1);
  const inPractice = reteach({ state: "reading", reteachId: 1, units, unitAt: 1, answers: {} }, { mode: "practice" });
  assert.match(html, /^<div class="panel glass lesson-page" data-design-rules="[^"]*">/, "a unit is drawn on the lesson's own page, which follows the design rules");
  assert.match(html, /<h2 class="label label-block">Outline<\/h2>/, "with the lesson page's outline");
  assert.match(html, /<h2 class="label label-block">Progress<\/h2>/, "and its progress");
  assert.doesNotMatch(html, /lesson-back/, "the way back is the title strip's Back button");
  assert.doesNotMatch(inPractice, /lesson-back|Back to the lists/, "in Practice too");
  assert.doesNotMatch(html, /Written by/, "the byline is off until the user turns it on in Settings");
  readingStore.saveShowByline(true);
  try {
    assert.match(reteach({ state: "reading", reteachId: 1, units, unitAt: 1, answers: {} }), /Written by Opus 5\.5 · /, "with the byline on, the unit names the model that wrote the re-teach");
  } finally {
    readingStore.saveShowByline(false);
  }
  assert.match(html, /You will be able to explain Halving\./);
  assert.match(html, /Why the order matters/);
  assert.match(html, /What does the middle item tell you\?/);
  assert.match(html, /Answer the question above to go on\./);
  assert.doesNotMatch(html, />Finish<\/button>/, "Finish waits for the end of the last unit");
});

test("with the practice question answered, a unit offers Previous and Next, and the last unit ends with Finish", () => {
  const answered: Record<number, Answers> = { 0: { q1: { kind: "pick", choice: "o1" } }, 1: { q1: { kind: "pick", choice: "o2" } } };
  const first = reteach({ state: "reading", reteachId: 1, units, unitAt: 0, answers: answered });
  assert.match(first, /Lesson 1 of 2/);
  assert.match(first, />Next: Halving<\/button>/);
  assert.doesNotMatch(first, /Previous:/);
  assert.match(first, /Yes\./, "the feedback shows at once");
  const last = reteach({ state: "reading", reteachId: 1, units, unitAt: 1, answers: answered });
  assert.match(last, />Previous: Binary search<\/button>/);
  assert.match(last, />Finish<\/button>/);
  assert.match(last, /tomorrow&#x27;s review is the real test/);
  const alone = reteach({ state: "reading", reteachId: 1, units: units.slice(0, 1), unitAt: 0, answers: { 0: { q1: { kind: "idk" } } } });
  assert.match(alone, /One short lesson/);
  assert.match(alone, />Finish<\/button>/);
});

// ---- The end card and Home -----------------------------------------------------------------------------

const end = (over: Partial<EndSummary> = {}): EndSummary => ({ how: "finished", answered: 5, left: { questions: 0, minutes: 0 }, keepGoing: null, couldNotWrite: 0, held: null, reteach: null, ...over });
const endHtml = (e: EndSummary): string => r.html(createElement(EndCard, { end: e, busy: false, onHome: none, onContinueQuiz: none, onKeepGoing: none, onTryAgain: none, onOpenGoals: none }));

test("after a finished re-teach the end card says so, then what is left today", () => {
  const html = endHtml(end({ reteach: { units: 2 }, left: { questions: 10, minutes: 4.2 } }));
  assert.match(html, /You finished your re-teach \(2 short lessons\)\./);
  assert.match(html, /10 questions left today, about 4 minutes\./);
  assert.match(html, />Continue quiz<\/button>/);
  assert.match(html, />Done<\/button>/);
  assert.match(endHtml(end({ reteach: { units: 1 } })), /one short lesson/);
  assert.doesNotMatch(endHtml(end()), /re-teach/, "no line when there was no re-teach");
  const keep = endHtml(end({ reteach: { units: 1 }, keepGoing: { available: 24 } }));
  assert.match(keep, /Keep going: 10 more<\/button>/);
});

const home = (over: Partial<HomeReview> = {}): HomeReview => ({ minutesSet: true, state: "continue", left: { questions: 3, minutes: 2 }, keepGoing: null, saved: null, writing: 0, couldNotWrite: 0, held: null, ...over });
const card = (h: HomeReview): string => r.html(createElement(ReviewCardView, { review: h, onOpenReview: none, onKeepGoing: none, onOpenGoals: none, onTryAgain: none, whyButton: null }));

test("Home says a conversation or a re-teach is waiting, with Continue", () => {
  assert.doesNotMatch(card(home()), /home-notice waiting/);
  const talking = card(home({ saved: { step: "conversation", concepts: 2 } }));
  assert.match(talking, /Your conversation about 2 concepts is saved\./);
  assert.match(talking, /home-notice waiting/);
  assert.match(talking, />Continue<\/button>/);
  assert.match(card(home({ saved: { step: "conversation", concepts: 1 } })), /about one concept is saved/);
  assert.match(card(home({ saved: { step: "write_reteach", concepts: 2 } })), /Your conversation is finished, and your re-teach is waiting to be written\./);
  assert.match(card(home({ saved: { step: "reteach", concepts: 2 } })), /Your re-teach is written and waiting for you to read it\./);
});
