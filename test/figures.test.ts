// Figures in notes (src/shared/figures.ts): the note writer's requests and their checks, the figure's text and its compiled
// drawing, the drawing tools, the files beside a note, and the service that draws what waits. The model, the compiler and Docker
// are faked: no call reaches a provider and nothing is run or downloaded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { JOBS, JOB_INFO, SETTINGS_JOBS } from "../src/core/calls/jobs.ts";
import { DockerCli } from "../src/core/containers/docker.ts";
import { sealedCompiler, TEX_RUN, type Compiled, type FigureCompiler } from "../src/core/figures/compile.ts";
import { FIGURE_JOB, FIGURE_SYSTEM, figurePrompt } from "../src/core/figures/draw.ts";
import { Figures, type DockerLook } from "../src/core/figures/figures.ts";
import { cleanSvg, figurePicture } from "../src/core/figures/svg.ts";
import { DEBIAN_FILES, DEBIAN_FILES_RELEASE } from "../src/core/figures/debian-files.ts";
import { MoreTools, addDebianPackage, debianPackageOf, debianPackagePresent, missingFiles, moreToolsDockerfile, type MoreResult } from "../src/core/figures/more-tools.ts";
import { TEX_FAILED_LINE, figureDocument, figureParts, figureText, figureTextProblems, figureTop, texProblem } from "../src/core/figures/tex.ts";
import { FIGURE_TOOLS, MORE_DEBIAN_PACKAGES, TOOLS_STARTING, figureToolsDockerfile, getFigureTools, toolsProgress } from "../src/core/figures/tools.ts";
import { figureProblems, figuresOf, writerProblems, type WriterCheckContext, type WrittenNote } from "../src/core/librarian/writer.ts";
import { figuresPath, figureSvgPath } from "../src/core/notes/paths.ts";
import { NoteStore, modelWriter } from "../src/core/notes/store.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { teacherText } from "../src/shared/claims.ts";
import { FIGURE_LOOK_COLOURS, figureMarks, inLookColours, withoutFigures, type FiguresFile, type FiguresView } from "../src/shared/figures.ts";
import type { NoteDraft } from "../src/shared/notes.ts";
import { FakeRunner } from "./helpers/fake-docker.ts";
import { fakeQuery, resultOk, type ScriptContext } from "./helpers/fake-query.ts";
import { PAGE_TEXT, goodNote } from "./helpers/librarian-fixture.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const MARK = "![The sorted list with its middle item marked](figure:f1)";

/** A good note with one figure asked for, after its example. */
function noteWithFigure(patch: { line?: string; figures?: WrittenNote["figures"]; inBody?: (body: string) => string } = {}): WrittenNote {
  const base = goodNote() as unknown as WrittenNote;
  const withMark = base.body.replace("\n\n**Traps.**", `\n\n${patch.line ?? MARK}\n\n**Traps.**`);
  return {
    ...base,
    body: patch.inBody === undefined ? withMark : patch.inBody(withMark),
    figures: "figures" in patch ? patch.figures : [{ id: "f1", notice: "The range that is kept is half of the one before.", claims: ["c1"], details: "8 items; the middle item is the 4th." }],
  };
}

// ---- The note writer's requests

test("a note's figure is a line of its own with one request; the checks name each way the two can disagree", () => {
  assert.deepEqual(figureProblems(noteWithFigure()), []);
  assert.deepEqual(figureProblems(goodNote() as unknown as WrittenNote), [], "a note with no figure passes");
  assert.deepEqual(figureMarks(noteWithFigure().body).map((m) => [m.id, m.shows]), [["f1", "The sorted list with its middle item marked"]]);

  const all = (n: WrittenNote): string => figureProblems(n).join("\n");
  assert.match(all(noteWithFigure({ figures: undefined })), /line for the figure f1 but the figures list has no f1/);
  assert.match(all({ ...(goodNote() as unknown as WrittenNote), figures: [{ id: "f2", notice: "Something to notice here.", claims: [], details: "" }] }), /figures list has f2 but the text has no line/);
  assert.match(all(noteWithFigure({ line: `See ${MARK} here.` })), /f1 is not on a line of its own/);
  assert.match(all(noteWithFigure({ inBody: (b) => b.replace(`\n\n${MARK}\n\n`, `\n${MARK}\n\n`) })), /f1 is not on a line of its own/, "a blank line stands before it");
  assert.match(all(noteWithFigure({ line: "```\n" + MARK + "\n```" })), /inside code/);
  assert.match(all(noteWithFigure({ line: "![A list](figure:f1)" })), /does not say what the figure shows/);
  assert.match(all(noteWithFigure({ line: "![The sorted list, halved](figure:one)", figures: undefined })), /not written as !\[what the figure shows\]\(figure:f1\)/);
  assert.match(all(noteWithFigure({ inBody: (b) => `${b}\n\n${MARK}` })), /f1 has two lines/);
  assert.match(all(noteWithFigure({ figures: [{ id: "f1", notice: "The range that is kept is half.", claims: ["c9"], details: "" }] })), /names the claim c9, which is not a claim of this note/);
});

test("the writer's whole check takes a note with a figure, and the figures file is built from its marks", async () => {
  const study = tempStudy();
  try {
    const notes = await NoteStore.open(study.dir, study.db);
    const sources = new SourceStore(study.dir);
    sources.add({ text: PAGE_TEXT, original: new Uint8Array(), originalExtension: "html", url: "https://docs.example/search", title: "Search docs", short: "Search docs", subject: "cd", contentType: "text/html" });
    const ctx: WriterCheckContext = { noteId: "cd-03", notes, sources, plannedPrerequisites: [], subjectCodes: new Set(["cd"]), subjectName: "Coding", title: "Test note" };
    assert.deepEqual(writerProblems(noteWithFigure(), ctx), []);
    assert.match(writerProblems(noteWithFigure({ figures: undefined }), ctx).join("\n"), /figures list has no f1/);

    assert.deepEqual(figuresOf(noteWithFigure()), {
      figures: [{ id: "f1", shows: "The sorted list with its middle item marked", notice: "The range that is kept is half of the one before.", claims: ["c1"], details: "8 items; the middle item is the 4th." }],
    });
    assert.equal(figuresOf(goodNote() as unknown as WrittenNote), null);
  } finally {
    study.dispose();
  }
});

