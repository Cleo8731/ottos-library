// The formula pass (src/core/librarian/formula-pass.ts holds the logic; src/shared/formula-pass.ts the shape): the Library's card asks
// and shows progress, and each saved note refreshes the Library like any other written note.
import { BrowserWindow, ipcMain } from "electron";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { StudyDb } from "../core/db.ts";
import { FormulaPass } from "../core/librarian/formula-pass.ts";
import type { NoteStore } from "../core/notes/store.ts";
import { FORMULA_PASS_CHANNELS as CH, type FormulaPassView } from "../shared/formula-pass.ts";
import { LIBRARIAN_CHANNELS } from "../shared/librarian-api.ts";
import { backupNow } from "./backups.ts";

const send = (channel: string, ...args: unknown[]): void => {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel, ...args);
};

export function registerFormulaPassBridge(db: StudyDb, notes: NoteStore, usage: PlanUsage): FormulaPass {
  const pass = new FormulaPass({
    db,
    notes,
    usage,
    backup: () => backupNow("before-formula-pass"),
    onChange: (view: FormulaPassView) => send(CH.changed, view),
    onNoteSaved: () => send(LIBRARIAN_CHANNELS.notesChanged),
  });
  ipcMain.handle(CH.get, () => pass.view());
  ipcMain.handle(CH.start, () => pass.start());
  ipcMain.handle(CH.dismiss, () => pass.dismiss());
  return pass;
}
