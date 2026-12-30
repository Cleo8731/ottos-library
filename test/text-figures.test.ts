// Figures of lessons, Review questions and Practice problems (src/core/figures/asks.ts, kept.ts, figures.ts): what a writer
// may ask for and the checks on it, and the service that keeps such a text's figures and draws them. The model, the compiler
// and Docker are faked (helpers/figures-rig.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_FIGURES, askProblems, figuresSection, marksIn, type FigureChoices } from "../src/core/figures/asks.ts";
import type { KeptText } from "../src/core/figures/kept.ts";
import { NoteStore, modelWriter } from "../src/core/notes/store.ts";
import { figureLine, itemFigures, lessonFigures, questionFigures, type FigureAsk, type FiguresFile } from "../src/shared/figures.ts";
import type { NoteDraft } from "../src/shared/notes.ts";
import { citeSlot } from "../src/renderer/learn/lesson-markdown-plugins.ts";
import { SVG, TIKZ, model, picture, rig } from "./helpers/figures-rig.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const MARK1 = "![The sorted list with its middle item marked](figure:f1)";
const MARK2 = "![The list after the first halving](figure:f2)";
const TEXT = `Look at the sorted list.\n\n${MARK1}\n\nThe middle item is compared first.`;
const SOLUTION = `The left half is kept.\n\n${MARK2}\n\nThree more halvings finish it.`;

const ask = (id: string, over: Partial<FigureAsk> = {}): FigureAsk => ({ id, notice: "The kept half is half of the range before.", details: "", hidden: "", ...over });
const CAN: FigureChoices = { canDraw: true, offers: [] };

// ---- What a writer may ask for

