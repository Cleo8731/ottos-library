// Stage F2 of "Answers that fit the problem": a drawn answer typed in a standard notation, drawn by the app in the sealed drawing tools,
// and read by the judge as the text typed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { ANSWER_PICTURE_NAME, answerGiven, answerText, describeAnswer, drawingFrom, fitAnswer, shortRecord, typedDrawing, type AnswerRecord, type StructuredEditor } from "../src/shared/answer-record.ts";
import { fenProblems, notationProblems, readNetlist } from "../src/shared/notations.ts";
import { DockerCli } from "../src/core/containers/docker.ts";
import { NotationDrawer, NOTATION_FAILED_LINE, abcTune, fenFigure, programSaid } from "../src/core/notations/draw.ts";
import { checkItemOutput, type ItemCheckContext, type ItemOutput } from "../src/core/practice/item-writer.ts";
import { PageReads } from "../src/core/practice/shapes.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { resultView } from "../src/core/practice/item-screen.ts";
import { workAttachments } from "../src/core/practice/item-context.ts";
import { waitingItem } from "../src/core/practice/items.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { workOf } from "../src/core/practice/work.ts";
import { fakeCompiler, SVG } from "./helpers/figures-rig.ts";
import { FakeRunner, type RecordedCall } from "./helpers/fake-docker.ts";
import { goodItem, goodVerdict, writtenRig, type Answer } from "./helpers/practice-fixture.ts";

const FEN_BOX: StructuredEditor = { kind: "drawing", on: null, notation: "fen" };
const NET_BOX: StructuredEditor = { kind: "drawing", on: null, notation: "netlist" };
const PLAIN_BOX: StructuredEditor = { kind: "drawing", on: null };
const POSITION = "4k3/8/4K3/8/8/8/8/R7 w - - 0 1";
const typedAs = (text: string, used = true): AnswerRecord => ({ ...(drawingFrom([], null) as Extract<AnswerRecord, { kind: "drawing" }>), typed: { text, used } });
const png = (): Uint8Array => {
  const c = createCanvas(30, 20);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 30, 20);
  ctx.fillStyle = "black";
  ctx.fillRect(10, 5, 8, 8);
  return new Uint8Array(c.toBuffer("image/png"));
};

test("a netlist is read by SPICE's node counts, a FEN position's board is checked, and what is wrong is said in the learner's words", () => {
  const read = readNetlist("* a divider\nV1 1 0 9V\nR1 1 2 100\nR2 2 0 4.7k\nQ1 c b e\n");
  assert.ok(read.ok);
  assert.deepEqual(read.parts, [
    { name: "V1", nodes: ["1", "0"], value: "9V" },
    { name: "R1", nodes: ["1", "2"], value: "100" },
    { name: "R2", nodes: ["2", "0"], value: "4.7k" },
    { name: "Q1", nodes: ["c", "b", "e"], value: null },
  ]);
  assert.deepEqual(readNetlist("R1 1"), { ok: false, problem: 'Line 1: R1 joins 2 nodes ("R1 1 2").' });
  assert.deepEqual(readNetlist("R1 1 2\nr1 2 3"), { ok: false, problem: "Line 2: r1 is named twice." });
  assert.deepEqual(fenProblems(POSITION), []);
  assert.deepEqual(fenProblems("4k3/8/4K3/8/8/8/8"), ["A FEN position has eight ranks, parted by /."]);
  assert.deepEqual(fenProblems("4k4/8/4K3/8/8/8/8/R7 w"), ["Rank 8 has 9 squares, not 8."]);
  assert.deepEqual(fenProblems("4x3/8/4K3/8/8/8/8/R7 w"), ["Rank 8 holds a letter that is not a piece (p r n b q k, capitals for White) or a count of empty squares."]);
  assert.deepEqual(notationProblems("smiles", "CC O"), ["A SMILES string is one line of atoms, bonds, brackets and ring numbers, with no spaces."]);
  assert.deepEqual(notationProblems("dot", "  "), ["Type the drawing first."]);
});

