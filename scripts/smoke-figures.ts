// Opt-in checks of the figures of notes against this computer's real Docker. Nothing here runs by itself, it starts no Docker,
// and only the part `draw` calls a model.
//
//   npm run smoke:figures -- tools
//       puts the drawing tools into Docker, as the Library's banner does after the yes, and prints how far the download is.
//   npm run smoke:figures -- compile <folder> [--keep <folder>]
//       compiles every .tex file under the folder in the sealed container and prints what each gave. A file holds one figure's
//       own text, from \begin{tikzpicture} to \end{tikzpicture}. `--keep` writes each cleaned drawing into that folder.
//   npm run smoke:figures -- probes [--keep <folder>]
//       compiles the probe figures of scripts/figure-probes the same way. Together they use every package and library a figure
//       is compiled with (src/core/figures/tex.ts), so this proves that each one works in the container, which a package's file
//       being there does not. Run it after a change to the drawing tools or to that list.
//   OTTO_STUDY_DIR=<a throwaway study folder> npm run smoke:figures -- draw [--model <id>] [--effort <level>]
//       draws every figure that waits in that study folder, with the real figure writer and the real container, and prints each
//       figure's state and the calls it took. Write the notes first (`npm run dev:course`). `--model` and `--effort` choose the
//       figure writer's model for the run; the choice stays in that study record, as a choice made in Settings does.
//       `--again <note id>/<figure id> [--words <text>]` first asks for one drawn figure to be drawn again, with the learner's
//       words; `--course-words <course code>=<text>` first sets a course's instructions for its figures.
//   OTTO_STUDY_DIR=<a throwaway study folder> npm run smoke:figures -- texts [--lesson <note id>] [--questions <note ids>]
//       [--items <Practice entry ids>] [--keep <folder>]
//       writes a lesson, Review questions and Practice problems with the real writers, each with the model its job has in that
//       study record, and draws the figures they ask for in the real container. Ids are separated by commas. An entry's waiting
//       item is withdrawn first, so a new one is written. It prints each text's lines that hold a figure, each figure's state and
//       every call it took. `--keep` writes each drawing into that folder. A writer may ask for no figure: figures are optional.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isEffort } from "../src/core/calls/models.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { spawnRunner } from "../src/core/containers/command-runner.ts";
import { dockerCliOf, findDocker, type DockerCli } from "../src/core/containers/docker.ts";
import { openStudyDb } from "../src/core/db.ts";
import { sealedCompiler } from "../src/core/figures/compile.ts";
import { FIGURE_JOB } from "../src/core/figures/draw.ts";
import { Figures } from "../src/core/figures/figures.ts";
import { keptSvg } from "../src/core/figures/kept.ts";
import { FIGURE_TOOLS, TOOLS_STARTING, figureToolsPresent, getFigureTools, toolsProgress } from "../src/core/figures/tools.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { withdrawWaiting } from "../src/core/practice/items.ts";
import { PracticeWriter } from "../src/core/practice/writer-queue.ts";
import { QuestionQueue } from "../src/core/review/queue.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import type { StudyDb } from "../src/core/db.ts";
import { figureMarks, itemFigures, lessonFigures, questionFigures, readFigures } from "../src/shared/figures.ts";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const part = args[0];

/** Docker's program when its engine is running. The checks start nothing, so a stopped Docker ends the run. */
async function runningDocker(): Promise<DockerCli> {
  const state = await findDocker(spawnRunner);
  const cli = dockerCliOf(spawnRunner, state);
  if (cli === null) {
    console.error(state.kind === "missing" ? "Docker is not installed." : "Docker is not running. Start Docker Desktop first; this check starts nothing.");
    process.exit(1);
  }
  return cli;
}

/** The same, with the drawing tools in Docker's store. */
async function dockerWithTools(): Promise<DockerCli> {
  const cli = await runningDocker();
  if (!(await figureToolsPresent(cli))) {
    console.error(`The drawing tools (${FIGURE_TOOLS.reference}) are not in Docker. Run the part "tools" first.`);
    process.exit(1);
  }
  return cli;
}

