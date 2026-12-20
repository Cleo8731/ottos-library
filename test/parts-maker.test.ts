// The parts maker (core/parts/make.ts) and how a set of parts reaches a problem: a part's frame and points carried onto its compiled
// drawing, the make and look calls, the figures service that keeps a made set and does not make a failed kind again, and the problem
// writer's field that names a set. The model and the compiler are faked; nothing is run or downloaded.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { JOBS, JOB_INFO, SETTINGS_JOBS } from "../src/core/calls/jobs.ts";
import type { Compiled, FigureCompiler } from "../src/core/figures/compile.ts";
import { PARTS_JOB, PART_UNITS_PER_CM, growPartSet, makePartSet, partFromDrawing, partTikz } from "../src/core/parts/make.ts";
import { keepPartSet, keptPartSet, partSetNamed, partSetSource } from "../src/core/parts/store.ts";
import { checkItemOutput, itemOutputSchema, partSetOf, practiceWriterPrompt, type ItemCheckContext, type ItemOutput } from "../src/core/practice/item-writer.ts";
import { PageReads } from "../src/core/practice/shapes.ts";
import type { TextFigures } from "../src/core/figures/figures.ts";
import type { PartSet } from "../src/shared/part-sets.ts";
import { goodItem, type Answer } from "./helpers/practice-fixture.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { fakeQuery, resultOk, type ScriptContext } from "./helpers/fake-query.ts";
import { model, rig } from "./helpers/figures-rig.ts";
import { tempStudy } from "./helpers/temp.ts";

const CM_PT = 72 / 2.54;
const BORDER = (6 * 72) / 72.27;

/** A drawing as the converter writes it for a frame of `w` by `h` cm, `over` points larger on every side when something passes the frame. */
function drawingFor(w: number, h: number, over = 0): { svg: string; widthPt: number; heightPt: number } {
  const W = w * CM_PT + 2 * (BORDER + over);
  const H = h * CM_PT + 2 * (BORDER + over);
  return { svg: `<svg version='1.1' xmlns='http://www.w3.org/2000/svg' width='${W.toFixed(2)}pt' height='${H.toFixed(2)}pt' viewBox='50 40 ${W.toFixed(2)} ${H.toFixed(2)}'><g id='page1'><path d='M60 60H100' stroke='#1f2328' fill='none'/></g></svg>`, widthPt: W, heightPt: H };
}

/** A compiler that reads a part's frame from its picture and gives a drawing of that size; OUTSIDE draws past the frame and BAD does not compile. */
function partCompiler(): FigureCompiler & { seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    compile: (tikz): Promise<Compiled> => {
      seen.push(tikz);
      const frame = /\\path \(0,0\) rectangle \(([\d.]+),([\d.]+)\);/.exec(tikz);
      if (tikz.includes("BAD") || frame === null) return Promise.resolve({ ok: false, problems: ["The figure did not compile with LaTeX. ! Undefined control sequence."] });
      return Promise.resolve({ ok: true, ...drawingFor(Number(frame[1]), Number(frame[2]), tikz.includes("OUTSIDE") ? 3 : 0) });
    },
  };
}

const resistor = { id: "resistor", name: "Resistor", width: 2, height: 0.8, tikz: "\\draw (0,0.4) to[R] (2,0.4);", points: [{ name: "a", x: 0, y: 0.4 }, { name: "b", x: 2, y: 0.4 }], places: [] };
const cell = { id: "cell", name: "Cell", width: 2, height: 0.8, tikz: "\\draw (0,0.4) to[battery1] (2,0.4);", points: [{ name: "+", x: 0, y: 0.4 }, { name: "-", x: 2, y: 0.4 }], places: [] };
const CIRCUIT = { name: "Circuit symbols", kind: "circuit diagram" };
const SET = { loading: [], parts: [resistor, cell] };

/** A fake parts maker: `make(n)` is its n-th answer to the make call; `look` what it says of its sheet (true keeps it; a set mends it). */
function maker(make: (n: number, prompt: string) => Record<string, unknown>, look: () => true | Record<string, unknown> = () => true) {
  let makes = 0;
  const sheets: number[] = [];
  const query = fakeQuery(async (ctx: ScriptContext): Promise<SDKMessage[]> => {
    if (ctx.prompt.startsWith("You made this set of parts earlier")) {
      sheets.push(ctx.attachments.length);
      const verdict = look();
      await ctx.callTool(verdict === true ? { keep: true, reason: "Nothing is wrong." } : { keep: false, reason: "A point was off its lead.", set: verdict });
      return [resultOk()];
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      makes++;
      const reply = await ctx.callTool(make(makes, ctx.prompt));
      if (!reply.isError) break;
    }
    return [resultOk()];
  });
  return { query, sheets, makes: () => makes };
}

