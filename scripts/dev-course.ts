// A development run of the Librarian without the window: first run, course plan, the
// yes, then the notes, with the real models. It prints what happens and the token use
// of each call. It needs OTTO_STUDY_DIR (and so never touches the real study folder by
// accident), and OTTO_DEV_PLAN_SIZE to make the plan small.
//
//   OTTO_STUDY_DIR=C:\temp\otto-e2e OTTO_DEV_PLAN_SIZE=3 npm run dev:course -- --subject="Statistics:taught"
//   Arguments:
//   --subject=Name:taught or --subject=Name:course, once for each subject (a name with no
//     mode is taught; with no --subject the run has one taught subject, "Sample subject");
//   --goal=text, once for each goal, and --about=text;
//   the codes of the subjects to plan (made from the names as the first run makes them, such
//     as "sd" for "System design"), --stop-at-plan to stop before the yes, and
//   --retry-failed to send every note that is not ready back for another try.
//
// For the imported course (M27), mode "course": --pages="Name:a.md,b.md" gives a subject
// (by its name) those files as its own sources before the first run;
// --codex=course_planner,note_writer sets those jobs to Codex Terra at high effort before the run
// (the choice stays in the study record, as a choice made in Settings does);
// --tick=key,key ticks those recommended additions at the yes (the others are left out);
// --teach=key,key ticks those "Not sure: teach these?" passages (--teach=all ticks every one; the others are left out);
// --approve=sd gives the yes only to those subjects, and --keep=key,key drops every other
// concept at the yes, so that a run writes only a few notes.
//
// Refining (M28.1): --refine="sd|words|file.md,file2.md" refines that subject's plan once it is ready,
// before the yes (the words and the files are both optional; the files are taken as files dropped on the
// Refine area), and prints the plan before and after with the marks and the planner's line. --refine can be
// given several times, each refine starting from the plan the last left. --refine-after="sd|words|files" does
// the same after the yes and the writing (only new concepts, shown for their yes), and --approve-more gives
// that yes.
import { mkdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { openStudyDb } from "../src/core/db.ts";
import { completeFirstRun, firstRunDone } from "../src/core/learner.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { Librarian } from "../src/core/librarian/librarian.ts";
import { devPlanSize } from "../src/core/librarian/planner.ts";
import { markGapFiles } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { COURSE_MODES, type CourseMode, type NewSubject } from "../src/shared/first-run.ts";
import { subjectCodeFor } from "../src/shared/subject-codes.ts";

if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "") {
  console.error(`Set ${STUDY_DIR_ENV} to a temporary folder. This script never uses the default study folder.`);
  process.exit(1);
}
const args = process.argv.slice(2);
const stopAtPlan = args.includes("--stop-at-plan");
const retryFailed = args.includes("--retry-failed");
const only = args.filter((a) => !a.startsWith("--"));
const option = (name: string): string[] => args.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));
/** The subjects of the run, from --subject=Name:mode; their codes are made from their names, as the first run does. */
const subjects: NewSubject[] = [];
for (const spec of option("subject").length === 0 ? ["Sample subject:taught"] : option("subject")) {
  const colon = spec.lastIndexOf(":");
  const hasMode = colon > 0 && (COURSE_MODES as readonly string[]).includes(spec.slice(colon + 1));
  const name = hasMode ? spec.slice(0, colon) : spec;
  subjects.push({ code: subjectCodeFor(name, subjects.map((x) => x.code)), name, mode: hasMode ? (spec.slice(colon + 1) as CourseMode) : "taught" });
}
const goals = option("goal").length === 0 ? ["Learn the basics of the subject"] : option("goal");
const aboutMe = option("about")[0] ?? "";
const ticked = new Set(option("tick").flatMap((v) => v.split(",")));
const teach = new Set(option("teach").flatMap((v) => v.split(",")));
const approveOnly =new Set(option("approve"));
const keep = new Set(option("keep").flatMap((v) => v.split(",")));

