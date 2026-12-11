// The tool finder's side of the bridge (RD-61): runs the finder after a course's yes, and answers the card's buttons.
// It owns the app's one ToolFinder. The finder tells the window when something changed through the same message the
// courses use, so the card and the course refresh together.
import { BrowserWindow, ipcMain } from "electron";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { StudyDb } from "../core/db.ts";
import { findDocker } from "../core/containers/docker.ts";
import { ToolFinder } from "../core/containers/finder.ts";
import { toolsView } from "../core/containers/finder-view.ts";
import { languageById } from "../core/containers/languages.ts";
import { FINDER_CHANNELS as CH } from "../shared/finder.ts";
import { LIBRARIAN_CHANNELS } from "../shared/librarian-api.ts";
import type { DockerSetup } from "./docker-setup.ts";

const isText = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

export function registerFinderBridge(db: StudyDb, docker: DockerSetup, usage?: PlanUsage): ToolFinder {
  const { runner, starter } = docker;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The card lives on the courses' list, so a change is told as a change of the courses, after a short wait so a burst is one message.
  const changed = (): void => {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(LIBRARIAN_CHANNELS.coursesChanged);
    }, 150);
  };
  const finder = new ToolFinder({ db, runner, ensureDocker: () => starter.ensure(), ...(usage === undefined ? {} : { usage }), onChange: changed });

  ipcMain.handle(CH.getTools, () => toolsView(db, finder, async () => (await findDocker(runner)).kind));
  ipcMain.handle(CH.findTools, (_e, subject: unknown) => {
    if (isText(subject, 4)) finder.find(subject);
  });
  ipcMain.handle(CH.dismissToolsOffer, (_e, subject: unknown) => {
    if (isText(subject, 4)) finder.dismissOffer(subject);
  });
  ipcMain.handle(CH.setLibraryTicked, (_e, subject: unknown, language: unknown, name: unknown, ticked: unknown) => {
    const known = typeof language === "string" ? languageById(language) : null;
    if (isText(subject, 4) && known !== null && isText(name, 214) && typeof ticked === "boolean") finder.setTicked(subject, known.id, name, ticked);
  });
  ipcMain.handle(CH.setLanguageTicked, (_e, subject: unknown, language: unknown, ticked: unknown) => {
    const known = typeof language === "string" ? languageById(language) : null;
    if (isText(subject, 4) && known !== null && typeof ticked === "boolean") finder.setLanguageTicked(subject, known.id, ticked);
  });
  ipcMain.handle(CH.downloadTools, (_e, subject: unknown) => (isText(subject, 4) ? finder.download(subject) : { ok: false, reason: "That course could not be read." }));
  ipcMain.handle(CH.declineTools, (_e, subject: unknown) => {
    if (isText(subject, 4)) finder.decline(subject);
  });
  ipcMain.handle(CH.addLibrary, (_e, id: unknown) => (typeof id === "number" && Number.isInteger(id) ? finder.addRequest(id) : { ok: false, reason: "That library could not be read." }));
  ipcMain.handle(CH.dismissLibrary, (_e, id: unknown) => {
    if (typeof id === "number" && Number.isInteger(id)) finder.dismissRequest(id);
  });

  // A find or download that was running when the app last closed is shown as stopped; libraries writers asked for are looked up.
  finder.start();
  return finder;
}