test("a part's frame becomes the bounding box of its picture, and its drawing is cut to the frame, made black, and measured in page units", () => {
  const text = partTikz(["\\usepackage{chessfss}"], resistor);
  assert.equal(text, "\\usepackage{chessfss}\n\\begin{tikzpicture}\n\\path (0,0) rectangle (2,0.8);\n\\draw (0,0.4) to[R] (2,0.4);\n\\end{tikzpicture}");
  const part = partFromDrawing(resistor, drawingFor(2, 0.8));
  assert.ok(typeof part !== "string");
  assert.equal(part.width, Math.round(2 * PART_UNITS_PER_CM * 10) / 10);
  assert.equal(part.height, Math.round(0.8 * PART_UNITS_PER_CM * 10) / 10);
  // Twice the size the part has on an A4 sheet: 2 cm of a 21 cm page, twice over.
  assert.ok(Math.abs(part.width - (2 / 21) * 1000 * 2) < 0.2, String(part.width));
  // Points are measured from the part's top left: a lead's end at mid-height of the frame.
  assert.deepEqual(part.points, [{ id: "a", x: 0, y: 38.1 }, { id: "b", x: part.width, y: 38.1 }]);
  assert.match(part.svg, new RegExp(`width='${(2 * CM_PT).toFixed(2)}pt' height='${(0.8 * CM_PT).toFixed(2)}pt' viewBox='${(50 + BORDER).toFixed(2)} ${(40 + BORDER).toFixed(2)} ${(2 * CM_PT).toFixed(2)} ${(0.8 * CM_PT).toFixed(2)}'`));
  assert.ok(part.svg.includes("stroke='#000'") && !/1f2328/i.test(part.svg), "the figures' ink becomes black, which the pad draws in the learner's colour");
  const outside = partFromDrawing(resistor, drawingFor(2, 0.8, 3));
  assert.equal(outside, 'The part "Resistor" draws outside its frame of 2 by 0.8 cm: its drawing is 0.21 cm wider and 0.21 cm taller than the frame. Draw everything inside the frame, or make the frame larger.');
  // A letter's outline that stands a little past its box, as a board's file letters do, is still inside.
  assert.ok(typeof partFromDrawing(resistor, drawingFor(2, 0.8, 0.8)) !== "string");
});

test("the parts maker compiles each part once, looks at a sheet of them once, and gives the set it kept or the set it mended", async () => {
  const s = tempStudy();
  try {
    const compiler = partCompiler();
    const m = maker(() => SET);
    const made = await makePartSet({ call: { db: s.db, query: m.query, tempRoot: s.dir }, compiler }, CIRCUIT);
    assert.ok(made.ok);
    assert.equal(made.mended, false);
    assert.deepEqual(made.set.parts.map((p) => [p.id, p.points.map((q) => q.id)]), [["resistor", ["a", "b"]], ["cell", ["+", "-"]]]);
    assert.equal(compiler.seen.length, 2, "the answer the look kept is not compiled again");
    assert.deepEqual(m.sheets, [1], "one look, with the sheet attached");
    const calls = s.db.prepare("SELECT job FROM model_calls").all() as { job: string }[];
    assert.deepEqual(calls.map((c) => c.job), [PARTS_JOB, PARTS_JOB]);

    // A part drawn past its frame and a picture written whole go back with words that name the part; the next answer is kept.
    const again = maker((n) => (n === 1 ? { ...SET, parts: [{ ...resistor, tikz: "\\draw (0,0) circle (3); % OUTSIDE" }, { ...cell, tikz: "\\begin{tikzpicture}\\draw (0,0)--(1,0);\\end{tikzpicture}" }] } : SET));
    const second = await makePartSet({ call: { db: s.db, query: again.query, tempRoot: s.dir }, compiler: partCompiler() }, CIRCUIT);
    assert.ok(second.ok);
    assert.equal(again.makes(), 2);

    // A mend that passes its checks replaces the first set.
    const mended = maker(() => SET, () => ({ ...SET, parts: [resistor] }));
    const third = await makePartSet({ call: { db: s.db, query: mended.query, tempRoot: s.dir }, compiler: partCompiler() }, CIRCUIT);
    assert.ok(third.ok);
    assert.equal(third.mended, true);
    assert.deepEqual(third.set.parts.map((p) => p.id), ["resistor"]);

    // A kind of drawing with no standard symbols makes no set.
    const none = maker(() => ({ loading: [], parts: [], problem: "A sketch has no standard symbols." }));
    const fourth = await makePartSet({ call: { db: s.db, query: none.query, tempRoot: s.dir }, compiler: partCompiler() }, { name: "Sketches", kind: "free sketch" });
    assert.ok(!fourth.ok);
    assert.equal(fourth.kind, "failed");
  } finally {
    s.dispose();
  }
});

