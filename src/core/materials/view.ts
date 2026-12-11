// What a course's Materials page shows (milestone 5b, step 4): the user's own files with what each is used for and what it gave,
// the web pages the app saved for the course's notes, and the sites and links Practice finds problems on. Nothing here calls a
// model or changes anything.
import type { StudyDb } from "../db.ts";
import { learnerContext } from "../learner.ts";
import { conceptRows, planRow } from "../librarian/state.ts";
import type { NoteStore } from "../notes/store.ts";
import { fileSourcesOf, keptSolutions, whereInFile } from "../practice/files-store.ts";
import { bankOf, practiceWanted, sourcesOf } from "../practice/store.ts";
import { removalProblem } from "../sources/remove.ts";
import type { SourceStore } from "../sources/store.ts";
import { describeInboxState, isUnfinished, type InboxItem } from "../../shared/inbox.ts";
import { mayRead, type MaterialFile, type MaterialNeeds, type MaterialsView, type ProblemRead, type SolutionAsk } from "../../shared/materials.ts";
import { intakesOf } from "./intakes.ts";
import { isUnsorted, materialRows, usesInForce } from "./uses.ts";

export interface MaterialsViewDeps {
  db: StudyDb;
  sources: SourceStore;
  notes: NoteStore;
  /** The files being taken in now, for every course. */
  taking: () => InboxItem[];
  /** True while a call is sorting this file, or any file of the course when no file is named. */
  sorting: (subject: string, sourceId?: string) => boolean;
  sortProblem: (subject: string) => string | null;
  /** For a long file being read for problems: the part being read and how many there are. */
  partOf: (practiceRow: number) => { at: number; of: number } | null;
}

/** How many of a course's written notes cite each saved source, by source id. */
export function citingCounts(db: StudyDb, notes: NoteStore, subject: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const concept of conceptRows(db, subject)) {
    // Only a note that is written has sources: "done" is this course's own, "existing" one another course wrote.
    if (concept.status !== "done" && concept.status !== "existing") continue;
    for (const source of notes.read(concept.noteId)?.sources ?? []) counts.set(source.id, (counts.get(source.id) ?? 0) + 1);
  }
  return counts;
}

/**
 * What a course's materials wait for, for the course's banners. `sorting` says whether a call is sorting the course's files now
 * and why the last one did not work out; without it nothing is being sorted.
 */
export function materialNeeds(db: StudyDb, sources: SourceStore, subject: string, sorting?: Pick<MaterialsViewDeps, "sorting" | "sortProblem">): MaterialNeeds {
  const rows = materialRows(db, subject);
  const files = sources.forSubject(subject).filter((r) => r.kind === "yours");
  const keys = new Set(bankOf(db, subject).map((b) => b.key));
  const running = sorting?.sorting(subject) ?? false;
  return {
    copies: files.filter((r) => (rows.get(r.id)?.copyOf ?? null) !== null).length,
    solutions: keptSolutions(db, subject, "ask").filter((k) => k.bankKey !== null && keys.has(k.bankKey)).length,
    failedFiles: intakesOf(db, subject).reduce((n, i) => n + (i.refused.length > 0 ? i.refused.length : i.notes.length > 0 ? 1 : 0), 0),
    failedReads: fileSourcesOf(db, subject).filter((f) => f.status === "failed").length,
    unsorted: running ? 0 : files.filter((r) => isUnsorted(rows.get(r.id) ?? null) && (rows.get(r.id)?.copyOf ?? null) === null).length,
    sortProblem: sorting?.sortProblem(subject) ?? null,
  };
}