test("a reader that cannot show a drawing gets the note's text without the figure's line", () => {
  const body = noteWithFigure().body;
  const plain = withoutFigures(body);
  assert.ok(!plain.includes("figure:") && !plain.includes("middle item marked"));
  assert.ok(plain.includes("**Traps.**") && plain.includes("three halvings leave one item."), "the text around it stays");
  assert.ok(!teacherText(body, []).includes("figure:"), "the lesson's and the question's writers never see the mark");
});

// ---- The figure's text and its drawing

const TIKZ = String.raw`\begin{tikzpicture}
  \draw[flow] (0,0) -- (2,0);
\end{tikzpicture}`;

test("a figure's text is one picture of drawing commands; a command that reads, writes or loads is refused", () => {
  assert.deepEqual(figureTextProblems(TIKZ), []);
  assert.equal(figureText(`${TIKZ}\nHere is the figure.`), TIKZ, "words after the picture's end are cut");
  assert.ok(figureDocument(TIKZ).startsWith("\\documentclass") && figureDocument(TIKZ).trimEnd().endsWith("\\end{document}"));
  for (const part of ["box", "whisker"]) assert.ok(figureDocument(TIKZ).includes(`boxplot/${part} extent/.style={/pgfplots/boxplot/${part} extend={#1}}`), `a box plot's "${part} extent" is pgfplots' "${part} extend"`);

  const all = (t: string): string => figureTextProblems(t).join("\n");
  assert.match(all("Here it is: " + TIKZ), /starts with \\begin\{tikzpicture\}/);
  assert.match(all(TIKZ.replace("\\draw", "\\input{secrets}\\draw")), /The command \\input is not allowed/);
  assert.match(all(TIKZ.replace("\\draw", "\\immediate\\write18{ls}\\draw")), /is not allowed in a figure/);
  assert.match(all(TIKZ.replace("\\draw", "\\usepackage{x}\\draw")), /\\usepackage line goes before the picture/);
  assert.match(all(TIKZ.replace("\\draw[flow]", "\\addplot table {data.csv};\\draw")), /never read from a file/);
  assert.match(all(TIKZ.replace("[flow]", "[remember picture]")), /remember picture/);
  assert.match(all(`${TIKZ.replace("\\end{tikzpicture}", "")}\\begin{tikzpicture}\\end{tikzpicture}`), /exactly one tikzpicture/);

  assert.match(texProblem(`${TEX_FAILED_LINE}\n! Undefined control sequence.\nl.74   \\drew\n   [flow] (0,0)`), /did not compile with LaTeX\. ! Undefined control sequence\. \\drew/);
});

test("a figure may load a package or a library on lines before its picture; a loaded package's environment may be the picture", () => {
  const loading = ["\\usepackage[version=4]{mhchem}", "\\usetikzlibrary{mindmap, shadows} % for the map", "\\usepgfplotslibrary{ternary}"];
  const withMore = `${loading.join("\n")}\n\n${TIKZ}`;
  assert.deepEqual(figureTextProblems(withMore), []);
  assert.deepEqual(figureParts(withMore), { loading: loading.map((l) => l.replace(" % for the map", "")), picture: TIKZ, environment: "tikzpicture" });
  // The lines stand in the top part, before the document begins; the picture is the document's body.
  const document = figureDocument(withMore);
  assert.ok(document.indexOf("\\usepackage[version=4]{mhchem}") > document.indexOf("\\pgfplotsset{compat") && document.indexOf("\\usepgfplotslibrary{ternary}") < document.indexOf("\\pagestyle{empty}"));
  assert.ok(document.endsWith(`\\noindent\n${TIKZ}\n\\end{document}\n`));
  assert.equal(figureText(`${withMore}\nDone.`), `${loading.map((l) => l.replace(" % for the map", "")).join("\n")}\n${TIKZ}`);
  // A figure with no such line is compiled as before.
  assert.equal(figureDocument(TIKZ), `${figureTop()}${TIKZ}\n\\end{document}\n`);

  const forest = "\\usepackage{forest}\n\\begin{forest}\n  [S [NP] [VP]]\n\\end{forest}";
  assert.deepEqual(figureTextProblems(forest), []);
  assert.equal(figureParts(`${forest} and more`).picture, "\\begin{forest}\n  [S [NP] [VP]]\n\\end{forest}");

  const all = (t: string): string => figureTextProblems(t).join("\n");
  assert.match(all(`\\usepackage{chessboard}\\def\\x{1}\n${TIKZ}`), /may only load packages or libraries/);
  assert.match(all(`\\usepackage{../../etc/x}\n${TIKZ}`), /may only load packages or libraries/);
  assert.match(all(`\\usepackage[a={\\input{x}}]{y}\n${TIKZ}`), /may only load packages or libraries/);
  assert.match(all("\\usepackage{chemfig}\n\\chemfig{A-B}"), /must be one environment/);
  assert.match(all(`\\begin{document}${TIKZ}\\end{document}`), /must be one environment/);
  assert.match(all("\\usepackage{forest}\n\\begin{forest}\\begin{forest}[S]\\end{forest}"), /exactly one forest/);
});

/** A compiled figure in the form the converter writes: outlines only, the paper white, one line in the first accent. */
const SVG = `<?xml version='1.0' encoding='UTF-8'?>
<!-- This file was generated by dvisvgm 3.6 -->
<svg version='1.1' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' width='68.69pt' height='12pt' viewBox='-6 -6 68.69 12'>
<defs><path id='g0-65' d='M1 1L2 2Z'/></defs>
<g id='page1'><rect x='-6' y='-6' width='68.69' height='12' fill='#fff'/><path d='M0 0H56.69' stroke='#1f5fbf' fill='none' stroke-width='.8'/><use x='3' y='2' xlink:href='#g0-65' fill='#1f2328'/></g>
</svg>`;