const lamp = { id: "lamp", name: "Lamp", width: 2, height: 0.8, tikz: "\\draw (0,0.4) to[lamp] (2,0.4);", points: [{ name: "a", x: 0, y: 0.4 }, { name: "b", x: 2, y: 0.4 }], places: [] };

/** A fake maker of additions: `grow(n, prompt)` is its n-th answer to the grow call; `look` what it says of the grown sheet. */
function grower(grow: (n: number, prompt: string) => Record<string, unknown>, look: () => true | Record<string, unknown> = () => true) {
  let grows = 0;
  const sheets: number[] = [];
  const prompts: string[] = [];
  const query = fakeQuery(async (ctx: ScriptContext): Promise<SDKMessage[]> => {
    if (ctx.prompt.startsWith("You added parts to a kept set earlier")) {
      sheets.push(ctx.attachments.length);
      const verdict = look();
      await ctx.callTool(verdict === true ? { keep: true, reason: "Nothing is wrong." } : { keep: false, reason: "The lamp was too small.", growth: verdict });
      return [resultOk()];
    }
    prompts.push(ctx.prompt);
    for (let attempt = 0; attempt < 2; attempt++) {
      grows++;
      const reply = await ctx.callTool(grow(grows, ctx.prompt));
      if (!reply.isError) break;
    }
    return [resultOk()];
  });
  return { query, sheets, prompts, grows: () => grows };
}

test("a set grows by the parts asked for: only new parts are drawn, in the set's style, and the whole set may be put in a new order", async () => {
  const s = tempStudy();
  try {
    const made = await makePartSet({ call: { db: s.db, query: maker(() => SET).query, tempRoot: s.dir }, compiler: partCompiler() }, CIRCUIT);
    assert.ok(made.ok);
    assert.deepEqual(made.source, { loading: [], tikz: { resistor: resistor.tikz, cell: cell.tikz } }, "a made set keeps how its parts were drawn");
    const set = keepPartSet(s.db, made.set, null, undefined, made.source);

    const compiler = partCompiler();
    const g = grower((n) =>
      n === 1
        ? // A new part may not take a kept id or name, and order must hold every part once: both go back.
          { loading: [], parts: [{ ...lamp, id: "cell" }], order: ["cell", "resistor"], reason: "Added a lamp." }
        : { loading: [], parts: [lamp], order: ["cell", "lamp", "resistor"], reason: "Added a lamp." },
    );
    const grown = await growPartSet({ call: { db: s.db, query: g.query, tempRoot: s.dir }, compiler }, { ...set, kind: CIRCUIT.kind }, partSetSource(s.db, set.id), ["Lamp"]);
    assert.ok(grown.ok);
    assert.equal(g.grows(), 2);
    assert.deepEqual(grown.added.map((p) => p.id), ["lamp"]);
    assert.deepEqual(grown.order, ["cell", "lamp", "resistor"]);
    assert.deepEqual(grown.source.tikz, { lamp: lamp.tikz });
    assert.equal(compiler.seen.length, 1, "only the new part is compiled; the kept parts are not drawn again");
    assert.deepEqual(g.sheets, [1], "one look, at a sheet of the grown set");
    const prompt = g.prompts[0] ?? "";
    assert.ok(prompt.includes('"Lamp"') && prompt.includes(resistor.tikz), "the maker is given what was asked and how the kept parts were drawn");

    // A set kept before sources were is shown on its sheet alone, and nothing added (the part is there under another name) is no growth.
    const none = grower(() => ({ loading: [], parts: [], order: ["resistor", "cell"], reason: "The set holds a resistor already." }));
    const nothing = await growPartSet({ call: { db: s.db, query: none.query, tempRoot: s.dir }, compiler: partCompiler() }, { ...set, kind: CIRCUIT.kind }, null, ["Resistance"]);
    assert.ok(!nothing.ok);
    assert.equal(nothing.kind, "failed");
    assert.match(none.prompts[0] ?? "", /Its loading lines were not kept/);
    assert.match(none.prompts[0] ?? "", /a part given with no tikz was kept without it/);
    assert.doesNotMatch(prompt, /given with no tikz/, "a set whose parts all kept their TikZ says nothing of it");
  } finally {
    s.dispose();
  }
});

