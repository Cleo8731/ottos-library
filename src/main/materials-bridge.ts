// Materials' side of the bridge (milestone 5b, step 4): it owns the app's one Materials object, which follows up every file given
// to a course, and answers the course's Materials page. The page is told of a change by one message, whatever changed: a file
// being taken in, a sorting call, a file read for problems, a note written.
import { ipcMain, shell } from "electron";
import { handlePress, notifier } from "./press-bridge.ts";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { StudyDb } from "../core/db.ts";
import { Materials, type MaterialsRoutes } from "../core/materials/materials.ts";
import { citingCounts, materialsView } from "../core/materials/view.ts";
import type { Librarian } from "../core/librarian/librarian.ts";
import type { NoteStore } from "../core/notes/store.ts";
import type { Inbox } from "../core/sources/inbox.ts";
import type { SourceStore } from "../core/sources/store.ts";
import { isMaterialRole, isMaterialUse, MATERIALS_CHANNELS as CH, type MaterialsResult, type MaterialsView, type MaterialUse, type UsesTouch } from "../shared/materials.ts";
import { SUBJECT_CODE } from "../shared/subject-codes.ts";
import { giveFiles } from "./inbox-bridge.ts";

export interface MaterialsBridgeOptions {
  db: StudyDb;
  sources: SourceStore;
  notes: NoteStore;
  /** The queue that takes files in: the page shows what it is reading now, and gives it more. */
  inbox: Inbox;
  usage?: PlanUsage;
  routes: MaterialsRoutes;
  /** For a long file being read for problems: the part being read and how many there are. */
  partOf: (practiceRow: number) => { at: number; of: number } | null;
  /** Picks a file for the course's next refine, or takes it off again (the Librarian). */
  setRefinePick: (subject: string, sourceId: string, picked: boolean) => void;
  /** What extra reading adds to written notes is the Librarian's work. */
  additions: Pick<Librarian, "strikeAddition" | "addAgain" | "additionsSeen">;
}

export interface MaterialsBridge {
  materials: Materials;
  /** Tells the window a course's materials have changed. */
  changed(): void;
}

const isSubject = (v: unknown): v is string => typeof v === "string" && SUBJECT_CODE.test(v);
const isSourceId = (v: unknown): v is string => typeof v === "string" && /^[a-z]+-\d+$/.test(v);
const isId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const usesOf = (v: unknown): MaterialUse[] | null => (Array.isArray(v) && v.every(isMaterialUse) ? v : null);
const NOT_READ: MaterialsResult = { ok: false, reason: "That could not be read." };