test("a compiled figure is kept only as plain drawing parts, with its size read", () => {
  const cleaned = cleanSvg(SVG);
  assert.ok(cleaned.ok);
  assert.equal(cleaned.widthPt, 68.69);
  assert.equal(cleaned.heightPt, 12);
  assert.ok(cleaned.svg.startsWith("<svg ") && !cleaned.svg.includes("<!--") && !cleaned.svg.includes("<?xml"));
  assert.ok(cleaned.svg.includes("xlink:href='#g0-65'"));

  const refused = (svg: string): string => {
    const r = cleanSvg(svg);
    return r.ok ? "kept" : r.problem;
  };
  assert.match(refused(SVG.replace("<defs>", "<script>alert(1)</script><defs>")), /a <script> element/);
  assert.match(refused(SVG.replace("<g id='page1'>", "<g id='page1' onclick='x()'>")), /the attribute onclick/);
  assert.match(refused(SVG.replace("xlink:href='#g0-65'", "xlink:href='https://example.com/x.svg#a'")), /outside the figure/);
  assert.match(refused(SVG.replace("fill='none'", "fill='url(https://example.com/p)'")), /an address outside the figure/);
  assert.match(refused(SVG.replace("<defs>", "<foreignObject><p>hi</p></foreignObject><defs>")), /a <foreignObject> element/);
  assert.match(refused(SVG.replace("<defs>", "<image href='#a'/><defs>")), /a <image> element/);
  assert.match(refused(SVG.replace("</g>", "words</g>")), /text outside its drawing elements/);
  assert.match(refused(SVG.replace("<g id='page1'>", "<g id='page1' style='behavior:url(#x)'>")), /a style the app cannot read/);
  assert.match(refused(SVG.replace("<g id='page1'>", "<g id='page1' style='fill:url(https://example.com/p)'>")), /an address outside the figure/);
});

test("a shaded fill, which the converter writes as a style, is kept as plain attributes", () => {
  const shaded = cleanSvg(SVG.replace("<g id='page1'>", "<g id='page1'><rect height='100.375' fill='#000' style='fill:url(#pgfsh2); stroke:none' width='100.375'/>"));
  assert.ok(shaded.ok);
  assert.ok(shaded.svg.includes("<rect height='100.375' fill='url(#pgfsh2)' stroke='none' width='100.375'/>"), "the style's fill takes the attribute's place");
  assert.ok(!shaded.svg.includes("style="));
});

test("a figure takes the colours of the look that is on; a colour of the figure writer's own stays", () => {
  const cleaned = cleanSvg(SVG);
  assert.ok(cleaned.ok);
  const look = new Map(FIGURE_LOOK_COLOURS.map(([from, name]) => [from, `var-${name}`]));
  const drawn = inLookColours(cleaned.svg.replace("stroke-width='.8'", "stroke-width='.8' opacity='1' clip-rule='nonzero'") + "<path fill='#123456'/><path stroke='black'/>", look);
  assert.ok(drawn.includes("fill='var---figure-paper'") && drawn.includes("stroke='var---figure-a'") && drawn.includes("fill='var---figure-ink'"));
  assert.ok(drawn.includes("fill='#123456'"), "a mixed colour is left as drawn");
  assert.ok(drawn.includes("stroke='var---figure-ink'"), "black by name is ink");
  assert.ok(drawn.includes("id='g0-65'"), "an id is never taken for a colour");
});

test("the figure writer's look gets the drawing as a picture on white", async () => {
  const cleaned = cleanSvg(SVG);
  assert.ok(cleaned.ok);
  const picture = await figurePicture(cleaned.svg, cleaned.widthPt, cleaned.heightPt);
  assert.equal(picture.mediaType, "image/png");
  assert.deepEqual([...picture.data.slice(1, 4)], [0x50, 0x4e, 0x47]);
});

// ---- The compiler and the drawing tools

test("a figure is compiled in the sealed container, and each way it can end is told apart", async () => {
  const docker = (runner: FakeRunner): (() => Promise<DockerCli>) => () => Promise.resolve(new DockerCli(runner, "docker"));
  const ok = new FakeRunner(() => ({ stdout: SVG }));
  const compiled = await sealedCompiler(docker(ok)).compile(TIKZ);
  assert.ok(compiled.ok && compiled.widthPt === 68.69);
  const run = ok.calls[0];
  assert.ok(run !== undefined);
  const flag = (name: string): string | undefined => run.args[run.args.indexOf(name) + 1];
  assert.equal(flag("--network"), "none");
  assert.equal(flag("--pull"), "never", "compiling never downloads the tools");
  assert.ok(run.args.includes(FIGURE_TOOLS.reference));
  assert.ok(run.args.includes("openin_any=p") && run.args.includes("shell_escape=f"), "TeX may open no file above its folder and run no program");
  assert.match(run.args.at(-1) ?? "", /^cat > \/work\/fig\.tex && latex -interaction=nonstopmode -halt-on-error -no-shell-escape fig\.tex/);
  assert.equal(run.options.input, figureDocument(TIKZ), "the document goes in on standard input, never on the command line");
  assert.equal(run.options.timeoutMs, TEX_RUN.timeLimitMs);

  const failed = await sealedCompiler(docker(new FakeRunner(() => ({ exitCode: 3, stdout: `${TEX_FAILED_LINE}\n! Undefined control sequence.\nl.74 \\drew\n` })))).compile(TIKZ);
  assert.ok(!failed.ok && failed.unavailable !== true);
  assert.match(failed.problems[0] ?? "", /did not compile with LaTeX\. ! Undefined control sequence/);

  const noTools = await sealedCompiler(docker(new FakeRunner(() => ({ exitCode: 125, stderr: "Unable to find image 'otto-figures:1' locally" })))).compile(TIKZ);
  assert.ok(!noTools.ok && noTools.unavailable === true, "missing tools are not the figure's fault");
  const noDocker = await sealedCompiler(() => Promise.resolve(null)).compile(TIKZ);
  assert.ok(!noDocker.ok && noDocker.unavailable === true);

  const never2 = new FakeRunner(() => ({ timedOut: true, exitCode: null }));
  const slow = await sealedCompiler(docker(never2)).compile(TIKZ);
  assert.ok(!slow.ok && /did not finish compiling in 60 seconds/.test(slow.problems[0] ?? ""));
  assert.equal(never2.calls.filter((c) => c.args[0] === "run").length, 2, "a compile that ran out of time is run once more, and no more");
  let runs = 0;
  const stalled = await sealedCompiler(docker(new FakeRunner((call) => (call.args[0] !== "run" ? {} : ++runs === 1 ? { timedOut: true, exitCode: null } : { stdout: SVG })))).compile(TIKZ);
  assert.ok(stalled.ok, "a container that stalled once does not cost the figure");
  const unsafe = await sealedCompiler(docker(new FakeRunner(() => ({ stdout: SVG.replace("<defs>", "<script/><defs>") })))).compile(TIKZ);
  assert.ok(!unsafe.ok && /a <script> element/.test(unsafe.problems[0] ?? ""));

  const never = new FakeRunner();
  const refused = await sealedCompiler(docker(never)).compile(TIKZ.replace("\\draw", "\\input{x}\\draw"));
  assert.ok(!refused.ok && never.calls.length === 0, "a refused text is never run");
});