test("a writer's figure is a line of its own with one request, in a place where a figure may stand", () => {
  assert.deepEqual(askProblems([ask("f1")], [TEXT], [], CAN), []);
  assert.deepEqual(askProblems(undefined, ["Words only."], [], NO_FIGURES), [], "a text with no figure passes anywhere");
  assert.deepEqual(askProblems([ask("f1"), ask("f2")], [TEXT, SOLUTION], [], CAN), [], "a problem's figure and its solution's");

  const all = (...args: Parameters<typeof askProblems>): string => askProblems(...args).join("\n");
  assert.match(all(undefined, [TEXT], [], CAN), /line for the figure f1 but the figures list has no f1/);
  assert.match(all([ask("f1"), ask("f2")], [TEXT], [], CAN), /figures list has f2 but the text has no line/);
  assert.match(all([ask("f1")], [`See ${MARK1} here.`], [], CAN), /f1 is not on a line of its own/);
  assert.match(all([ask("f1")], ["Words only."], [{ where: "an option", text: MARK1 }], CAN), /A figure's line cannot stand in an option/);
  assert.match(all([ask("f1", { notice: "Look." })], [TEXT], [], CAN), /does not say what the learner should notice/);

  // Brackets in pairs pass for every writer, as for the note writer; a lone bracket is refused once, saying why.
  const array = "A step of the search.\n\n![The array [2, 3, 6] with its middle value marked](figure:f1)\n\nIt halves again.";
  assert.deepEqual(askProblems([ask("f1")], [array], [], CAN), []);
  const lone = askProblems([ask("f1")], [array.replace("[2, 3, 6]", "[2, 3, 6")], [], CAN);
  assert.equal(lone.length, 1, lone.join(" | "));
  assert.match(lone[0] as string, /would not be drawn: its words have a "\[" without its "\]"/);
  // Elsewhere, a figure's syntax shown as code is a code example; a figure's line, or a slip at one, is refused.
  assert.deepEqual(askProblems(undefined, ["Words only."], [{ where: "an option", text: "Write it as `![words](figure:f1)`." }], CAN), []);
  assert.match(all(undefined, ["Words only."], [{ where: "an option", text: "![The array [2, 3](figure:f1)" }], CAN), /cannot stand in an option/);
});

test("with no drawing tools a writer may ask for no new figure, and may still show a note's drawn figure unchanged", () => {
  const offers = [{ name: "cd-01.f2", shows: "The three halvings of eight items", notice: "Each row is half of the row above.", tikz: "\\node {8};" }];
  const same = TEXT.replace(MARK1, "![The three halvings of eight items](figure:cd-01.f2)");
  assert.match(askProblems([ask("f1")], [TEXT], [], NO_FIGURES).join("\n"), /No new figure can be drawn now.*Take the figure f1 out/);
  assert.deepEqual(askProblems(undefined, [same], [], { canDraw: false, offers }), [], "its line alone asks for it");
  assert.match(askProblems(undefined, [same.replace("f2", "f9")], [], { canDraw: true, offers }).join("\n"), /shows figure:cd-01\.f9, which is not in the request's list/);
  // A new figure of the text's own beside it is numbered f1 and can never be taken for the note's.
  assert.deepEqual(askProblems([ask("f1")], [`${same}\n\n${MARK1}`], [], { canDraw: true, offers }), []);

  assert.match(figuresSection(CAN, "lesson"), /^## Figures\nA new figure can be drawn for this lesson\.$/);
  assert.match(figuresSection(NO_FIGURES, "question", "FIGURES"), /^FIGURES\nNo figure can be drawn now\. Write this question without one\.$/);
  const offered = figuresSection({ canDraw: false, offers }, "item");
  assert.match(offered, /No new figure can be drawn now\. Ask for none; you may show a drawn figure from the list below unchanged\./);
  assert.ok(offered.includes("\n![The three halvings of eight items](figure:cd-01.f2)\nThe learner should notice: Each row is half of the row above.\nIt is drawn from this:\n```tikz\n\\node {8};\n```"), offered);
  assert.equal(figureLine("The array [2, 3] halved", "cd-01.f2"), "![The array [2, 3] halved](figure:cd-01.f2)");
  assert.equal(figureLine("The range [0, 3)", "cd-01.f2"), "![The range \\[0, 3)](figure:cd-01.f2)", "a lone bracket is written so that the page draws the line");
});

// ---- The service

const NOTE_FIGURES: FiguresFile = { figures: [{ id: "f1", shows: "The sorted list with its middle item marked", notice: "The kept half.", claims: [], details: "8 items" }] };
const draft = (id: string, body: string): NoteDraft => ({ id, title: "Binary search", subject: "Coding", terms: [`term ${id}`], prerequisites: [], followsFrom: [], kindOf: null, sources: [], body });

/** A study with one note that has no figure, so that only what a test keeps is drawn. */
async function study(): Promise<{ s: TempStudy; notes: NoteStore }> {
  const s = tempStudy();
  const notes = await NoteStore.open(s.dir, s.db);
  await notes.write({ draft: draft("cd-02", "Plain words only.⟦c1⟧"), by: modelWriter({ model: "test", effort: "none" }), what: "Add cd-02", why: "A test note." });
  return { s, notes };
}

const LESSON: KeptText = { subject: "cd", title: "Binary search", about: "This text is a lesson, shown piece by piece.", text: `${TEXT}\n\n${SOLUTION}` };
const drawPrompt = (m: ReturnType<typeof model>, figure: string, nth = 1): string => m.query.seen.filter((q) => q.prompt.includes(`(figure:${figure}) of the text`) && !q.prompt.startsWith("You drew"))[nth - 1]?.prompt ?? "";

test("a lesson's figures are kept under its key and drawn one after another, each with the earlier ones in view", async () => {
  const { s, notes } = await study();
  try {
    const m = model((figure) => picture(figure));
    const r = rig(s, notes, m);
    // Each compile stays open for a moment, so a second drawing started beside it would be counted.
    let open = 0;
    let most = 0;
    const compile = r.compiler.compile;
    r.compiler.compile = async (tikz) => {
      open++;
      most = Math.max(most, open);
      await new Promise((done) => setTimeout(done, 10));
      open--;
      return compile(tikz);
    };
    const asked = r.figures.resolve([ask("f1", { hidden: "Which half is kept." }), ask("f2", { details: "4 items" })], marksIn([LESSON.text]));
    assert.deepEqual(asked.map((f) => [f.figure.id, f.figure.shows, f.svg]), [["f1", "The sorted list with its middle item marked", undefined], ["f2", "The list after the first halving", undefined]]);
    r.figures.keep(lessonFigures(4), LESSON, asked);
    assert.deepEqual(r.figures.figuresOf("lesson:4").map((f) => f.state), ["waiting", "waiting"], "the lesson can be read while its figures are drawn");
    await r.figures.idle();

    const drawn = r.figures.figuresOf("lesson:4");
    assert.deepEqual(drawn.map((f) => [f.id, f.state]), [["f1", "drawn"], ["f2", "drawn"]]);
    assert.ok(drawn[1]?.svg?.startsWith("<svg "));
    assert.equal(most, 1, "one figure of a lesson at a time");
    assert.deepEqual(r.saved, [], "no note was saved");
    assert.deepEqual(r.figures.view(), { waiting: 0, need: null, getting: null, more: false, toolsProblem: null });

    // The figure writer reads the lesson, what it is, what to hide, and the figure drawn before.
    const first = drawPrompt(m, "f1");
    assert.ok(first.includes("This text is a lesson, shown piece by piece.") && first.includes("The middle item is compared first."));
    assert.match(first, /- What must stay hidden: Which half is kept\./);
    assert.ok(!first.includes("Figures of this text that are drawn already"));
    const second = drawPrompt(m, "f2");
    assert.match(second, /- What must stay hidden: Nothing\./);
    assert.match(second, /- To use exactly: 4 items/);
    assert.ok(second.includes(`Figures of this text that are drawn already:\n<figure shows="The sorted list with its middle item marked">\n${picture("f1")}\n</figure>`));

    // The learner has a lesson's figure drawn again with their words, as in a note.
    r.figures.redraw("lesson:4", "f1", "Make the labels larger.");
    assert.deepEqual(r.figures.figuresOf("lesson:4")[0]?.again, { state: "drawing" });
    await r.figures.idle();
    assert.equal(r.figures.figuresOf("lesson:4")[0]?.again, undefined);
    assert.ok(drawPrompt(m, "f1", 2).includes("Make the labels larger."));
    assert.ok(drawPrompt(m, "f1", 2).includes(picture("f2")), "the other figure of the lesson is in view");
  } finally {
    s.dispose();
  }
});

test("retrying the failed figures of a text draws them all without retrying another text", async () => {
  const { s, notes } = await study();
  try {
    let fail = true;
    const r = rig(s, notes, model((id) => picture(fail ? "BAD" : id)));
    for (const id of [4, 5]) r.figures.keep(lessonFigures(id), LESSON, r.figures.resolve([ask("f1"), ask("f2")], marksIn([LESSON.text])));
    await r.figures.idle();
    fail = false;
    r.figures.drawFailed(lessonFigures(4));
    await r.figures.idle();
    assert.deepEqual(r.figures.figuresOf(lessonFigures(4)).map((f) => f.state), ["drawn", "drawn"]);
    assert.deepEqual(r.figures.figuresOf(lessonFigures(5)).map((f) => f.state), ["failed", "failed"]);
  } finally {
    s.dispose();
  }
});

test("a figure of a lesson that cannot be drawn is kept as failed, and Draw again starts it over", async () => {
  const { s, notes } = await study();
  try {
    let bad = true;
    const m = model((figure) => picture(bad ? "BAD" : figure));
    const r = rig(s, notes, m);
    r.figures.keep(lessonFigures(4), LESSON, r.figures.resolve([ask("f1"), ask("f2")], marksIn([LESSON.text])));
    await r.figures.idle();
    const failed = r.figures.figuresOf("lesson:4");
    assert.deepEqual(failed.map((f) => f.state), ["failed", "failed"]);
    assert.match(failed[0]?.problem ?? "", /did not compile/);

    bad = false;
    r.figures.drawAgain("lesson:4", "f1");
    await r.figures.idle();
    assert.deepEqual(r.figures.figuresOf("lesson:4").map((f) => f.state), ["drawn", "failed"]);
  } finally {
    s.dispose();
  }
});

test("a note's drawn figure is shown unchanged with no drawing call", async () => {
  const s = tempStudy();
  try {
    const notes = await NoteStore.open(s.dir, s.db);
    await notes.write({ draft: draft("cd-01", `Binary search halves a sorted range.⟦c1⟧\n\n${MARK1}\n\nMore words.`), by: modelWriter({ model: "test", effort: "none" }), what: "Add cd-01", why: "A test note.", figures: NOTE_FIGURES });
    const m = model((figure) => picture(figure));
    const r = rig(s, notes, m);
    assert.deepEqual(r.figures.offers(["cd-01", "cd-02"]), [], "a figure that is not drawn yet is not offered");
    await notes.saveFigure("cd-01", "f1", { tikz: TIKZ, by: "claude-opus-5-5", effort: "high", at: "2026-12-13T10:00:00.000Z" }, SVG);
    assert.deepEqual(r.figures.offers(["cd-01", "cd-02"]), [{ name: "cd-01.f1", shows: "The sorted list with its middle item marked", notice: "The kept half.", tikz: TIKZ }]);

    const same = r.figures.resolve([], [{ id: "cd-01.f1", shows: "Other words" }]);
    assert.deepEqual(same, [{ figure: { id: "cd-01.f1", shows: "The sorted list with its middle item marked", notice: "The kept half.", claims: [], details: "8 items", drawn: { tikz: TIKZ, by: "claude-opus-5-5", effort: "high", at: "2026-12-13T10:00:00.000Z" } }, svg: SVG }]);
    const text: KeptText = { subject: "cd", title: "Binary search", about: "This text is a Review question.", text: "![The sorted list with its middle item marked](figure:cd-01.f1)\n\nWhich half is kept?" };
    assert.deepEqual(await r.figures.drawNow(text, same), same);
    r.figures.keep(questionFigures(9), text, same);
    await r.figures.idle();
    assert.deepEqual(r.figures.figuresOf("question:9").map((f) => [f.id, f.state, f.svg]), [["cd-01.f1", "drawn", SVG]]);
    assert.equal(m.query.seen.length, 0, "nothing was drawn");
  } finally {
    s.dispose();
  }
});

test("a problem's figures are drawn before it is kept, in order; when one cannot be drawn there is nothing to keep", async () => {
  const { s, notes } = await study();
  try {
    const text: KeptText = { subject: "cd", title: "Halving search", about: "This text is a Practice problem and its worked solution.", text: `${TEXT}\n\nShown after the learner hands in their work:\n\n${SOLUTION}` };
    const m = model((figure) => picture(figure));
    const r = rig(s, notes, m);
    assert.equal(await r.figures.ready(), true);
    const drawn = await r.figures.drawNow(text, r.figures.resolve([ask("f1"), ask("f2")], marksIn([TEXT, SOLUTION])));
    assert.deepEqual(drawn?.map((f) => [f.figure.id, f.figure.drawn?.tikz, f.svg?.startsWith("<svg ")]), [["f1", picture("f1"), true], ["f2", picture("f2"), true]]);
    assert.ok(drawPrompt(m, "f2").includes(picture("f1")), "the solution's figure is drawn with the problem's in view");
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM figure_texts").get()?.["n"], 0, "drawing keeps nothing by itself");

    r.figures.keep(itemFigures(12), text, drawn ?? []);
    await r.figures.idle();
    assert.deepEqual(r.figures.figuresOf("item:12").map((f) => f.state), ["drawn", "drawn"]);
    assert.equal(m.counts.get("f1"), 1, "a kept figure that has its drawing is not drawn again");

    // The second figure does not compile: nothing comes back.
    const failing = rig(s, notes, model((figure) => picture(figure === "f2" ? "BAD" : figure)));
    assert.equal(await failing.figures.drawNow(text, failing.figures.resolve([ask("f1"), ask("f2")], marksIn([TEXT, SOLUTION]))), null);
  } finally {
    s.dispose();
  }
});

test("no figure can be drawn now while the drawing tools are not in Docker, or Docker is not running", async () => {
  const { s, notes } = await study();
  try {
    const m = model((figure) => picture(figure));
    assert.equal(await rig(s, notes, m, { tools: false }).figures.ready(), false);
    assert.equal(await rig(s, notes, m, { state: "stopped" }).figures.ready(), false, "a stopped Docker is not started before the tools were seen in it");
    assert.equal(await rig(s, notes, m, { state: "missing" }).figures.ready(), false);
  } finally {
    s.dispose();
  }
});

// ---- The page

test("a lesson's citation number stands after the last words, before the figures that close the text", () => {
  type Node = { type: string; value?: string; url?: string; children?: Node[] };
  const words = (value: string): Node => ({ type: "paragraph", children: [{ type: "text", value }] });
  const figure = (id: string): Node => ({ type: "paragraph", children: [{ type: "image", url: `figure:${id}` }] });
  const slotIn = (tree: Node): number[] => (tree.children ?? []).flatMap((child, i) => (JSON.stringify(child).includes('"citeSlot"') ? [i] : []));
  const run = (children: Node[]): Node => {
    const tree: Node = { type: "root", children };
    citeSlot()(tree as never);
    return tree;
  };
  assert.deepEqual(slotIn(run([words("The middle item is compared first."), figure("f1")])), [0]);
  assert.deepEqual(slotIn(run([words("One."), words("Two."), figure("f1"), figure("f2")])), [1]);
  assert.deepEqual(slotIn(run([figure("f1"), words("The row is sorted.")])), [1], "a figure in the middle changes nothing");
  // A text that ends in code, a table or a formula: the number goes on the words before it, past any figure there.
  const code: Node = { type: "code", value: "x = 1" };
  const past = run([words("The loop runs once."), figure("f1"), code]);
  assert.deepEqual(slotIn(past), [0], "the figure stays a paragraph of its own, so it is still drawn");
  assert.equal((past.children?.[1]?.children ?? []).length, 1);
  assert.deepEqual(slotIn(run([figure("f1"), code])), [2], "with no words before, the number stands on its own");
  const only = run([figure("f1")]);
  assert.deepEqual([only.children?.length, slotIn(only)], [2, [1]], "a text that is one figure keeps the figure's line whole");
});