async function tools(): Promise<number> {
  const cli = await runningDocker();
  const started = Date.now();
  let progress = TOOLS_STARTING;
  let shown = "";
  const result = await getFigureTools(cli, (p) => {
    // Debian's installer says what it will download and how much room that takes: the sizes the app tells the user come from here.
    const said = /Need to get [^.]*archives\.|After this operation, [^.]*\./.exec(p.line);
    if (said !== null) console.log(said[0]);
    progress = toolsProgress(progress, p.line);
    const count = progress.phase === "installing" ? progress.installed : progress.downloaded;
    // One line for each tenth package, so a long download still shows that it moves.
    const line = progress.total === null ? progress.phase : `${progress.phase}: ${count - (count % 10)} of ${progress.total} packages`;
    if (line !== shown) console.log(line);
    shown = line;
  });
  if (!result.ok) {
    console.log(`FAILED: ${result.reason}`);
    return 1;
  }
  const size = await cli.run(["image", "inspect", FIGURE_TOOLS.reference, "--format", "{{.Size}}"]);
  const megabytes = Math.round(Number(size.stdout.trim()) / 1_000_000);
  console.log(result.alreadyThere ? `The drawing tools were already in Docker: ${megabytes} MB.` : `The drawing tools are in Docker after ${Math.round((Date.now() - started) / 1000)} s: ${megabytes} MB.`);
  return 0;
}

async function compileAll(folder: string, keep: string | undefined): Promise<number> {
  const cli = await dockerWithTools();
  const compiler = sealedCompiler(() => Promise.resolve(cli));
  const files = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tex"))
    .sort();
  if (keep !== undefined) mkdirSync(keep, { recursive: true });
  let failed = 0;
  let slowestMs = 0;
  let largestBytes = 0;
  for (const file of files) {
    const started = Date.now();
    const out = await compiler.compile(readFileSync(join(folder, file), "utf8"));
    const ms = Date.now() - started;
    slowestMs = Math.max(slowestMs, ms);
    if (out.ok) {
      largestBytes = Math.max(largestBytes, Buffer.byteLength(out.svg));
      console.log(`ok      ${file}  ${ms} ms  ${out.widthPt.toFixed(0)} x ${out.heightPt.toFixed(0)} pt  ${Math.round(Buffer.byteLength(out.svg) / 1024)} KB`);
      if (keep !== undefined) writeFileSync(join(keep, `${file.replace(/[\\/]/g, "-").replace(/\.tex$/, "")}.svg`), out.svg);
    } else {
      failed += 1;
      console.log(`FAILED  ${file}  ${ms} ms\n        ${out.problems.join("\n        ")}`);
    }
  }
  console.log(`\n${files.length - failed} of ${files.length} compiled. The slowest took ${slowestMs} ms; the largest drawing is ${Math.round(largestBytes / 1024)} KB.`);
  return failed === 0 && files.length > 0 ? 0 : 1;
}