const studyDir = studyDirPath();
mkdirSync(studyDir, { recursive: true });
const db = openStudyDb();
for (const job of option("codex").flatMap((v) => v.split(","))) saveSetting(db, job, "gpt-6.1-terra", "high");
const notes = await NoteStore.open(studyDir, db);
const sources = new SourceStore(studyDir);
if (!firstRunDone(db)) {
  // Pages the user would drop at the first run are taken before the yes, as the inbox does.
  for (const spec of option("pages")) {
    const wanted = spec.slice(0, spec.indexOf(":"));
    const code = subjects.find((x) => x.name.toLowerCase() === wanted.toLowerCase() || x.code === wanted)?.code;
    if (code === undefined) throw new Error(`--pages names "${wanted}", which is not one of the subjects`);
    const files = spec.slice(spec.indexOf(":") + 1);
    for (const path of files.split(",")) {
      const taken = await takeFile(sources, code, basename(path), new Uint8Array(readFileSync(path)));
      console.log(`took ${path} as ${taken.record.id} for ${code}`);
    }
  }
  completeFirstRun(db, { background: { known: aboutMe, style: "", toward: "" }, goals: goals.map((name) => ({ name, dueDate: "" })), subjects });
  if (only.length > 0) db.prepare(`DELETE FROM course_plans WHERE subject_code NOT IN (${only.map(() => "?").join(",")})`).run(...only);
}

const started = Date.now();
const stamp = (): string => `[${String(Math.round((Date.now() - started) / 1000)).padStart(5)}s]`;
let last = "";
const librarian = new Librarian({
  db,
  notes,
  sources,
  ...(devPlanSize(process.env["OTTO_DEV_PLAN_SIZE"]) === undefined ? {} : { planSize: devPlanSize(process.env["OTTO_DEV_PLAN_SIZE"])! }),
  onChange: () => {
    const view = coursesView(db, sources);
    const line = view.subjects
      .map((s) => `${s.code}:${s.stage}${s.queue.length === 0 ? "" : ` (${s.queue.map((q) => `${q.noteId} ${q.status}`).join(", ")})`}`)
      .join("  ");
    if (line !== last) console.log(stamp(), line);
    last = line;
  },
  onNoteCommitted: (id) => console.log(stamp(), `committed ${id}`),
});

/** Prints each subject's plan or progress, with the marks of the latest refine. */
function showCourses(): void {
  for (const s of coursesView(db, sources).subjects) {
    console.log(`\n== ${s.name}: ${s.stage}${s.note === null ? "" : ` (${s.note})`}`);
    if (s.summary !== null) console.log(s.summary);
    if (s.refined !== null) console.log(`  [refine] ${s.refined.summary}${s.refined.dropped.length === 0 ? "" : `\n  [refine] dropped: ${s.refined.dropped.join(", ")}`}`);
    for (const line of s.repairs ?? []) console.log(`  [repaired] ${line}`);
    for (const sec of s.sections) {
      console.log(`  ${sec.title}`);
      for (const c of sec.concepts) {
        const after = c.prerequisites.length === 0 ? "" : ` (after ${c.prerequisites.join(", ")})`;
        const from = c.fromPages.length === 0 ? "" : ` from: ${c.fromPages.join("; ")}`;
        const mark = `${c.mark === null ? "" : ` <${c.mark.toUpperCase()}>`}${c.fixed ? " <FIXED>" : ""}`;
        console.log(`    - ${c.key} [${c.depth}] ${c.title}${mark}${c.dropped ? " (dropped)" : ""}${after}${from}\n        ${c.depthReason}`);
      }
    }
    if (s.additions.length > 0) console.log("  Recommended additions");
    for (const a of s.additions) console.log(`    - ${a.key} [${a.depth}] ${a.title}${a.mark === null ? "" : ` <${a.mark.toUpperCase()}>`}\n        reason: ${a.reason}`);
    if (s.unsure.length > 0) console.log("  Not sure: teach these?");
    for (const u of s.unsure) console.log(`    - ${u.key} (${u.file}, for ${u.concept ?? "no concept"}): ${u.summary}\n        reason: ${u.reason}`);
    // The padding the planner left out silently is in the stored plan, not in the window's view.
    const stored = db.prepare("SELECT plan FROM course_plans WHERE subject_code = ?").get(s.code) as { plan: string | null } | undefined;
    const padding = (JSON.parse(stored?.plan ?? "{}") as { padding?: { source: string; startsWith: string; about: string }[] }).padding ?? [];
    if (padding.length > 0) console.log("  Left out as padding");
    for (const p of padding) console.log(`    - ${p.source} "${p.startsWith}": ${p.about}`);
    if (s.more !== null) {
      console.log(`  -- Plan for later concepts: ${s.more.stage}${s.more.note === null ? "" : ` (${s.more.note})`}${s.more.text === "" ? "" : ` (refine: "${s.more.text}")`}`);
      if (s.more.summary !== null) console.log(`  ${s.more.summary}`);
      for (const sec of s.more.sections) for (const c of sec.concepts) console.log(`    - ${c.key} [${c.depth}] ${c.title}${c.prerequisites.length === 0 ? "" : ` (after ${c.prerequisites.join(", ")})`}${c.fromPages.length === 0 ? "" : ` from: ${c.fromPages.join("; ")}`}`);
      for (const a of s.more.additions) console.log(`    - addition ${a.key} [${a.depth}] ${a.title}`);
    }
  }
}

