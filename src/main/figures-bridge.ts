// The figures of notes (src/core/figures/figures.ts holds the logic; src/shared/figures.ts the shape): the note's reader asks for
// a note's figures, the Library's banner asks for the drawing tools, and each drawn figure refreshes the Library like a written
// note. Drawing goes on in the background, whichever page is open.
import { NotationDrawer } from "../core/notations/draw.ts";
import { BrowserWindow, ipcMain } from "electron";
import { callsSwitchedOff } from "../core/calls/no-calls.ts";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import { DockerCli, dockerCliOf, findDocker, type DockerState } from "../core/containers/docker.ts";
import type { StudyDb } from "../core/db.ts";
import { sealedCompiler } from "../core/figures/compile.ts";
import { Figures, type DockerLook } from "../core/figures/figures.ts";
import { MoreTools, type MoreResult } from "../core/figures/more-tools.ts";
import { FIGURE_TOOLS, figureToolsPresent, getFigureTools, type ToolsResult } from "../core/figures/tools.ts";
import type { NoteStore } from "../core/notes/store.ts";
import { NOTE_ID_PATTERN } from "../shared/notes.ts";
import { FIGURES_CHANNELS as CH, FIGURE_NAME, KEPT_TEXT_KEY } from "../shared/figures.ts";
import { LIBRARIAN_CHANNELS } from "../shared/librarian-api.ts";
import type { DockerSetup } from "./docker-setup.ts";
import type { Fakes } from "./fakes.ts";

const send = (channel: string, ...args: unknown[]): void => {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel, ...args);
};

/** The lines a faked download prints, in the form Debian's installer prints them, so a screenshot shows the banner at work. */
const FAKE_PACKAGES = 40;
const FAKE_LINES = [
  "#5 2.1 0 upgraded, " + FAKE_PACKAGES + " newly installed, 0 to remove and 0 not upgraded.",
  ...Array.from({ length: FAKE_PACKAGES }, (_, i) => `#5 3.0 Get:${i + 1} http://deb.debian.org/debian trixie/main amd64 package-${i + 1} [1,024 kB]`),
  ...Array.from({ length: FAKE_PACKAGES }, (_, i) => `#5 9.0 Setting up package-${i + 1} (1.0) ...`),
];

export function registerFiguresBridge(db: StudyDb, notes: NoteStore, usage: PlanUsage, docker: DockerSetup, fakes: Fakes): Figures {
  const { runner, starter } = docker;
  const lookOf = (state: DockerState): DockerLook => ({ kind: state.kind, cli: dockerCliOf(runner, state) });
  /** A test copy told that the drawing tools are missing or there: it asks Docker nothing, and its download only waits. */
  let fakeThere = fakes.figureTools === "present";
  const faked = fakes.figureTools !== null;
  const fakeLook = (): Promise<DockerLook> => Promise.resolve({ kind: "running", cli: new DockerCli(runner, "docker") });
  const fakeGet = async (onProgress: (p: { line: string; layersTotal: number; layersDone: number }) => void): Promise<ToolsResult> => {
    for (const line of FAKE_LINES) {
      onProgress({ line, layersTotal: 0, layersDone: 0 });
      await new Promise((r) => setTimeout(r, fakes.waitMs / FAKE_LINES.length));
    }
    fakeThere = true;
    return { ok: true, alreadyThere: false };
  };

  const runningDocker = async (): Promise<DockerCli | null> => (faked ? null : dockerCliOf(runner, await findDocker(runner)));
  // What a figure needs beyond the drawing tools is brought with no ask (the user, 2026-12-13). A copy of the app with its
  // model calls switched off downloads nothing, as with the tools themselves.
  const more = new MoreTools({ docker: runningDocker, onChange: () => figures.viewChanged() });
  const bring = (name: string): Promise<MoreResult> => (callsSwitchedOff() ? Promise.resolve({ ok: false, reason: "this copy of the app has its downloads switched off" }) : more.bring(name));
  const compiler = sealedCompiler(runningDocker, bring);
  const figures: Figures = new Figures({
    db,
    notes,
    usage,
    compiler,
    // A learner's typed notation is drawn in the same tools, with the same additions (stage F2 of "Answers that fit the problem").
    notations: new NotationDrawer({ docker: runningDocker, bring, compiler }),
    moreGetting: () => more.getting,
    docker: faked ? { look: fakeLook, start: fakeLook } : { look: async () => lookOf(await findDocker(runner)), start: async (byUser) => lookOf(await starter.ensure(byUser ? {} : { reuseRecentFailure: true })) },
    toolsReference: FIGURE_TOOLS.reference,
    toolsPresent: (cli) => (faked ? Promise.resolve(fakeThere) : figureToolsPresent(cli)),
    getTools: (cli, onProgress) =>
      faked
        ? fakeGet(onProgress)
        : // A copy of the app with its model calls switched off (a test, a screenshot run) downloads nothing.
          callsSwitchedOff()
          ? Promise.resolve({ ok: false, reason: "This copy of the app has its downloads switched off." })
          : getFigureTools(cli, onProgress),
    onChange: (view) => send(CH.changed, view),
    onFigureSaved: () => send(LIBRARIAN_CHANNELS.notesChanged),
  });

  // A text's key: a note's id, or the key of a lesson, a question or a problem (shared/figures.ts).
  const isOwner = (owner: unknown): owner is string => typeof owner === "string" && (NOTE_ID_PATTERN.test(owner) || KEPT_TEXT_KEY.test(owner));
  const ids = (owner: unknown, figureId: unknown): [string, string] | null => (isOwner(owner) && typeof figureId === "string" && FIGURE_NAME.test(figureId) ? [owner, figureId] : null);
  ipcMain.handle(CH.figuresOf, (_e, owner: unknown) => (isOwner(owner) ? figures.figuresOf(owner) : []));
  ipcMain.handle(CH.drawAgain, (_e, owner: unknown, figureId: unknown) => {
    const pair = ids(owner, figureId);
    if (pair !== null) figures.drawAgain(pair[0], pair[1]);
  });
  ipcMain.handle(CH.drawFailed, (_e, owner: unknown) => {
    if (isOwner(owner)) figures.drawFailed(owner);
  });
  ipcMain.handle(CH.redraw, (_e, owner: unknown, figureId: unknown, words: unknown) => {
    const pair = ids(owner, figureId);
    if (pair !== null) figures.redraw(pair[0], pair[1], typeof words === "string" ? words : "");
  });
  ipcMain.handle(CH.keep, (_e, owner: unknown, figureId: unknown) => {
    const pair = ids(owner, figureId);
    if (pair !== null) figures.keepInView(pair[0], pair[1]);
  });
  ipcMain.handle(CH.getWords, (_e, subject: unknown) => (typeof subject === "string" ? figures.courseWords(subject) : ""));
  ipcMain.handle(CH.setWords, (_e, subject: unknown, words: unknown) => {
    if (typeof subject === "string" && typeof words === "string") figures.setCourseWords(subject, words);
  });
  ipcMain.handle(CH.get, () => figures.view());
  ipcMain.handle(CH.getTools, () => figures.getTools());
  ipcMain.handle(CH.startDocker, () => figures.startDocker());
  return figures;
}