test("the drawing tools are one build from fixed text, and its lines are counted as packages", async () => {
  const recipe = figureToolsDockerfile();
  assert.match(recipe, /^FROM debian:trixie-slim\n/);
  assert.match(recipe, /apt-get install -y --no-install-recommends texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-pictures lmodern dvisvgm/);

  let built = false;
  const runner = new FakeRunner((call) => {
    if (call.args[0] === "image") return built ? { stdout: "590000000\n" } : { exitCode: 1, stderr: "No such image" };
    if (call.args[0] === "build") {
      built = true;
      call.options.onLine?.("#5 2.0 0 upgraded, 3 newly installed, 0 to remove and 0 not upgraded.", "stderr");
      return {};
    }
    return undefined;
  });
  const lines: string[] = [];
  const result = await getFigureTools(new DockerCli(runner, "docker"), (p) => lines.push(p.line));
  assert.deepEqual(result, { ok: true, alreadyThere: false });
  const build = runner.calls.find((c) => c.args[0] === "build");
  assert.deepEqual(build?.args, ["build", "--progress=plain", "--tag", "otto-figures:1", "-"]);
  assert.equal(build?.options.input, recipe, "the recipe goes in on standard input, so no folder is sent to Docker");
  assert.equal(lines.length, 1);
  assert.deepEqual(await getFigureTools(new DockerCli(runner, "docker"), () => undefined), { ok: true, alreadyThere: true });
  assert.equal(runner.calls.filter((c) => c.args[0] === "build").length, 1, "tools that are there are not built again");

  let p = TOOLS_STARTING;
  const feed = (line: string): void => void (p = toolsProgress(p, line));
  feed("#5 0.9 Get:1 http://deb.debian.org/debian trixie InRelease [140 kB]");
  assert.deepEqual(p, TOOLS_STARTING, "the list of packages being refreshed moves nothing");
  feed("#5 2.0 0 upgraded, 3 newly installed, 0 to remove and 0 not upgraded.");
  feed("#5 2.1 Get:1 http://deb.debian.org/debian trixie/main amd64 lmodern all 2.005-1 [9,480 kB]");
  feed("#5 2.2 Get:2 http://deb.debian.org/debian trixie/main amd64 dvisvgm amd64 3.4.4 [1,188 kB]");
  assert.deepEqual(p, { phase: "downloading", downloaded: 2, installed: 0, total: 3 });
  feed("#5 9.0 Unpacking lmodern (2.005-1) ...");
  assert.deepEqual(p, { phase: "installing", downloaded: 3, installed: 0, total: 3 });
  feed("#5 9.5 Setting up lmodern (2.005-1) ...");
  assert.deepEqual(p, { phase: "installing", downloaded: 3, installed: 1, total: 3 });
});

// ---- More for the drawing tools, when a figure needs it

const MISSING_STY = `${TEX_FAILED_LINE}\n! LaTeX Error: File \`chessboard.sty' not found.\n\nType X to quit or <RETURN> to proceed,\n`;

test("TeX's error names the file it could not find, and the app's table names the Debian package that holds it", async () => {
  assert.deepEqual(missingFiles(MISSING_STY), ["chessboard.sty"]);
  assert.deepEqual(missingFiles("! I can't find file `simplekv'."), ["simplekv.tex"]);
  assert.deepEqual(missingFiles("! Font U/rsfs/m/n/10=rsfs10 at 10.0pt not loadable: Metric (TFM) file not found."), ["rsfs10.tfm"]);
  assert.deepEqual(missingFiles("! Package tikz Error: I did not find the tikz library 'x'. I looked for files named tikzlibraryx.code.tex and pgflibraryx.code.tex"), ["tikzlibraryx.code.tex", "pgflibraryx.code.tex"]);
  assert.deepEqual(missingFiles("! Undefined control sequence."), []);

  assert.equal(await debianPackageOf("chessboard.sty"), "texlive-games");
  assert.equal(await debianPackageOf("simplekv.tex"), "texlive-plain-generic");
  assert.equal(await debianPackageOf("rsfs10.tfm"), "texlive-fonts-recommended");
  assert.equal(await debianPackageOf("siunitx.sty"), "texlive-science");
  assert.equal(await debianPackageOf("no-such-package.sty"), null);

  // The table is of the Debian release the tools are built on, and has every package of the list and none besides.
  assert.equal(`debian:${DEBIAN_FILES_RELEASE}-slim`, FIGURE_TOOLS.base);
  assert.deepEqual(Object.keys(DEBIAN_FILES).sort(), [...MORE_DEBIAN_PACKAGES].sort());
  for (const name of MORE_DEBIAN_PACKAGES) assert.ok(!(FIGURE_TOOLS.packages as readonly string[]).includes(name));
});

test("a Debian package is added to the drawing tools by one build on top of them, and only one of the list", async () => {
  assert.equal(moreToolsDockerfile("texlive-games"), "FROM otto-figures:1\nRUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends texlive-games && rm -rf /var/lib/apt/lists/*\n");
  const runner = new FakeRunner((call) => (call.args[0] === "build" ? (call.options.onLine?.("#5 2.0 0 upgraded, 3 newly installed, 0 to remove and 0 not upgraded.", "stdout"), {}) : { stdout: "installed" }));
  const cli = new DockerCli(runner, "docker");
  const lines: string[] = [];
  assert.deepEqual(await addDebianPackage(cli, "texlive-games", (p) => lines.push(p.line)), { ok: true });
  const build = runner.calls[0];
  assert.deepEqual(build?.args, ["build", "--progress=plain", "--tag", "otto-figures:1", "-"]);
  assert.equal(build?.options.input, moreToolsDockerfile("texlive-games"));
  assert.equal(lines.length, 1);
  assert.equal(await debianPackagePresent(cli, "texlive-games"), true);
  assert.deepEqual(runner.calls[1]?.args.slice(0, 4), ["run", "--rm", "--network", "none"]);

  // A name that is not of the list never reaches Docker.
  const before = runner.calls.length;
  assert.equal((await addDebianPackage(cli, "curl && rm -rf /")).ok, false);
  assert.equal(await debianPackagePresent(cli, "curl"), false);
  assert.equal(runner.calls.length, before);

  const failed = await addDebianPackage(new DockerCli(new FakeRunner(() => ({ exitCode: 100, stderr: "E: Unable to locate package\nE: Failed to fetch" })), "docker"), "tipa");
  assert.deepEqual(failed, { ok: false, reason: "E: Failed to fetch" });
});

