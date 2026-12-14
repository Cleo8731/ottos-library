// Lifetime stats' side of the bridge: the numbers for the page, and the window's count of time. The work is in src/core/lifetime.ts.
import { ipcMain } from "electron";
import type { StudyDb } from "../core/db.ts";
import { countTime, lifetimeView } from "../core/lifetime.ts";
import { LIFETIME_CHANNELS as CH, type LifetimeView } from "../shared/lifetime.ts";

export function registerLifetimeBridge(db: StudyDb): void {
  ipcMain.handle(CH.getLifetime, (): LifetimeView => lifetimeView(db));
  ipcMain.handle(CH.countTime, (_e, place: unknown, seconds: unknown) => {
    if (typeof place === "string" && typeof seconds === "number") countTime(db, place, seconds);
  });
}