export function registerMaterialsBridge(options: MaterialsBridgeOptions): MaterialsBridge {
  const { db, sources, notes, inbox } = options;
  const changed = notifier(CH.materialsChanged);
  const materials = new Materials({
    db,
    sources,
    routes: options.routes,
    ...(options.usage === undefined ? {} : { usage: options.usage }),
    citingNotes: (subject, sourceId) => citingCounts(db, notes, subject).get(sourceId) ?? 0,
    onChange: changed,
  });

  // The window is not trusted to send only what the bridge promises.
  ipcMain.handle(CH.getMaterials, (_e, subject: unknown): MaterialsView | null =>
    isSubject(subject)
      ? materialsView({ db, sources, notes, taking: () => inbox.items(), sorting: (s, id) => materials.sorting(s, id), sortProblem: (s) => materials.sortProblem(s), partOf: options.partOf }, subject)
      : null,
  );
  ipcMain.handle(CH.giveFiles, (_e, subject: unknown, paths: unknown): Promise<void> => giveFiles(inbox, subject, paths));
  ipcMain.handle(CH.usesTouch, (_e, subject: unknown, sourceId: unknown, uses: unknown): UsesTouch => {
    const list = usesOf(uses);
    return isSubject(subject) && isSourceId(sourceId) && list !== null ? materials.touch(subject, sourceId, list) : { notes: 0, problems: 0, refine: false };
  });
  handlePress(CH.setMaterialUses, (_e, subject: unknown, sourceId: unknown, uses: unknown): MaterialsResult => {
    const list = usesOf(uses);
    return isSubject(subject) && isSourceId(sourceId) && list !== null ? materials.setUses(subject, sourceId, list) : NOT_READ;
  });
  handlePress(CH.setBookRole, (_e, subject: unknown, sourceId: unknown, role: unknown): MaterialsResult =>
    isSubject(subject) && isSourceId(sourceId) && isMaterialRole(role) ? materials.setBookRole(subject, sourceId, role) : NOT_READ,
  );
  handlePress(CH.sortMaterials, (_e, subject: unknown): MaterialsResult => (isSubject(subject) ? materials.sortCourse(subject) : NOT_READ));
  handlePress(CH.sortMaterialsAgain, (_e, subject: unknown): MaterialsResult => (isSubject(subject) ? materials.sortAgain(subject) : NOT_READ));
  handlePress(CH.answerCopy, (_e, subject: unknown, sourceId: unknown, answer: unknown): MaterialsResult =>
    isSubject(subject) && isSourceId(sourceId) && (answer === "version" || answer === "both") ? materials.answerCopy(subject, sourceId, answer) : NOT_READ,
  );
  handlePress(CH.answerSolution, (_e, subject: unknown, id: unknown, answers: unknown): MaterialsResult =>
    isSubject(subject) && isId(id) && typeof answers === "boolean" ? materials.answerSolution(subject, id, answers) : NOT_READ,
  );
  handlePress(CH.retryIntake, async (_e, subject: unknown, id: unknown): Promise<MaterialsResult> => {
    if (!isSubject(subject) || !isId(id)) return NOT_READ;
    const path = materials.takeIntakeForRetry(subject, id);
    if (path === null) return { ok: false, reason: "The app does not know where that was on this computer. Give it again." };
    await giveFiles(inbox, subject, [path]);
    return { ok: true };
  });
  handlePress(CH.retryFailedIntakes, async (_e, subject: unknown): Promise<MaterialsResult> => {
    if (!isSubject(subject)) return NOT_READ;
    await giveFiles(inbox, subject, materials.takeFailedIntakes(subject));
    return { ok: true };
  });
  handlePress(CH.dismissIntake, (_e, subject: unknown, id: unknown): void => {
    if (isSubject(subject) && isId(id)) materials.dismissIntake(subject, id);
  });
  handlePress(CH.removeMaterial, (_e, subject: unknown, sourceId: unknown): MaterialsResult => {
    if (!isSubject(subject) || !isSourceId(sourceId)) return NOT_READ;
    const result = materials.remove(subject, sourceId);
    if (result.ok) inbox.forget(subject, sourceId);
    return result;
  });
  // The file as it was given, shown in the computer's file manager. The app never opens it: what opens a file is the user's choice.
  ipcMain.handle(CH.showMaterial, (_e, subject: unknown, sourceId: unknown): void => {
    if (!isSubject(subject) || !isSourceId(sourceId) || sources.record(sourceId)?.subjects.includes(subject) !== true) return;
    const path = sources.originalPath(sourceId);
    if (path !== null) shell.showItemInFolder(path);
  });
  handlePress(CH.strikeAddition, (_e, subject: unknown, id: unknown) => (isSubject(subject) && isId(id) ? options.additions.strikeAddition(subject, id) : NOT_READ));
  handlePress(CH.addAgain, (_e, subject: unknown, id: unknown) => (isSubject(subject) && isId(id) ? options.additions.addAgain(subject, id) : NOT_READ));
  ipcMain.handle(CH.additionsSeen, (_e, subject: unknown): void => {
    if (isSubject(subject)) options.additions.additionsSeen(subject);
  });
  handlePress(CH.setRefinePick, (_e, subject: unknown, sourceId: unknown, picked: unknown): void => {
    if (isSubject(subject) && isSourceId(sourceId) && typeof picked === "boolean") options.setRefinePick(subject, sourceId, picked);
  });
  return { materials, changed };
}