test("the figures service grows a kept set by what a problem lacks, once for each part, and keeps the set as it was when it cannot", async () => {
  const s = tempStudy();
  try {
    const notes = await NoteStore.open(s.dir, s.db);
    const made = await makePartSet({ call: { db: s.db, query: maker(() => SET).query, tempRoot: s.dir }, compiler: partCompiler() }, CIRCUIT);
    assert.ok(made.ok);
    const set = keepPartSet(s.db, made.set, null, undefined, made.source);
    const g = grower(() => ({ loading: [], parts: [lamp], order: ["resistor", "lamp", "cell"], reason: "Added a lamp." }));
    const r = rig(s, notes, { query: g.query } as never);
    const callsBefore = (s.db.prepare("SELECT COUNT(*) AS n FROM model_calls").get() as { n: number }).n;

    // Parts the set holds, by name in any case, are not asked for; two problems that lack the lamp at once share one growth.
    assert.deepEqual(await r.figures.partSet(CIRCUIT, ["resistor", " CELL "]), keptPartSet(s.db, set.id));
    const [first, second] = await Promise.all([r.figures.partSet({ ...CIRCUIT, name: "circuit symbols" }, ["Lamp"]), r.figures.partSet(CIRCUIT, ["lamp", "Cell"])]);
    assert.deepEqual(first?.parts.map((p) => p.id), ["resistor", "lamp", "cell"]);
    assert.deepEqual(second, first);
    assert.equal(g.grows(), 1);
    assert.deepEqual(keptPartSet(s.db, set.id)?.parts.find((p) => p.id === "resistor"), set.parts.find((p) => p.id === "resistor"));

    // A part asked for once is never asked for again, and an addition that fails leaves the set as it was, once.
    const failing = grower(() => ({ loading: [], parts: [], order: ["resistor", "lamp", "cell"], reason: "A voltmeter is not drawn in this set." }));
    const r2 = rig(s, notes, { query: failing.query } as never);
    assert.equal((await r2.figures.partSet(CIRCUIT, ["Voltmeter"]))?.parts.length, 3);
    assert.equal((await r2.figures.partSet(CIRCUIT, ["voltmeter", "Lamp"]))?.parts.length, 3);
    assert.equal(failing.grows(), 1);
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'parts_grow_failed'").get() as { n: number }).n, 1);
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'parts_grown'").get() as { n: number }).n, 1);
    assert.ok((s.db.prepare("SELECT COUNT(*) AS n FROM model_calls").get() as { n: number }).n > callsBefore);
  } finally {
    s.dispose();
  }
});

test("Graph for a network and Graph for a plot can be requested together and only the plot grows a second axis", async () => {
  const s = tempStudy();
  try {
    const notes = await NoteStore.open(s.dir, s.db);
    const part = (id: string) => ({ ...resistor, id, name: id, tikz: "\\draw (0,0.4) -- (2,0.4);" });
    const network = { name: "Graph", kind: "network" };
    const plot = { name: "Graph", kind: "plot" };
    const m = maker((_n, prompt) => ({ loading: [], parts: [part(prompt.includes("The kind of drawing: plot") ? "axis" : "vertex")] }));
    const making = rig(s, notes, { query: m.query } as never);
    making.compiler.compile = partCompiler().compile;
    const item = { answerEditor: { kind: "drawing", on: null, notation: null } as const, parts: "Graph" };
    const [first, second] = await Promise.all([
      partSetOf({ ...item, partsKind: "network", partsNeeded: ["vertex"] }, ctx().spec, making.figures),
      partSetOf({ ...item, partsKind: "plot", partsNeeded: ["axis"] }, ctx().spec, making.figures),
    ]);
    assert.ok(first && second);
    assert.equal(m.makes(), 2);
    assert.notEqual(first.name, second.name);
    assert.deepEqual(first.parts.map((p) => p.id), ["vertex"]);
    assert.deepEqual(second.parts.map((p) => p.id), ["axis"]);

    const g = grower(() => ({ loading: [], parts: [part("y-axis")], order: ["axis", "y-axis"], reason: "A second axis." }));
    const r = rig(s, notes, { query: g.query } as never);
    r.compiler.compile = partCompiler().compile;
    const grown = await r.figures.partSet(plot, ["y-axis"]);
    assert.match(g.prompts[0]!, /The kind of drawing: plot/);
    assert.equal(grown?.id, second.id);
    assert.deepEqual(grown?.parts.map((p) => p.id), ["axis", "y-axis"]);
    assert.deepEqual(await r.figures.partSet(network, ["vertex"]), first);
    assert.equal(g.grows(), 1);
  } finally {
    s.dispose();
  }
});

