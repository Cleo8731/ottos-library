// The log's side of the bridge: the list of what went wrong, for Settings > Log. The work is in src/core/problem-report.ts.
import { ipcMain } from "electron";
import type { StudyDb } from "../core/db.ts";
import { problemsIn } from "../core/problem-report.ts";
import { PROBLEMS_CHANNELS as CH, type Problem } from "../shared/problems.ts";

export function registerProblemsBridge(db: StudyDb): void {
  ipcMain.handle(CH.getProblems, (): Problem[] => problemsIn(db).reverse());
}
