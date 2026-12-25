// What the window shows of Practice (PD-36): each course's Practice stage on its card, the yes page, the settings panel and the
// ladders, section by section. Everything is read from the saved state.
import type { StudyDb } from "../db.ts";
import { getFind } from "../containers/finder-state.ts";
import { learnerContext } from "../learner.ts";
import { conceptPlaces } from "../librarian/sections.ts";
import {
  WORKSPACE_LABEL,
  type CapstoneYesView,
  type EntryLadderView,
  type EntryStartView,
  type ItemSpec,
  type PracticeFileView,
  type PracticeStage,
  type PracticeView,
  type PracticeYesView,
  type SectionLaddersView,
  type SectionStatus,
  type SkillYesView,
  type SourceView,
  type SubjectPracticeView,
} from "../../shared/practice.ts";
import { fileSourcesOf, unfinishedFiles, whereInFile } from "./files-store.ts";
import { presetOf, presetRecipes, PLANNED } from "./presets.ts";
import { failedWords, recipeFor, tickedUrls } from "./planner.ts";
import { effectiveStart, ladderStarts, suggestedStart } from "./start.ts";
import { recipeShort, recipeText } from "./step2.ts";
import { suggestStatus } from "./suggest.ts";
import {
  courseConcepts,
  activeLadders,
  allowedFor,
  applyConcepts,
  bankOf,
  entriesOf,
  getPlan,
  getSettings,
  hostOf,
  normalizeUrl,
  practiceWanted,
  problemKeys,
  sectionRuns,
  sourcesOf,
  type BankRow,
  type EntryRow,
  type PracticePlanRow,
} from "./store.ts";

/** What the view needs to know of a running planner: which subjects' plans are being refined now. */
export interface PlannerState {
  refining(subject: string): boolean;
}

/** One plain sentence for an item of a rung. */
export function itemText(item: ItemSpec, bank: ReadonlyMap<string, BankRow>): string {
  const what =
    item.origin === "bank"
      ? `${bank.get(item.bank ?? "")?.title ?? item.bank ?? "A problem of the bank"} (a problem of the bank)`
      : item.origin === "outside"
        ? `${item.name ?? "An outside problem"} on ${hostOf(item.url ?? "") ?? "an outside site"}`
        : `Written by the app: ${(item.like ?? "").trimEnd().replace(/\.+$/, "")}`;
  return `${what}. ${WORKSPACE_LABEL[item.workspace][0]?.toUpperCase()}${WORKSPACE_LABEL[item.workspace].slice(1)}. It needs this insight: ${item.insight}`;
}

function yesView(db: StudyDb, subject: string, plan: PracticePlanRow): PracticeYesView | null {
  const answer = plan.plan;
  if (answer === null) return null;
  const { allowed, ready } = allowedFor(db, subject);
  const ticked = tickedUrls(answer, plan.edits);
  const keep = answer.sources.filter((s) => ticked.has(normalizeUrl(s.url) ?? s.url));
  const presets = presetRecipes(allowed, keep);
  const concepts = new Map(applyConcepts(db, subject).map((c) => [c.key, c]));
  const skills: SkillYesView[] = [];
  for (const c of concepts.values()) {
    const recipe = recipeFor(answer, plan.edits, c.key);
    if (recipe === null) continue;
    const edited = plan.edits.recipes[c.key] !== undefined;
    // The planner's own recipe, as it would be used now: without the sites the user unticked.
    const own = recipeFor(answer, { ...plan.edits, recipes: {} }, c.key) ?? recipe;
    const task = answer.recipes.find((p) => p.concept === c.key)?.task;
    skills.push({
      key: c.key, title: task && task !== c.title ? `${c.title} · ${task}` : c.title, section: c.section,
      recipe, recipeText: recipeText(recipe), planned: recipeShort(own), presetId: edited ? presetOf(recipe, presets) : PLANNED, edited,
    });
  }
  const sources: SourceView[] = answer.sources.map((s) => ({ ...s, ticked: ticked.has(normalizeUrl(s.url) ?? s.url) }));
  // The course's depths may have changed since the planner answered: a big problem none of whose ideas is at Apply any more is not offered.
  const titles = new Map(courseConcepts(db, subject).map((c) => [c.key, c.title]));
  const capstones: CapstoneYesView[] = answer.capstones.filter((c) => c.needs.some((k) => concepts.has(k))).map((c) => ({
    key: c.key,
    title: c.title,
    needs: c.needs.map((k) => titles.get(k) ?? k),
    recipeText: recipeText(c.recipe),
    way: recipeShort(c.recipe),
    why: c.why,
    dropped: plan.edits.capstonesDropped.includes(c.key),
  }));
  const needsTools = [...skills.map((s) => s.recipe), ...answer.capstones.map((c) => c.recipe)].some((r) => r.workspaces.includes("code_box") && r.codeLanguage !== null && !ready.includes(r.codeLanguage));
  return {
    paragraph: answer.paragraph,
    sources,
    skills,
    capstones,
    noCapstones: answer.noCapstones,
    presets: presets.map((p) => ({ id: p.id, label: p.label })),
    toolsNote: needsTools ? "Some skills use the code box, and its checking tools are not downloaded yet. Download them in the course's settings (the three dots beside the course in the Library) for the code box to work." : null,
  };
}