test("several figures that ask for one package share one build; another package waits its turn; a failure is not tried again at once", async () => {
  const events: string[] = [];
  const release = new Map<string, (r: MoreResult) => void>();
  let now = 0;
  const there = new Set<string>(["tipa"]);
  const changes: boolean[] = [];
  const more: MoreTools = new MoreTools({
    docker: () => Promise.resolve(new DockerCli(new FakeRunner(), "docker")),
    present: (_cli, name) => Promise.resolve(there.has(name)),
    add: (_cli, name, onProgress) => {
      events.push(`start ${name}`);
      onProgress({ line: "#5 2.0 0 upgraded, 3 newly installed, 0 to remove and 0 not upgraded.", layersTotal: 0, layersDone: 0 });
      return new Promise((resolve) => release.set(name, (r) => (events.push(`end ${name}`), resolve(r))));
    },
    now: () => now,
    onChange: () => changes.push(more.getting !== null),
  });
  const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

  const a = more.bring("texlive-games");
  const b = more.bring("texlive-games");
  const c = more.bring("texlive-music");
  assert.equal(a, b, "the second ask joins the first");
  await tick();
  assert.deepEqual(events, ["start texlive-games"], "the other package waits for the build under way");
  assert.equal(more.getting?.total, 3);
  release.get("texlive-games")?.({ ok: true });
  assert.deepEqual(await a, { ok: true });
  await tick();
  assert.deepEqual(events, ["start texlive-games", "end texlive-games", "start texlive-music"]);
  release.get("texlive-music")?.({ ok: false, reason: "E: Failed to fetch" });
  assert.deepEqual(await c, { ok: false, reason: "E: Failed to fetch" });
  assert.equal(more.getting, null);
  assert.deepEqual([changes[0], changes.at(-1)], [true, false]);

  // What is in the tools already is not built again.
  assert.deepEqual(await more.bring("tipa"), { ok: true });
  // A failed download is the answer for the next minutes, then it is tried again.
  assert.deepEqual(await more.bring("texlive-music"), { ok: false, reason: "E: Failed to fetch" });
  assert.equal(events.filter((e) => e === "start texlive-music").length, 1);
  now += 6 * 60_000;
  const again = more.bring("texlive-music");
  await tick();
  release.get("texlive-music")?.({ ok: true });
  assert.deepEqual(await again, { ok: true });
  assert.equal(events.filter((e) => e === "start texlive-music").length, 2);
});

test("a figure that misses a file gets the package that holds it, and is compiled again", async () => {
  const docker = (runner: FakeRunner): (() => Promise<DockerCli>) => () => Promise.resolve(new DockerCli(runner, "docker"));
  const chess = `\\usepackage{chessboard}\n${TIKZ}`;
  // The first compile misses chessboard.sty; the second, a font of another Debian package; the third compiles.
  const replies = [MISSING_STY, `${TEX_FAILED_LINE}\n! Font U/rsfs/m/n/10=rsfs10 at 10.0pt not loadable: Metric (TFM) file not found.\n`, SVG];
  const brought: string[] = [];
  const compiled = await sealedCompiler(docker(new FakeRunner(() => ({ stdout: replies.shift() ?? SVG }))), (name) => (brought.push(name), Promise.resolve({ ok: true }))).compile(chess);
  assert.ok(compiled.ok);
  assert.deepEqual(brought, ["texlive-games", "texlive-fonts-recommended"]);

  // A package that is brought and still misses the same file ends as a compile error: nothing is brought twice.
  const twice: string[] = [];
  const stuck = await sealedCompiler(docker(new FakeRunner(() => ({ exitCode: 3, stdout: MISSING_STY }))), (name) => (twice.push(name), Promise.resolve({ ok: true }))).compile(chess);
  assert.ok(!stuck.ok && /File .chessboard.sty. not found/.test(stuck.problems.join(" ")));
  assert.deepEqual(twice, ["texlive-games"]);

  // A file no package of the list holds is a compile error, and nothing is brought.
  const unknown = await sealedCompiler(docker(new FakeRunner(() => ({ exitCode: 3, stdout: MISSING_STY.replace("chessboard", "no-such-package") }))), () => assert.fail("nothing to bring")).compile(chess);
  assert.ok(!unknown.ok);

  // A download that fails tells the figure writer to draw without the package.
  const offline = await sealedCompiler(docker(new FakeRunner(() => ({ exitCode: 3, stdout: MISSING_STY }))), () => Promise.resolve({ ok: false, reason: "E: Failed to fetch" })).compile(chess);
  assert.ok(!offline.ok && /could not be downloaded now \(E: Failed to fetch\)\. Draw the figure without that package/.test(offline.problems.join(" ")));
});

test("figure drawing is a job of its own, with its own row in Settings", () => {
  assert.equal(FIGURE_JOB, "figure_writer");
  assert.deepEqual(JOBS.figure_writer, { model: "claude-fable-5-2", effort: "high", timeoutMs: 1_200_000 });
  assert.ok(SETTINGS_JOBS.includes("figure_writer"));
  assert.equal(JOB_INFO.figure_writer.label, "Figure drawing");
});

// ---- The files beside a note, and the service that draws

const BODY = `Binary search halves a sorted range at each step.⟦c1⟧

${MARK}

**Example.** Eight items need three halvings.

![The three halvings of eight items](figure:f2)
`;

const FIGURES: FiguresFile = {
  figures: [
    { id: "f1", shows: "The sorted list with its middle item marked", notice: "The kept half.", claims: ["c1"], details: "" },
    { id: "f2", shows: "The three halvings of eight items", notice: "Each row is half of the row above.", claims: [], details: "8, 4, 2, 1" },
  ],
};

const draft = (id: string, body = BODY): NoteDraft => ({ id, title: "Binary search", subject: "Coding", terms: ["binary search"], prerequisites: [], followsFrom: [], kindOf: null, sources: [], body });

async function library(): Promise<{ s: TempStudy; notes: NoteStore }> {
  const s = tempStudy();
  const notes = await NoteStore.open(s.dir, s.db);
  await notes.write({ draft: draft("cd-01"), by: modelWriter({ model: "test", effort: "none" }), what: "Add cd-01", why: "A test note.", claims: { claims: [{ id: "c1", basis: { kind: "computed", detail: "2^3 = 8" }, status: "cited" }] }, figures: FIGURES });
  return { s, notes };
}

