// Stats' side of the bridge: the numbers for the page, and the window's count of time spent doing something. The work is in
// src/core/lifetime.ts.
import { ipcMain } from "electron";
import type { StudyDb } from "../core/db.ts";
import { countActivity, lifetimeView } from "../core/lifetime.ts";
import { LIFETIME_CHANNELS as CH, type LifetimeView } from "../shared/lifetime.ts";

export function registerLifetimeBridge(db: StudyDb): void {
  ipcMain.handle(CH.getLifetime, (): LifetimeView => lifetimeView(db));
  ipcMain.handle(CH.countActivity, (_e, activity: unknown, seconds: unknown) => {
    if (typeof activity === "string" && typeof seconds === "number") countActivity(db, activity, seconds);
  });
}