test("the figures service gives a kept set at once, keeps a set it made, and does not make a failed kind again by itself", async () => {
  const s = tempStudy();
  try {
    const notes = await NoteStore.open(s.dir, s.db);
    const r = rig(s, notes, model(() => ""));
    // The rig's compiler gives one drawing for everything, so the service is given a maker of its own through a set kept by hand first.
    const kept = keepPartSet(s.db, { name: "Chess board and pieces", kind: "chess position", parts: [] }, null);
    assert.deepEqual(await r.figures.partSet({ name: "chess board and PIECES", kind: "chess position" }), kept);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM model_calls").get()!.n, 0);

    // A making that fails is logged once, and the next problem that names the kind gets no set and makes no call.
    const failing = rig(s, notes, model(() => ""));
    assert.equal(await failing.figures.partSet(CIRCUIT), null);
    const callsAfter = (s.db.prepare("SELECT COUNT(*) AS n FROM model_calls").get() as { n: number }).n;
    assert.ok(callsAfter > 0);
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'parts_failed'").get() as { n: number }).n, 1);
    assert.equal(await failing.figures.partSet({ ...CIRCUIT, name: "Circuit  symbols" }), null);
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM model_calls").get() as { n: number }).n, callsAfter);

    // With the drawing tools missing nothing is made and nothing counts as failed.
    const noTools = rig(s, notes, model(() => ""), { tools: false });
    assert.equal(await noTools.figures.partSet({ name: "molecule parts", kind: "molecule" }), null);
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'parts_failed'").get() as { n: number }).n, 1);
    assert.equal(partSetNamed(s.db, { name: "molecule parts", kind: "molecule" }), null);
  } finally {
    s.dispose();
  }
});

const ctx = (over: Partial<ItemCheckContext> = {}): ItemCheckContext => ({
  spec: { origin: "written", bank: null, name: null, url: null, like: "A problem about the idea.", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "paper", checks: ["answer_key"] },
  readFrom: null,
  hasSourceSolution: false,
  codeLanguage: null,
  reads: new PageReads(),
  runs: undefined,
  figures: { canDraw: true, offers: [] },
  ...over,
});
const circuit = (over: Answer = {}): Answer => ({
  basis: "writer_answer",
  statement: "Draw a circuit in which a cell drives a current through two resistors in series.",
  answerKey: ["one loop through the cell and both resistors, one after another"],
  answerKind: { kind: "drawing", several: false, form: null },
  answerEditor: { kind: "drawing", on: null },
  handIn: null,
  parts: "Circuit symbols",
  partsKind: CIRCUIT.kind,
  ...over,
});
const problemsOf = (o: Answer): string => checkItemOutput(goodItem(o) as unknown as ItemOutput, ctx()).join(" | ");

test("the problem writer may name a set of parts only with the drawing box; it has a job and a Settings row of its own", () => {
  assert.ok(JOBS.parts_maker.model === "claude-opus-5-5" && JOBS.parts_maker.effort === "high");
  assert.ok((SETTINGS_JOBS as readonly string[]).includes("parts_maker"));
  assert.equal(JOB_INFO.parts_maker.label, "Parts for drawings");
  const shape = itemOutputSchema.shape.parts;
  assert.equal(shape.parse(null), null);
  assert.equal(shape.parse("  Circuit symbols "), "Circuit symbols");
  assert.equal(problemsOf(circuit()), "");
  assert.match(problemsOf(circuit({ partsKind: null })), /partsKind: give the specific kind/);
  assert.match(problemsOf(circuit({ parts: "Graph", partsKind: "graph" })), /partsKind: give the specific kind/);
  assert.match(problemsOf(circuit({ answerEditor: { kind: "text" }, answerKind: { kind: "meaning", several: false, form: null } })), /parts: a set of parts is only for the drawing box, so parts is null\./);
});