test("a note's figure requests are saved with it, and a drawing is saved beside it as one commit", async () => {
  const { s, notes } = await library();
  try {
    assert.deepEqual(notes.figuresOf("cd-01"), FIGURES);
    assert.deepEqual(notes.idsWithFigures(), ["cd-01"]);
    assert.equal(notes.figureSvg("cd-01", "f1"), null);
    assert.equal(notes.figuresOf("cd-02"), null);

    await notes.saveFigure("cd-01", "f1", { tikz: TIKZ, by: "claude-fable-5-2", effort: "high", at: "2026-12-13T10:00:00.000Z" }, "<svg/>");
    assert.equal(notes.figureSvg("cd-01", "f1"), "<svg/>");
    assert.equal(readFileSync(figureSvgPath(s.dir, "cd-01", "f1"), "utf8"), "<svg/>");
    const file = JSON.parse(readFileSync(figuresPath(s.dir, "cd-01"), "utf8")) as FiguresFile;
    assert.equal(file.figures[0]?.drawn?.tikz, TIKZ);
    assert.equal(file.figures[1]?.drawn, undefined);
    await assert.rejects(notes.saveFigure("cd-01", "f9", { tikz: TIKZ, by: "m", effort: "high", at: "" }, "<svg/>"), /no figure f9/);

    // A note written with no figure gets no figures file.
    await notes.write({ draft: draft("cd-02", "Plain words only.⟦c1⟧"), by: modelWriter({ model: "test", effort: "none" }), what: "Add cd-02", why: "A test note." });
    assert.ok(!existsSync(figuresPath(s.dir, "cd-02")));
  } finally {
    s.dispose();
  }
});

/** A compiler that takes any figure but one that says BAD, and counts what it was given. */
function fakeCompiler(): FigureCompiler & { seen: string[] } {
  const seen: string[] = [];
  const cleaned = cleanSvg(SVG);
  assert.ok(cleaned.ok);
  return {
    seen,
    compile: (tikz): Promise<Compiled> => {
      seen.push(tikz);
      return Promise.resolve(tikz.includes("BAD") ? { ok: false, problems: ["The figure did not compile with LaTeX. ! Undefined control sequence."] } : cleaned);
    },
  };
}

const picture = (label: string): string => TIKZ.replace("(2,0)", `(2,0) node {${label}}`);

/**
 * A fake figure writer. `draw(figure, n)` is its n-th drawing of a figure; `look(figure)` is what it says of its picture
 * (true keeps it; a text is the mended figure).
 */
function model(draw: (figure: string, n: number) => string, look: (figure: string) => true | string = () => true) {
  const counts = new Map<string, number>();
  const looks: { figure: string; pictures: number }[] = [];
  const query = fakeQuery(async (ctx: ScriptContext): Promise<SDKMessage[]> => {
    const figure = /\(figure:(f\d+)\) of the text/.exec(ctx.prompt)?.[1] ?? "??";
    if (ctx.prompt.startsWith("You drew this figure earlier")) {
      looks.push({ figure, pictures: ctx.attachments.length });
      const verdict = look(figure);
      await ctx.callTool(verdict === true ? { keep: true, reason: "Nothing is wrong." } : { keep: false, reason: "A label was cut off.", tikz: verdict });
      return [resultOk()];
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const n = (counts.get(figure) ?? 0) + 1;
      counts.set(figure, n);
      const reply = await ctx.callTool({ tikz: draw(figure, n) });
      if (!reply.isError) break;
    }
    return [resultOk()];
  });
  return { query, counts, looks };
}

interface Rig {
  figures: Figures;
  views: FiguresView[];
  saved: string[];
  docker: { looks: number; starts: number; state: DockerLook["kind"]; tools: boolean; builds: number };
  compiler: ReturnType<typeof fakeCompiler>;
}

function rig(s: TempStudy, notes: NoteStore, m: ReturnType<typeof model>, over: Partial<Rig["docker"]> = {}): Rig {
  const docker = { looks: 0, starts: 0, state: "running" as DockerLook["kind"], tools: true, builds: 0, ...over };
  const cli = new DockerCli(new FakeRunner(), "docker");
  const look = (): DockerLook => ({ kind: docker.state, cli: docker.state === "running" ? cli : null });
  const views: FiguresView[] = [];
  const saved: string[] = [];
  const compiler = fakeCompiler();
  const figures = new Figures({
    db: s.db,
    notes,
    call: { query: m.query, tempRoot: s.dir },
    compiler,
    docker: {
      look: () => (docker.looks++, Promise.resolve(look())),
      // Starting a stopped Docker works, as the app's starter does.
      start: () => {
        docker.starts++;
        if (docker.state === "stopped") docker.state = "running";
        return Promise.resolve(look());
      },
    },
    toolsReference: FIGURE_TOOLS.reference,
    toolsPresent: () => Promise.resolve(docker.tools),
    getTools: (_cli, onProgress) => {
      docker.builds++;
      onProgress({ line: "#5 2.0 0 upgraded, 2 newly installed, 0 to remove and 0 not upgraded.", layersTotal: 0, layersDone: 0 });
      docker.tools = true;
      return Promise.resolve({ ok: true, alreadyThere: false });
    },
    onChange: (view) => views.push(view),
    onFigureSaved: (id) => saved.push(id),
    schedule: () => ({ cancel: () => undefined }),
  });
  return { figures, views, saved, docker, compiler };
}

test("figures that wait are drawn, looked at once, and saved beside their note", async () => {
  const { s, notes } = await library();
  try {
    // The look mends f2 and keeps f1.
    const m = model((figure) => picture(figure), (figure) => (figure === "f2" ? picture("f2 mended") : true));
    const r = rig(s, notes, m);
    assert.deepEqual(r.figures.noteFigures("cd-01").map((f) => f.state), ["waiting", "waiting"]);
    r.figures.kick();
    await r.figures.idle();

    const drawn = r.figures.noteFigures("cd-01");
    assert.deepEqual(drawn.map((f) => [f.id, f.state]), [["f1", "drawn"], ["f2", "drawn"]]);
    assert.ok(drawn[0]?.svg?.startsWith("<svg "));
    assert.deepEqual(r.saved, ["cd-01", "cd-01"]);
    assert.deepEqual(r.figures.view(), { waiting: 0, need: null, getting: null, more: false, toolsProblem: null });
    const file = notes.figuresOf("cd-01");
    assert.equal(file?.figures[0]?.drawn?.tikz, picture("f1"));
    assert.equal(file?.figures[1]?.drawn?.tikz, picture("f2 mended"), "the mended figure is the one kept");
    assert.equal(file?.figures[0]?.drawn?.by, "claude-fable-5-2");
    assert.deepEqual(m.looks.map((l) => l.pictures).sort(), [1, 1], "each look gets the figure's picture");
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM figure_work").get()?.["n"], 0);

    // The figure writer is given the note and the request, with the claim it rests on.
    const prompt = m.query.seen.find((q) => q.prompt.includes("(figure:f1) of the text") && !q.prompt.includes("You drew"))?.prompt ?? "";
    assert.ok(prompt.includes("Binary search halves a sorted range at each step.⟦c1⟧"));
    assert.match(prompt, /What the learner should notice: The kept half\./);
    assert.match(prompt, /- c1: Binary search halves a sorted range at each step\. \(worked out: 2\^3 = 8\)/);
    assert.ok(String(m.query.seen[0]?.options.systemPrompt).startsWith(FIGURE_SYSTEM));

    // Nothing waits, so another kick asks Docker nothing.
    const looksBefore = r.docker.looks + r.docker.starts;
    r.figures.kick();
    await r.figures.idle();
    assert.equal(r.docker.looks + r.docker.starts, looksBefore);
  } finally {
    s.dispose();
  }
});