test("a typed drawing is the answer only while it is used: given, shown, described exactly as typed, and kept only in a box with a notation", () => {
  const typed = typedAs(`  ${POSITION}\n`);
  assert.equal(answerGiven(typed, FEN_BOX), true);
  assert.equal(answerGiven(typedAs("  "), FEN_BOX), false, "an empty typed answer is no answer, even with a page drawn");
  assert.equal(answerText(typed, FEN_BOX), `Typed in FEN:\n${POSITION}`);
  assert.equal(shortRecord(typed, FEN_BOX), "FEN 4k3/8/4K3/8/8/8/8…");
  assert.deepEqual(typedDrawing(typed, FEN_BOX), { notation: "fen", text: `  ${POSITION}\n` });
  assert.equal(describeAnswer(typed, FEN_BOX), `[The learner's final answer is a chess position, typed in FEN instead of drawn. The app drew the text into the picture named "${ANSWER_PICTURE_NAME}" when it could; the text is the answer, and the picture only shows it. The text, exactly as typed:]\n${POSITION}`);
  // Kept while the learner draws instead: then the page is the answer.
  const drawing = typedAs(POSITION, false);
  assert.equal(typedDrawing(drawing, FEN_BOX), null);
  assert.equal(answerText(drawing, FEN_BOX), "");
  // A netlist has no picture: the judge gets what code read from it.
  assert.equal(describeAnswer(typedAs("V1 1 0 9V\nR1 1 0 100"), NET_BOX), "[The learner's final answer is a circuit, as its parts and the nodes each joins, typed in Netlist instead of drawn. The text, exactly as typed:]\nV1 1 0 9V\nR1 1 0 100\n[Read by the app's code: V1 (9V) joins nodes 1, 0; R1 (100) joins nodes 1, 0.]");
  // From the window: what was typed is kept only where the box has a notation, and no longer than a notation needs.
  assert.deepEqual(fitAnswer(typed, FEN_BOX), typed);
  assert.equal("typed" in (fitAnswer(typed, PLAIN_BOX) as object), false);
  assert.equal(fitAnswer(typedAs("x".repeat(4001)), FEN_BOX), null);
});

const ctx = (): ItemCheckContext => ({
  spec: { origin: "written", bank: null, name: null, url: null, like: "A problem about the idea.", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "paper", checks: ["answer_key"] },
  readFrom: null,
  hasSourceSolution: false,
  codeLanguage: null,
  reads: new PageReads(),
  runs: undefined,
  figures: { canDraw: true, offers: [] },
});
const position = (over: Answer = {}): Answer => ({
  basis: "writer_answer",
  statement: "White to move mates in one. Draw the position after White's move.\n\n![the position](figure:f1)",
  figures: [{ id: "f1", notice: "The kings face each other.", details: "White: Ke6, Ra1. Black: Ke8.", hidden: "", sameAs: null }],
  answerKey: ["the white rook on a8", "the kings on e6 and e8"],
  answerKind: { kind: "drawing", several: false, form: null },
  answerEditor: { kind: "drawing", on: null, notation: "fen" },
  handIn: null,
  ...over,
});
const problemsOf = (o: Answer): string => checkItemOutput(goodItem(o) as unknown as ItemOutput, ctx()).join(" | ");

test("the problem writer may give the drawing box a notation, on a blank page or over a ground the problem gives", () => {
  assert.equal(problemsOf(position()), "");
  // An empty board or staff the page opens on is a ground: what is typed is the whole drawing, so the notation stays.
  assert.equal(problemsOf(position({ answerEditor: { kind: "drawing", on: "f1", notation: "fen" } })), "");
});

/** A Docker that answers each sealed run as the notation's program would; `missing` lists the programs not there yet. */
function fakeTools(missing: Set<string>, out: (steps: string) => { stdout?: string; stderr?: string; exitCode?: number }) {
  const runs: RecordedCall[] = [];
  const runner = new FakeRunner((call) => {
    if (call.args[0] !== "run") return undefined;
    runs.push(call);
    const steps = call.args.at(-1) ?? "";
    const program = ["dot", "abcm2ps", "obabel"].find((p) => steps.includes(`command -v ${p}`));
    if (program !== undefined && missing.has(program)) return { exitCode: 127 };
    return { exitCode: 0, ...out(steps) };
  });
  return { docker: () => Promise.resolve(new DockerCli(runner, "docker")), runs };
}