/**
 * Where an entry starts, while the user can still choose it: an untouched entry whose ladder has a rung to skip. A skill studied before
 * that the planner gave no reason for (one planned before starts were suggested) says the mark is why.
 */
function startView(starts: ReturnType<typeof ladderStarts>, entry: EntryRow, top: number): EntryStartView | null {
  if (top < 2 || entry.kind === "rehearsal" || entry.phase === "mastered" || starts.touched.has(entry.id)) return null;
  const studied = entry.kind === "skill" && starts.studied.has(entry.id);
  const suggested = suggestedStart(entry, top, studied);
  const planned = entry.startReason?.trim() ?? "";
  const raisedByMark = studied && suggested > 1 && (planned === "" || (entry.startPlanned ?? 1) < suggested);
  const reason = raisedByMark ? "You marked it as studied before, so it starts partway up." : planned;
  return { rung: effectiveStart(entry, top, studied), suggested, reason };
}

function laddersView(db: StudyDb, subject: string, entries: EntryRow[], problems: BankRow[], ladders: ReturnType<typeof activeLadders>, starts: ReturnType<typeof ladderStarts>): SectionLaddersView[] {
  const bank = new Map(problems.map((b) => [b.key, b]));
  const bySection = new Map<string, { position: number; entries: EntryLadderView[]; lacking: number }>();
  for (const e of entries) {
    if (e.kind === "rehearsal") continue;
    const rungs = ladders.get(e.id) ?? [];
    const section = e.section ?? "";
    const group = bySection.get(section) ?? { position: e.position, entries: [], lacking: 0 };
    group.entries.push({
      key: e.key,
      target: e.target,
      title: e.title,
      kind: e.kind,
      recipeText: e.recipe === null ? "Its way of practising is not set yet." : recipeText(e.recipe),
      // The notice says the app proposed a way only once it has: a concept added later has none until its section is planned.
      recipeProposed: e.recipeNotice && e.recipe !== null,
      rungs: rungs.length === 0 ? null : rungs.map((r) => ({ number: r.number, kind: r.kind, items: r.items.map((i) => itemText(i, bank)) })),
      start: startView(starts, e, rungs.length),
    });
    if (rungs.length < (e.target ?? 1)) group.lacking += 1;
    bySection.set(section, group);
  }
  const runs = new Map(sectionRuns(db, subject).map((r) => [r.section, r]));
  return [...bySection.entries()]
    .sort((a, b) => a[1].position - b[1].position)
    .map(([section, g]): SectionLaddersView => {
      const run = runs.get(section) ?? null;
      const status: SectionStatus = run !== null && run.status !== "planned" ? run.status : g.lacking === 0 ? "planned" : "not_planned";
      return { section, status, note: run === null || run.status === "planned" ? null : run.note, entries: g.entries };
    });
}