test("eight figures are drawn at a time", async () => {
  const { s, notes } = await library();
  try {
    // Six notes of two figures each: twelve wait.
    for (const id of ["cd-02", "cd-03", "cd-04", "cd-05", "cd-06"]) {
      await notes.write({ draft: draft(id), by: modelWriter({ model: "test", effort: "none" }), what: `Add ${id}`, why: "A test note.", claims: { claims: [{ id: "c1", basis: { kind: "computed", detail: "2^3 = 8" }, status: "cited" }] }, figures: FIGURES });
    }
    const r = rig(s, notes, model((figure) => picture(figure)));

    // Each compile stays open until eight are open and a moment more, so a ninth drawing started beside them would be counted.
    let open = 0;
    let most = 0;
    let release = (): void => undefined;
    const eightOpen = new Promise<void>((done) => (release = done));
    const compile = r.compiler.compile;
    r.compiler.compile = async (tikz) => {
      open++;
      most = Math.max(most, open);
      if (open === 8) setTimeout(release, 50);
      await Promise.race([eightOpen, new Promise((done) => setTimeout(done, 2000))]);
      open--;
      return compile(tikz);
    };
    r.figures.kick();
    await r.figures.idle();

    assert.equal(most, 8);
    assert.equal(r.figures.view().waiting, 0);
    assert.equal(r.saved.length, 12);
  } finally {
    s.dispose();
  }
});

test("a drawing that does not compile goes back once; a second failure is kept with its reason until Draw again", async () => {
  const { s, notes } = await library();
  try {
    // f1 compiles on its second try; f2 never does, until it is drawn again.
    let mended = false;
    const m = model((figure, n) => (figure === "f1" ? (n === 1 ? picture("BAD") : picture("f1")) : mended ? picture("f2") : picture("BAD")));
    const r = rig(s, notes, m);
    r.figures.kick();
    await r.figures.idle();

    const [f1, f2] = r.figures.noteFigures("cd-01");
    assert.equal(f1?.state, "drawn");
    assert.equal(m.counts.get("f1"), 2, "the compile's error went back inside the call");
    assert.equal(f2?.state, "failed");
    assert.match(f2?.problem ?? "", /did not compile, twice/);
    assert.equal(r.figures.view().waiting, 0, "a failed figure does not wait: it is the user's to start again");
    assert.equal(m.counts.get("f2"), 2);

    // Another kick leaves a failed figure alone.
    r.figures.kick();
    await r.figures.idle();
    assert.equal(m.counts.get("f2"), 2);

    mended = true;
    r.figures.drawAgain("cd-01", "f2");
    await r.figures.idle();
    assert.equal(r.figures.noteFigures("cd-01")[1]?.state, "drawn");
  } finally {
    s.dispose();
  }
});

test("without the drawing tools nothing is drawn and the user is asked; the yes downloads them and drawing goes on", async () => {
  const { s, notes } = await library();
  try {
    const m = model((figure) => picture(figure));
    const r = rig(s, notes, m, { tools: false });
    r.figures.kick();
    await r.figures.idle();
    assert.deepEqual(r.figures.view(), { waiting: 2, need: "tools", getting: null, more: false, toolsProblem: null });
    assert.equal(m.query.seen.length, 0, "no call is made for a figure that cannot be compiled");
    assert.equal(r.docker.starts, 0);

    const after = await r.figures.getTools();
    await r.figures.idle();
    assert.equal(r.docker.builds, 1);
    assert.equal(after.getting, null);
    assert.ok(r.views.some((v) => v.getting?.total === 2), "the window is told how far the download has come");
    assert.deepEqual(r.figures.noteFigures("cd-01").map((f) => f.state), ["drawn", "drawn"]);
    assert.deepEqual(r.figures.view(), { waiting: 0, need: null, getting: null, more: false, toolsProblem: null });
  } finally {
    s.dispose();
  }
});

test("a stopped Docker is started for a figure only once the tools have been seen in it", async () => {
  const { s, notes } = await library();
  try {
    const m = model((figure) => picture(figure));
    // Never seen: the app only looks, and asks for the tools; the yes to them is what starts Docker.
    const first = rig(s, notes, m, { state: "stopped" });
    first.figures.kick();
    await first.figures.idle();
    assert.equal(first.docker.starts, 0);
    assert.equal(first.figures.view().need, "tools");

    // Seen once (a run with Docker up): from then on a stopped Docker is started.
    first.docker.state = "running";
    first.figures.kick();
    await first.figures.idle();
    assert.deepEqual(first.figures.noteFigures("cd-01").map((f) => f.state), ["drawn", "drawn"]);

    await notes.write({ draft: draft("cd-03"), by: modelWriter({ model: "test", effort: "none" }), what: "Add cd-03", why: "A test note.", figures: FIGURES });
    const later = rig(s, notes, m, { state: "stopped" });
    later.figures.kick();
    await later.figures.idle();
    assert.equal(later.docker.starts, 1);
    assert.deepEqual(later.figures.noteFigures("cd-03").map((f) => f.state), ["drawn", "drawn"]);

    // No Docker at all is said as that.
    await notes.write({ draft: draft("cd-04"), by: modelWriter({ model: "test", effort: "none" }), what: "Add cd-04", why: "A test note.", figures: FIGURES });
    const none = rig(s, notes, m, { state: "missing" });
    none.figures.kick();
    await none.figures.idle();
    assert.equal(none.figures.view().need, "docker-missing");
    assert.equal(none.figures.view().waiting, 2);
  } finally {
    s.dispose();
  }
});