test("the drawer draws each notation in the sealed tools, brings a missing program once, keeps what it drew, and says what was wrong", async () => {
  const brought: string[] = [];
  const missing = new Set(["dot"]);
  const tools = fakeTools(missing, (steps) => (steps.includes("obabel") ? { stdout: Buffer.from(png()).toString("base64") } : steps.includes("dot -Teps") ? { stdout: SVG } : { stdout: `${NOTATION_FAILED_LINE}\nerror: tune.abc: no tune here` }));
  const compiler = fakeCompiler();
  const drawer = new NotationDrawer({
    docker: tools.docker,
    compiler,
    bring: (name) => {
      brought.push(name);
      missing.delete("dot");
      return Promise.resolve({ ok: true });
    },
  });
  // FEN goes through the figure compiler, as a board of the chessboard package.
  const fen = await drawer.draw("fen", POSITION);
  assert.ok(fen.ok && fen.picture.mediaType === "image/png");
  assert.equal(compiler.seen[0], fenFigure(POSITION));
  assert.match(fenFigure(POSITION), /\\chessboard\[setfen=\{4k3\/8\/4K3\/8\/8\/8\/8\/R7 w\},showmover=false\]/);
  // DOT: the program is brought, then the text is drawn; the text goes in on standard input, never into the steps.
  const graph = await drawer.draw("dot", "digraph { a -> b }");
  assert.ok(graph.ok);
  assert.deepEqual(brought, ["graphviz"]);
  assert.ok(tools.runs.every((r) => !(r.args.at(-1) ?? "").includes("a -> b")) && tools.runs.some((r) => r.options.input === "digraph { a -> b }\n"));
  const runsBefore = tools.runs.length;
  assert.ok((await drawer.draw("dot", " digraph { a -> b } ")).ok);
  assert.equal(tools.runs.length, runsBefore, "the same text is not drawn twice");
  // SMILES comes back as a PNG, drawn again before it is kept.
  assert.ok((await drawer.draw("smiles", "CCO")).ok);
  // What the program said is passed on, without its file names and banners.
  assert.deepEqual(await drawer.draw("abc", "GABc"), { ok: false, problems: ["The app could not draw that: no tune here"] });
  assert.deepEqual(await drawer.draw("netlist", "R1 1 2"), { ok: false, problems: ["A netlist is read, not drawn."] });
  assert.deepEqual(await drawer.draw("fen", "8/8"), { ok: false, problems: ["A FEN position has eight ranks, parted by /."] });
  assert.equal(programSaid("==============================\n*** Open Babel Warning  in ParseSmiles\n  Invalid SMILES string: 1 unmatched ring bonds.\n0 molecules converted"), "Invalid SMILES string: 1 unmatched ring bonds.");
  assert.equal(programSaid("Error: graph.dot: syntax error in line 1 near '}'"), "syntax error in line 1 near '}'");
  // A tune's number and key lines are added only when missing; its notes are never touched.
  assert.equal(abcTune("M:4/4\nGABc|"), "X:1\nM:4/4\nK:C\nGABc|\n");
  assert.equal(abcTune("X:3\nK:G\nGABc|"), "X:3\nK:G\nGABc|\n");
});

test("a typed answer is drawn for the page, its picture is the final answer's at hand-in, and the judge reads the text and not the pad", async () => {
  const judged: string[] = [];
  const r = await writtenRig({
    judge: (_n, prompt) => {
      judged.push(prompt);
      return goodVerdict({ verdicts: [], reasons: "", read: "", finalAnswer: { verdict: "right", why: "The rook mates.", readAs: "Ra8" } });
    },
  });
  const db = r.f.study.db;
  try {
    const entry = entryByKey(db, "cd", "two-pointers")!;
    const item = waitingItem(db, entry.id)!;
    const content = { ...item.content, workspace: "paper", checks: ["answer_key"], statement: "White to move mates in one. Draw the position after White's move.", answerKey: ["the white rook on a8"], answerKind: { kind: "drawing", several: false, form: null }, answerEditor: FEN_BOX, handIn: null };
    db.prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify(content), item.id);
    const asked: string[] = [];
    // A method that reads its own object, as the figures service's does, so a call that loses the object fails here.
    const notations = {
      asked,
      drawNotation(kind: string, text: string) {
        this.asked.push(`${kind}: ${text}`);
        return Promise.resolve({ ok: true as const, picture: { data: png(), mediaType: "image/png" as const } });
      },
    };
    const d = new PracticeDoing({ db, studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer, notations });
    // The pad holds a stroke the learner left there before typing; the typed position is the answer.
    const record = { ...drawingFrom([{ points: [10, 20, 0.5, 30, 40, 0.7] }], null), typed: { text: POSITION, used: true } } as AnswerRecord;
    assert.deepEqual(d.saveWork(item.id, { finalRecord: record }), { ok: true });
    const shown = await d.drawNotation(item.id, POSITION);
    assert.ok(shown.ok && shown.picture.startsWith("data:image/png;base64,"));
    const saved = await d.saveTypedPicture(item.id);
    assert.ok(saved.ok && saved.images.some((i) => i.answer === true && i.name === "Final answer, typed in FEN"));
    assert.deepEqual(asked, [`fen: ${POSITION}`, `fen: ${POSITION}`]);
    const attached = await workAttachments(r.f.study.dir, workOf(db, item.id)!);
    assert.deepEqual(attached.map((a) => a.label), [ANSWER_PICTURE_NAME], "the pad's leftover stroke is not described as the answer");

    const result = await d.submit(item.id);
    assert.ok(result.ok, JSON.stringify(result));
    assert.match(judged.at(-1) ?? "", new RegExp(`typed in FEN instead of drawn\\. .*The text, exactly as typed:\\]\\n${POSITION.replace(/[/]/g, "\\/")}`));
    const attempt = db.prepare("SELECT id FROM practice_attempts WHERE item_id = ? ORDER BY id DESC").get(item.id) as { id: number };
    const view = resultView(db, attempt.id)!;
    assert.deepEqual(view.typedDrawing, { label: "FEN", text: POSITION });
    assert.equal(view.answerPicture?.answer, true);
  } finally {
    r.dispose();
  }
});