async function draw(): Promise<number> {
  if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "") {
    console.error(`Set ${STUDY_DIR_ENV} to a throwaway study folder. This check never uses the default study folder.`);
    return 1;
  }
  const cli = await dockerWithTools();
  const db = openStudyDb();
  const model = flag("--model");
  const effort = flag("--effort") ?? "high";
  if (!isEffort(effort)) throw new Error(`no such effort: ${effort}`);
  if (model !== undefined) saveSetting(db, FIGURE_JOB, model, effort);
  const notes = await NoteStore.open(studyDirPath(), db);
  const started = Date.now();
  const stamp = (): string => `[${String(Math.round((Date.now() - started) / 1000)).padStart(5)}s]`;
  const figures = realFigures(db, notes, cli, stamp);
  // The learner's two ways to shape a figure: a course's instructions, and one drawn figure drawn again with words.
  const courseWords = flag("--course-words");
  if (courseWords !== undefined) {
    const cut = courseWords.indexOf("=");
    figures.setCourseWords(courseWords.slice(0, cut), courseWords.slice(cut + 1));
  }
  const again = flag("--again");
  if (again !== undefined) {
    const [noteId = "", figureId = ""] = again.split("/");
    figures.redraw(noteId, figureId, flag("--words") ?? "");
    console.log(`${again} is drawn again.`);
  }
  const withFigures = notes.idsWithFigures();
  const waiting = withFigures.flatMap((id) => figures.figuresOf(id)).filter((f) => f.state === "waiting").length;
  console.log(`${waiting} figure(s) wait in ${withFigures.length} note(s).`);
  figures.kick();
  await figures.idle();
  // An outage leaves a later try waiting; the check ends here and shows what stands.
  await figures.stop();

  let notDrawn = 0;
  for (const noteId of notes.idsWithFigures()) {
    for (const f of figures.figuresOf(noteId)) {
      if (f.state !== "drawn") notDrawn += 1;
      console.log(`${noteId} ${f.id}: ${f.state}${f.problem === undefined ? "" : ` (${f.problem})`}${f.again?.state === "failed" ? ` (not drawn again: ${f.again.problem})` : ""}\n    ${f.shows}`);
    }
  }
  console.log("\n== The figure writer's calls");
  for (const row of db.prepare("SELECT id, model, effort, provider, outcome, attempts, input_tokens, output_tokens, started_at, ended_at, error FROM model_calls WHERE job = ? ORDER BY id").all(FIGURE_JOB)) {
    console.log(JSON.stringify(row));
  }
  db.close();
  return notDrawn === 0 ? 0 : 1;
}

/** The figures service on the real container. It downloads nothing. */
function realFigures(db: StudyDb, notes: NoteStore, cli: DockerCli, stamp: () => string): Figures {
  const look = () => Promise.resolve({ kind: "running" as const, cli });
  return new Figures({
    db,
    notes,
    compiler: sealedCompiler(() => Promise.resolve(cli)),
    docker: { look, start: look },
    toolsReference: FIGURE_TOOLS.reference,
    toolsPresent: figureToolsPresent,
    getTools: () => Promise.resolve({ ok: false, reason: "This check downloads nothing." }),
    onFigureSaved: (owner) => console.log(stamp(), `a figure of ${owner} was saved`),
  });
}