test("a figure whose line a later change took out of its note is not drawn", async () => {
  const { s, notes } = await library();
  try {
    await notes.write({ draft: draft("cd-01", BODY.replace(`${MARK}\n\n`, "")), by: modelWriter({ model: "test", effort: "none" }), what: "Trim cd-01", why: "A test change.", meaningChanged: false });
    const m = model((figure) => picture(figure));
    const r = rig(s, notes, m);
    r.figures.kick();
    await r.figures.idle();
    assert.deepEqual(r.figures.noteFigures("cd-01").map((f) => [f.id, f.state]), [["f1", "waiting"], ["f2", "drawn"]]);
    assert.equal(m.counts.get("f1"), undefined);
    assert.equal(r.figures.view().waiting, 0);
  } finally {
    s.dispose();
  }
});

test("a drawn figure is drawn again with the learner's words; the drawing in view stays until the new one is saved", async () => {
  const { s, notes } = await library();
  try {
    let bad = false;
    const m = model((figure, n) => (bad ? picture("BAD") : picture(`${figure} ${n === 1 ? "first" : "second"}`)));
    const r = rig(s, notes, m);
    r.figures.kick();
    await r.figures.idle();
    const first = notes.figureSvg("cd-01", "f1");
    assert.equal(notes.figuresOf("cd-01")?.figures[0]?.drawn?.tikz, picture("f1 first"));

    // Asked: the figure waits to be drawn, and still shows its drawing.
    r.figures.redraw("cd-01", "f1", "  Make the arrows thicker.  ");
    const asked = r.figures.noteFigures("cd-01")[0];
    assert.deepEqual([asked?.state, asked?.svg === first, asked?.again], ["drawn", true, { state: "drawing" }]);
    await r.figures.idle();
    const after = r.figures.noteFigures("cd-01")[0];
    assert.deepEqual([after?.state, after?.again], ["drawn", undefined]);
    const file = notes.figuresOf("cd-01")?.figures[0];
    assert.equal(file?.drawn?.tikz, picture("f1 second"));
    assert.deepEqual(file?.asks, ["Make the arrows thicker."], "what the learner asked is kept with the figure");
    assert.equal(notes.figuresOf("cd-01")?.figures[1]?.drawn?.tikz, picture("f2 first"), "the other figure is left alone");

    // The figure writer got the learner's words, the figure's TikZ and its picture; its look got the words too.
    const [draw, look] = m.query.seen.filter((q) => q.prompt.includes("Make the arrows thicker."));
    assert.ok(draw !== undefined && look !== undefined);
    assert.match(draw.prompt, /What the learner asked of this figure:\n<learner>\nMake the arrows thicker\.\n<\/learner>/);
    assert.ok(draw.prompt.includes(`The learner has asked for this figure to be drawn again. The picture attached is the figure as the learner sees it now.\n\nIts TikZ now:\n${picture("f1 first")}`));
    assert.ok(look.prompt.startsWith("You drew this figure earlier"));

    // A second ask with no words: the earlier words still hold, and the figure writer is told to look for what is wrong.
    r.figures.redraw("cd-01", "f1", "");
    await r.figures.idle();
    const plain = m.query.seen.filter((q) => q.prompt.includes("The learner did not say what to change.")).at(-1);
    assert.ok(plain?.prompt.includes("Make the arrows thicker."));
    assert.deepEqual(notes.figuresOf("cd-01")?.figures[0]?.asks, ["Make the arrows thicker."]);

    // A new drawing that fails leaves the figure in view, says why, and keeps the words to send again.
    bad = true;
    const kept = notes.figureSvg("cd-01", "f1");
    r.figures.redraw("cd-01", "f1", "Use a table instead.");
    await r.figures.idle();
    const failed = r.figures.noteFigures("cd-01")[0];
    assert.equal(failed?.state, "drawn");
    assert.equal(failed?.svg, kept);
    assert.ok(failed?.again?.state === "failed" && failed.again.words === "Use a table instead." && /did not compile/.test(failed.again.problem));
    assert.equal(r.figures.view().waiting, 0);
    // Dismissed: the figure is as it was.
    r.figures.keep("cd-01", "f1");
    assert.equal(r.figures.noteFigures("cd-01")[0]?.again, undefined);
    assert.deepEqual(notes.figuresOf("cd-01")?.figures[0]?.asks, ["Make the arrows thicker."], "an ask that drew nothing is not kept");
  } finally {
    s.dispose();
  }
});

test("a course's instructions for its figures reach the figure writer for that course's notes only", async () => {
  const { s, notes } = await library();
  try {
    const m = model((figure) => picture(figure));
    const r = rig(s, notes, m);
    assert.equal(r.figures.courseWords("cd"), "");
    r.figures.setCourseWords("cd", "  Draw arrays as rows of boxes.  ");
    r.figures.setCourseWords("zz", "Use printed chess pieces.");
    assert.equal(r.figures.courseWords("cd"), "Draw arrays as rows of boxes.");
    r.figures.kick();
    await r.figures.idle();
    const prompts = m.query.seen.map((q) => q.prompt);
    assert.ok(prompts.length >= 4 && prompts.every((p) => p.includes("What the learner asks of every figure in this course:\n<learner>\nDraw arrays as rows of boxes.\n</learner>")));
    assert.ok(prompts.every((p) => !p.includes("chess")));

    r.figures.setCourseWords("cd", " ");
    assert.equal(r.figures.courseWords("cd"), "");
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM figure_words").get()?.["n"], 1);
  } finally {
    s.dispose();
  }
});

test("the figure writer's request names where the figure goes and leaves out a claim the note does not have", () => {
  const prompt = figurePrompt({ title: "Binary search", text: BODY, claims: [{ id: "c1", basis: { kind: "quote", source: "web-01", quote: "halves  the\nrange" }, status: "cited" }] }, { ...(FIGURES.figures[0] as FiguresFile["figures"][number]), claims: ["c1", "c7"], details: "8 items" });
  assert.match(prompt, /Where the figure goes: at the line !\[The sorted list with its middle item marked\]\(figure:f1\) of the text\./);
  assert.match(prompt, /- c1: Binary search halves a sorted range at each step\. \(a source says: "halves the range"\)/);
  assert.ok(!prompt.includes("c7"));
  assert.match(prompt, /To use exactly: 8 items/);
});