test("a problem that names a set of parts gets the set; one with no drawing box, or whose set cannot be had, gets none", async () => {
  const SETS: Record<string, PartSet> = { "circuit symbols": { id: "circuit-symbols", name: "Circuit symbols", parts: [] } };
  const asked: string[] = [];
  const lacks: string[][] = [];
  const figures: TextFigures = {
    ready: () => Promise.resolve(true),
    offers: () => [],
    resolve: () => [],
    drawNow: () => Promise.resolve([]),
    keep: () => undefined,
    partSet: ({ name, kind }, wanted) => (asked.push(name, kind), lacks.push([...(wanted ?? [])]), Promise.resolve(SETS[name.toLowerCase()] ?? null)),
  };
  const spec = ctx().spec;
  const drawing = { kind: "drawing", on: null, notation: null } as const;
  assert.equal((await partSetOf({ answerEditor: drawing, parts: " Circuit symbols ", partsKind: CIRCUIT.kind }, spec, figures))?.id, "circuit-symbols");
  assert.equal(await partSetOf({ answerEditor: drawing, parts: "Molecule parts", partsKind: "molecule" }, spec, figures), null);
  assert.equal(await partSetOf({ answerEditor: drawing, parts: null }, spec, figures), null);
  assert.equal(await partSetOf({ answerEditor: { kind: "text" }, parts: "Circuit symbols", partsKind: CIRCUIT.kind }, spec, figures), null);
  assert.equal(await partSetOf({ answerEditor: drawing, parts: "Circuit symbols", partsKind: CIRCUIT.kind }, { ...spec, checks: ["judge"] }, figures), null, "an item that asks for no final answer has no answer box");
  assert.equal(await partSetOf({ answerEditor: drawing, parts: "Circuit symbols", partsKind: CIRCUIT.kind }, spec, undefined), null, "without the figures service, as in a test, there is none");
  assert.deepEqual(asked, ["Circuit symbols", "circuit diagram", "Molecule parts", "molecule"]);
  assert.deepEqual(lacks, [[], []]);
  await partSetOf({ answerEditor: drawing, parts: "Circuit symbols", partsKind: CIRCUIT.kind, partsNeeded: ["Ammeter"] }, spec, figures);
  assert.deepEqual(lacks.at(-1), ["Ammeter"], "the parts the writer says the set lacks are asked for with it");
  assert.match(problemsOf(circuit({ parts: null, partsNeeded: ["Ammeter"] })), /partsNeeded: it names parts of the set in parts, so with no set it is null\./);
});

test("the problem writer's prompt lists the sets of parts the app keeps, or says there are none", () => {
  const input = {
    subject: { code: "ph", name: "Physics" },
    entry: { key: "k", title: "Series circuits", kind: "skill", phase: "climbing", rung: 1, rungCount: 3, rungKind: "plain", slot: 1, itemsOnRung: 1 },
    spec: { insight: "Draw it.", workspace: "paper", checks: ["answer_key"], origin: "written", varies: null },
    recipeReason: null,
    bank: null,
    variantOf: null,
    varies: null,
    concept: null,
    needs: [],
    prerequisites: [],
    recent: [],
    assessment: null,
    weak: [],
    aboutMe: "",
    goal: "",
    broken: { problems: [], links: [] },
    codeLanguage: null,
    readFrom: null,
  } as never;
  assert.ok(practiceWriterPrompt(input).includes("- The app has no sets of parts for drawings yet."));
  assert.ok(practiceWriterPrompt({ ...(input as object), partSets: ["Circuit symbols", "Chess board and pieces"] } as never).includes('- The app\'s sets of parts for drawings: "Circuit symbols", "Chess board and pieces".'), "an item stored with names alone is written as it was");
  const listed = practiceWriterPrompt({ ...(input as object), partSets: [{ name: "Circuit symbols", parts: ["Resistor", "Cell"] }] } as never);
  assert.ok(listed.includes('- The app\'s sets of parts for drawings, each with its parts:\n  - "Circuit symbols": Resistor; Cell'));
  const kinds = practiceWriterPrompt({ ...(input as object), partSets: [{ name: "Graph", kind: "network", parts: ["Vertex", "Edge"] }] } as never);
  assert.ok(kinds.includes('"Graph" (kind: network): Vertex; Edge'));
});