/** A course's materials; null when there is no such course. */
export function materialsView(deps: MaterialsViewDeps, subject: string): MaterialsView | null {
  const { db, sources } = deps;
  const info = learnerContext(db)?.subjects.find((s) => s.code === subject);
  if (info === undefined) return null;
  const records = sources.forSubject(subject);
  const rows = materialRows(db, subject);
  const cited = citingCounts(db, deps.notes, subject);
  const bank = bankOf(db, subject);
  const practice = new Map(fileSourcesOf(db, subject).map((f) => [f.fileId, f]));
  const intakes = intakesOf(db, subject);
  const confirmed = planRow(db, subject)?.status === "approved";
  const practised = practiceWanted(db, subject);
  const byId = new Map(records.map((r) => [r.id, r]));
  // A file is listed under the newest zip or folder it came in.
  const intakeOf = new Map<string, number>();
  for (const intake of intakes) if (intake.what !== "file") for (const id of intake.sources) intakeOf.set(id, intake.id);

  const files: MaterialFile[] = records
    .filter((r) => r.kind === "yours")
    .map((r) => {
      const row = rows.get(r.id) ?? null;
      const uses = [...usesInForce(row)];
      const file = practice.get(r.id);
      let read: ProblemRead | null = null;
      if (mayRead(uses, "problems") && r.unread !== true) {
        if (file === undefined) read = !confirmed ? { state: "after-yes" } : practised ? { state: "waiting" } : { state: "off" };
        else if (file.status === "reading") read = { state: "reading", part: deps.partOf(file.id) };
        else if (file.status === "failed") read = { state: "failed", reason: file.note ?? "Reading this file did not work out." };
        else read = { state: file.status };
      }
      const older = row?.copyOf == null ? undefined : byId.get(row.copyOf);
      return {
        id: r.id,
        name: r.fileName ?? r.title,
        path: r.path ?? null,
        kind: row?.kind ?? "",
        uses,
        sortedBy: row?.sortedBy ?? null,
        unread: r.unread === true,
        notes: cited.get(r.id) ?? 0,
        problems: file === undefined ? 0 : bank.filter((b) => b.origin === "file" && b.sourceId === file.id).length,
        read,
        practiceRow: file?.id ?? null,
        copyOf: older === undefined ? null : { id: older.id, name: older.fileName ?? older.title, takenAt: older.takenAt },
        replacedBy: row?.replacedBy == null ? null : (byId.get(row.replacedBy)?.fileName ?? byId.get(row.replacedBy)?.title ?? row.replacedBy),
        sorting: deps.sorting(subject, r.id),
        removable: removalProblem(db, sources, subject, r.id) === null,
        intake: intakeOf.get(r.id) ?? null,
        takenAt: r.takenAt,
      };
    });

  const solutionAsks: SolutionAsk[] = keptSolutions(db, subject, "ask").flatMap((k) => {
    const problem = bank.find((b) => b.key === k.bankKey);
    if (problem === undefined) return [];
    const from = [...practice.values()].find((f) => f.id === k.sourceId);
    return [{ id: k.id, fromFile: from?.fileName ?? "a file of solutions", label: k.label, solution: k.solution, problem: { title: problem.title, where: whereInFile(problem.fileRef), statement: problem.statement ?? "" } }];
  });

  return {
    subject,
    name: info.name,
    files,
    intakes: intakes.map((i) => ({ id: i.id, name: i.name, what: i.what, taken: i.taken, already: i.already, failed: i.refused, leftOut: i.skipped, notes: i.notes, canRetry: i.path !== null, at: i.at })),
    taking: deps
      .taking()
      .filter((i) => i.subject === subject && isUnfinished(i.state))
      .map((i) => ({ id: i.id, name: i.path ?? i.name, state: describeInboxState(i.state) })),
    pages: records.filter((r) => r.kind === "web").map((r) => ({ id: r.id, title: r.title, short: r.short, url: r.url, notes: cited.get(r.id) ?? 0 })),
    sites: sourcesOf(db, subject).map((s) => ({ id: s.id, title: s.title === "" ? s.url : s.title, url: s.url, yours: s.origin === "user", problems: bank.filter((b) => b.origin !== "file" && b.sourceId === s.id).length })),
    sorting: deps.sorting(subject),
    sortProblem: deps.sortProblem(subject),
    solutionAsks,
  };
}