/** A subject's practice files with the problems read from each (PD-14), for the settings and the yes page. */
function filesView(files: ReturnType<typeof fileSourcesOf>, bank: BankRow[], titles: Map<string, string>, plan: PracticePlanRow | null): PracticeFileView[] {
  const byFile = new Map<number, BankRow[]>();
  for (const b of bank) {
    if (b.origin !== "file" || b.sourceId === null) continue;
    const rows = byFile.get(b.sourceId) ?? [];
    rows.push(b);
    byFile.set(b.sourceId, rows);
  }
  return files.map((f) => ({
    id: f.id,
    name: f.fileName,
    title: f.title,
    status: f.status,
    note: f.note,
    offers: f.offers,
    ticked: f.ticked,
    problems: (byFile.get(f.id) ?? []).map((b) => ({
      key: b.key,
      title: b.title,
      where: whereInFile(b.fileRef),
      skills: problemKeys(b).map((k) => titles.get(k) ?? k),
      difficulty: b.difficulty,
      hasSolution: b.solution !== null,
      needsFigure: b.needsFigure,
      figureKept: b.figureFile !== null,
    })),
    // The plan read the bank when it started, so a file read after that is not in it.
    afterPlan: plan !== null && plan.status !== "none" && f.readAt !== null && f.readAt > plan.startedAt,
  }));
}

/** Every subject's Practice, for the Library's courses and their settings. */
export function practiceView(db: StudyDb, planner?: PlannerState): PracticeView {
  const learner = learnerContext(db);
  const reading = new Set(unfinishedFiles(db).map((f) => f.subject));
  const ladders = activeLadders(db);
  const starts = ladderStarts(db);
  const subjects = (learner?.subjects ?? []).map((s): SubjectPracticeView => {
    const course = db.prepare("SELECT status FROM course_plans WHERE subject_code = ?").get(s.code);
    const concepts = conceptPlaces(db, s.code).filter((c) => c.status !== "dropped");
    const skills = concepts.filter((c) => c.depth === "Apply").length;
    // "Nothing to practise" was true when it was recorded; a course that has a skill since (a refine added one) has no plan yet.
    const stored = getPlan(db, s.code);
    const plan = stored?.status === "none" && skills > 0 ? null : stored;
    const settings = getSettings(db, s.code);
    const { allowed } = allowedFor(db, s.code);
    const sources = sourcesOf(db, s.code);
    const links = sources.filter((x) => x.origin === "user");
    const refining = planner?.refining(s.code) === true;
    const wanted = practiceWanted(db, s.code);
    const approved = course?.status === "approved";
    let stage: PracticeStage;
    if (!approved) stage = "idle";
    else if (plan === null) {
      if (skills === 0) stage = "none";
      else if (!wanted) stage = "off";
      // Practice is planned after the tool finder, and after the course's files that hold problems are read.
      else if (getFind(db, s.code)?.status === "finding" || reading.has(s.code)) stage = "waiting";
      else stage = "offer";
    } else stage = plan.status;
    // The plan read the settings when it started, so a change made later (even while it was being made) is not in it.
    const changed = plan !== null && plan.status !== "none" && settings.updatedAt !== null && settings.updatedAt > plan.startedAt;
    const entries = plan === null ? [] : entriesOf(db, s.code);
    const files = fileSourcesOf(db, s.code);
    const bank = entries.length > 0 || files.length > 0 ? bankOf(db, s.code) : [];
    return {
      subject: s.code,
      stage,
      note: refining ? null : plan?.note ?? null,
      settings: {
        on: wanted,
        outsideSites: settings.outsideSites,
        codeBox: settings.codeBox,
        paper: settings.paper,
        microphone: settings.microphone,
        words: settings.words,
        links: links.map((l) => ({ id: l.id, url: l.url, line: l.line, canRead: l.canRead ?? "unknown" })),
        // Before the course's yes nobody has looked for checking tools, so nothing is wrong with the code box yet.
        codeBoxProblem: approved && settings.codeBox && allowed.languages.length === 0 ? "This course has no checking container yet, so the code box cannot be used. Checking code answers, in the course's settings, can add one." : null,
        changed,
        suggesting: suggestStatus(db, s.code) === "working",
      },
      presets: presetRecipes(allowed, sources.filter((x) => x.ticked)).map((p) => ({ id: p.id, label: p.label })),
      yes: plan !== null && plan.status === "ready" ? yesView(db, s.code, plan) : null,
      sections: laddersView(db, s.code, entries, bank, ladders, starts),
      refining,
      refineFailed: plan === null || refining ? null : failedWords(plan),
      files: filesView(files, bank, new Map(concepts.map((c) => [c.key, c.title])), plan),
    };
  });
  return { subjects };
}
