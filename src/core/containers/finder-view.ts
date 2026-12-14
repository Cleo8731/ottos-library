// What each approved course's card shows of its tools (RD-61), built from the study record and from what the
// finder is doing right now.
import type { StudyDb } from "../db.ts";
import { planRows } from "../librarian/state.ts";
import type { DockerStatus } from "../../shared/checking.ts";
import type { LibraryRequestView, PickView, SubjectToolsView, ToolContainerView, ToolsStage, ToolsView } from "../../shared/finder.ts";
import type { TermLine } from "../../shared/terminal.ts";
import { getFind, offerDismissed, requestsOf, totalDownloadBytes, type FindRow, type FinderPick } from "./finder-state.ts";
import { indexName, languageById, normalizeLibraryName, requireLanguage, LANGUAGES } from "./languages.ts";
import { getContainer } from "./store.ts";

/** What the view needs of the finder: the work that is running now, which the study record does not hold. */
export interface FinderActivity {
  logOf(subject: string): TermLine[] | null;
  addingOf(id: number): boolean;
}

/** A language's plain name; an id the table does not have (a record from a newer version) is shown as it is. */
export const languageName = (id: string): string => languageById(id)?.name ?? id;

function pickView(pick: FinderPick): PickView {
  return {
    summary: pick.summary,
    languages: pick.languages.map((l) => ({
      language: l.language,
      name: languageName(l.language),
      indexName: languageById(l.language) === null ? null : indexName(requireLanguage(l.language)),
      base: { ...l.base },
      libraries: l.libraries.map((x) => ({ ...x })),
      ticked: l.ticked,
    })),
    notFound: pick.notFound.map((n) => ({ name: n.name, kind: n.kind })),
    totalBytes: totalDownloadBytes(pick),
  };
}

function stageOf(row: FindRow | null, dismissed: boolean): ToolsStage {
  if (row === null) return dismissed ? "idle" : "offer";
  return row.status === "picked" ? "pick" : row.status;
}

function containerViews(db: StudyDb, row: FindRow | null): ToolContainerView[] {
  const views: ToolContainerView[] = [];
  // In the table's order, so the card reads the same each time.
  for (const language of LANGUAGES) {
    const reference = row?.references[language.id];
    const record = reference === undefined ? null : getContainer(db, reference);
    if (record === null || record.recipe === null) continue;
    views.push({ language: language.id, languageName: language.name, base: record.recipe.base, libraries: record.recipe.libraries.map((l) => ({ ...l })), sizeBytes: record.sizeBytes });
  }
  return views;
}

/** The tools of one approved course. */
export function subjectTools(db: StudyDb, activity: FinderActivity, subject: string): SubjectToolsView {
  const row = getFind(db, subject);
  const stage = stageOf(row, offerDismissed(db, subject));
  const containers = containerViews(db, row);
  // A requested library already in its language's container is not shown: it was added, or the new container has it.
  const have = new Set(containers.flatMap((c) => c.libraries.map((l) => `${c.language}:${normalizeLibraryName(requireLanguage(c.language), l.name)}`)));
  const requests: LibraryRequestView[] = requestsOf(db, subject, ["ready"])
    .filter((r) => r.version !== null && !have.has(`${r.language}:${normalizeLibraryName(requireLanguage(r.language), r.name)}`))
    .map((r) => ({ id: r.id, languageName: languageName(r.language), name: r.name, version: r.version ?? "", downloadBytes: r.sizeBytes, why: r.why, adding: activity.addingOf(r.id), problem: r.note }));
  return {
    subject,
    stage,
    note: row?.note ?? null,
    pick: row?.pick == null ? null : pickView(row.pick),
    log: activity.logOf(subject),
    containers,
    requests,
  };
}

/**
 * Every approved course's tools. Docker is looked for only when a card needs the answer (a pick waits for its yes, or a
 * library waits to be added), through `lookDocker`.
 */
export async function toolsView(db: StudyDb, activity: FinderActivity, lookDocker: () => Promise<DockerStatus>): Promise<ToolsView> {
  const subjects = planRows(db)
    .filter((p) => p.status === "approved")
    .map((p) => subjectTools(db, activity, p.subject));
  const needsDocker = subjects.some((s) => s.stage === "pick" || s.requests.length > 0);
  return { docker: needsDocker ? await lookDocker() : null, subjects };
}