/** "sd|words|a.md,b.md" as a subject code (or name), the user's words and the files they drop on the Refine area. */
function refineSpec(spec: string): { code: string; words: string; files: string[] } {
  const [who = "", words = "", files = ""] = spec.split("|");
  const code = subjects.find((x) => x.code === who || x.name.toLowerCase() === who.toLowerCase())?.code ?? who;
  return { code, words, files: files.split(",").filter((f) => f !== "") };
}

/** Does one refine as the window would: files dropped on the Refine area, then the button. Waits for the work and prints the result. */
async function doRefine(spec: string, part: "course" | "more" = "course"): Promise<void> {
  const { code, words, files } = refineSpec(spec);
  for (const path of files) {
    const taken = await takeFile(sources, code, basename(path), new Uint8Array(readFileSync(path)));
    // What the app does for a file that only fills gaps: it is picked for the next refine.
    markGapFiles(db, code, [taken.record.id]);
    librarian.pickForRefine(code, [taken.record.id]);
    console.log(`took ${path} as ${taken.record.id} for ${code}, waiting on the Refine area`);
  }
  console.log(`\n>>> Refine ${code} (${part}): "${words}" + ${files.length} file(s)`);
  const started = librarian.refine(code, part, words);
  console.log(JSON.stringify(started));
  if (!started.ok) return;
  await librarian.idle();
}

librarian.start();
if (retryFailed) for (const s of coursesView(db, sources).subjects) for (const q of s.queue) if (q.status === "failed") librarian.retryNote(s.code, q.key);
await librarian.idle();
showCourses();
for (const spec of option("refine")) {
  await doRefine(spec);
  showCourses();
}
if (!stopAtPlan) {
  for (const s of coursesView(db, sources).subjects) {
    if (s.stage !== "ready" || (approveOnly.size > 0 && !approveOnly.has(s.code))) continue;
    if (keep.size > 0) for (const c of s.sections.flatMap((sec) => sec.concepts)) if (!keep.has(c.key)) librarian.setDropped(s.code, c.key, true);
    for (const a of s.additions) if (ticked.has(a.key)) librarian.setAdded(s.code, a.key, true);
    for (const u of s.unsure) if (teach.has("all") || teach.has(u.key)) librarian.setUnsureTicked(s.code, u.key, true);
    librarian.approve(s.code);
  }
  await librarian.idle();
}
// After the yes and the writing: a refine only adds, and its new concepts wait for a yes of their own.
for (const spec of option("refine-after")) {
  await doRefine(spec);
  showCourses();
  if (args.includes("--approve-more")) {
    for (const s of coursesView(db, sources).subjects) if (s.more?.stage === "ready") librarian.approve(s.code, "more");
    await librarian.idle();
    showCourses();
  }
}

console.log("\n== Model calls");
const calls = db
  .prepare("SELECT id, job, model, outcome, attempts, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, started_at, ended_at FROM model_calls ORDER BY id")
  .all() as { id: number; job: string; model: string; outcome: string; attempts: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; started_at: string; ended_at: string }[];
for (const c of calls) {
  const seconds = Math.round((Date.parse(c.ended_at) - Date.parse(c.started_at)) / 1000);
  console.log(`#${c.id} ${c.job} ${c.model} ${c.outcome} tries=${c.attempts} ${seconds}s in=${c.input_tokens} out=${c.output_tokens} cacheRead=${c.cache_read_tokens} cacheWrite=${c.cache_write_tokens}`);
}
console.log("\n== Course state");
console.log(JSON.stringify(coursesView(db, sources), null, 2));
console.log(`\nStudy folder: ${studyDir}`);
librarian.stop();
db.close();