async function texts(): Promise<number> {
  if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "") {
    console.error(`Set ${STUDY_DIR_ENV} to a throwaway study folder. This check never uses the default study folder.`);
    return 1;
  }
  const cli = await dockerWithTools();
  const db = openStudyDb();
  const studyDir = studyDirPath();
  const notes = await NoteStore.open(studyDir, db);
  const started = Date.now();
  const stamp = (): string => `[${String(Math.round((Date.now() - started) / 1000)).padStart(5)}s]`;
  const figures = realFigures(db, notes, cli, stamp);
  const keep = flag("--keep");
  if (keep !== undefined) mkdirSync(keep, { recursive: true });
  const list = (name: string): string[] => (flag(name) ?? "").split(",").map((s) => s.trim()).filter((s) => s !== "");
  let failed = 0;
  let asked = 0;

  /** Prints one written text: its lines that hold a figure, then each of its figures. */
  const show = (owner: string, what: string, text: string): void => {
    console.log(`\n== ${what} (${owner})`);
    const lines = [...figureMarks(text).map((m) => m.line), ...readFigures(text).slips.map((s) => `${s.line}  (not drawn: ${s.why})`)];
    console.log(lines.length === 0 ? "   no figure asked for" : lines.map((l) => `   ${l.trim()}`).join("\n"));
    for (const f of figures.figuresOf(owner)) {
      asked += 1;
      if (f.state !== "drawn") failed += 1;
      console.log(`   ${f.id}: ${f.state}${f.problem === undefined ? "" : ` (${f.problem})`}\n      ${f.shows}`);
      const svg = f.state === "drawn" ? keptSvg(db, owner, f.id) : null;
      if (keep !== undefined && svg !== null) writeFileSync(join(keep, `${owner.replace(":", "-")}-${f.id}.svg`), svg);
    }
  };

  const lessonNote = flag("--lesson");
  if (lessonNote !== undefined) {
    // Only the lesson asked for is written: nothing is written ahead of it.
    const lessons = new LessonService({ db, studyDir, notes, figures, ahead: () => 0, aheadInClass: () => 0 });
    console.log(stamp(), `writing a lesson on ${lessonNote}`);
    const result = await lessons.open(lessonNote);
    if (!result.ok) {
      failed += 1;
      console.log(stamp(), `FAILED: ${result.message}`);
    } else {
      // A lesson is kept first, and its figures are drawn afterwards.
      await figures.idle();
      const row = db.prepare("SELECT id, lesson FROM lessons WHERE note_id = ? ORDER BY id DESC LIMIT 1").get(lessonNote) as { id: number; lesson: string };
      show(lessonFigures(row.id), `the lesson on ${lessonNote}`, JSON.stringify(JSON.parse(row.lesson), null, 1).replaceAll("\\n", "\n"));
    }
  }

  const questionNotes = list("--questions");
  if (questionNotes.length > 0) {
    const queue = new QuestionQueue({ db, studyDir, notes, figures });
    console.log(stamp(), `writing Review questions for ${questionNotes.join(", ")}`);
    for (const outcome of await queue.writeNow(questionNotes)) {
      if (!outcome.ok) {
        failed += 1;
        console.log(stamp(), `FAILED ${outcome.noteId}: ${outcome.message}`);
        continue;
      }
      const row = db.prepare("SELECT question FROM review_questions WHERE id = ?").get(outcome.questionId) as { question: string };
      show(questionFigures(outcome.questionId), `the question on ${outcome.noteId}`, (JSON.parse(row.question) as { question: { stem: string } }).question.stem);
    }
    queue.stop();
  }

  const entries = list("--items").map(Number);
  if (entries.length > 0) {
    const writer = new PracticeWriter({ db, studyDir, notes, figures });
    for (const id of entries) withdrawWaiting(db, id, "a new item for the figures check", true);
    console.log(stamp(), `writing Practice problems for the entries ${entries.join(", ")}`);
    for (const outcome of await writer.writeNow(entries)) {
      if (!outcome.ok) {
        failed += 1;
        console.log(stamp(), `FAILED entry ${outcome.entryId}: ${outcome.message}`);
        continue;
      }
      const row = db.prepare("SELECT content FROM practice_items WHERE id = ?").get(outcome.itemId) as { content: string };
      const content = JSON.parse(row.content) as { statement: string | null; reference: string | null };
      show(itemFigures(outcome.itemId), `the problem of entry ${outcome.entryId}`, `${content.statement ?? ""}\n${content.reference ?? ""}`);
    }
    writer.stop();
  }
  await figures.stop();

  console.log("\n== The calls");
  for (const row of db.prepare("SELECT id, job, model, effort, outcome, attempts, input_tokens, output_tokens, started_at, ended_at, error FROM model_calls WHERE started_at >= ? ORDER BY id").all(new Date(started).toISOString())) {
    console.log(JSON.stringify(row));
  }
  console.log(`\n${asked} figure(s) asked for; ${failed} thing(s) failed.`);
  db.close();
  return failed === 0 ? 0 : 1;
}

let exitCode: number;
if (part === "tools") exitCode = await tools();
else if (part === "compile" && args[1] !== undefined) exitCode = await compileAll(args[1], flag("--keep"));
else if (part === "probes") exitCode = await compileAll(join(import.meta.dirname, "figure-probes"), flag("--keep"));
else if (part === "draw") exitCode = await draw();
else if (part === "texts") exitCode = await texts();
else {
  console.error('Name a part: "tools", "compile <folder>", "probes", "draw" or "texts". The head of this file says what each does.');
  exitCode = 1;
}
process.exit(exitCode);
