// The main process: owns the study database and, later, every model call. The window
// asks it for things through the preload bridge (src/shared/api.ts).
import { app, BrowserWindow, ipcMain, nativeTheme, shell } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { callsSwitchedOff } from "../core/calls/no-calls.ts";
import { PlanUsage } from "../core/calls/plan-usage.ts";
import { openStudyDb, schemaVersion, type StudyDb } from "../core/db.ts";
import { logEvent } from "../core/events.ts";
import { GitSetup, chooseStartup } from "../core/git-setup.ts";
import { resolveGit, type FindGitResult } from "../core/git-program.ts";
import { startProcess, type ProcessStarter } from "../core/process.ts";
import { studyDayOf } from "../core/study-day.ts";
import { studyDirPath } from "../core/study-folder.ts";
import { NoteStore } from "../core/notes/store.ts";
import { registerNotesBridge } from "./notes-bridge.ts";
import { registerLibrarianBridge } from "./librarian-bridge.ts";
import { registerFiguresBridge } from "./figures-bridge.ts";
import { registerFormulaPassBridge } from "./formula-pass-bridge.ts";
import { registerInboxBridge } from "./inbox-bridge.ts";
import { registerMaterialsBridge } from "./materials-bridge.ts";
import { registerTimetableBridge } from "./timetable-bridge.ts";
import { broadcastDockerStart, registerCheckingBridge } from "./checking-bridge.ts";
import { createDockerSetup } from "./docker-setup.ts";
import { registerFinderBridge } from "./finder-bridge.ts";
import { registerDictationBridge } from "./dictation-bridge.ts";
import { registerPracticeBridge } from "./practice-bridge.ts";
import { dockerCodeChecking } from "../core/containers/code-tool.ts";
import { registerReviewSettingsBridge } from "./review-settings-bridge.ts";
import { registerGitSetupBridge } from "./git-setup-bridge.ts";
import { registerSignInBridge } from "./sign-in-bridge.ts";
import { fakeGit, fakeSignIn, fakeSwitches, fakeUsageReader, refusingStarter, type Fakes } from "./fakes.ts";
import { registerReviewBridge, type ReviewBridge } from "./review-bridge.ts";
import { registerSettingsBridge } from "./settings-bridge.ts";
import { sdkClaudeModels } from "../core/calls/claude-models.ts";
import { realCodexBackend } from "../core/calls/codex-backend.ts";
import { realGeminiBackend } from "../core/calls/gemini-backend.ts";
import { registerStudyRecordBridge } from "./study-record-bridge.ts";
import { registerLifetimeBridge } from "./lifetime-bridge.ts";
import { registerNotificationsBridge } from "./notifications-bridge.ts";
import type { SortingNow } from "../core/librarian/view.ts";
import { registerProblemsBridge } from "./problems-bridge.ts";
import { registerUpdatesBridge } from "./updates-bridge.ts";
import { SourceStore } from "../core/sources/store.ts";
import type { Materials } from "../core/materials/materials.ts";
import { movePracticeFiles } from "../core/materials/move-practice-files.ts";
import type { Librarian } from "../core/librarian/librarian.ts";
import { startClassNotes } from "../core/librarian/in-class.ts";
import { checkSkillStarts } from "../core/practice/start.ts";
import { QuestionQueue } from "../core/review/queue.ts";
import { registerLearnBridge } from "./learn-bridge.ts";
import { CHANNELS, VIEWS, type AppInfo, type View } from "../shared/api.ts";
import { backupStatus, startBackups, stopBackups } from "./backups.ts";
import { errors, watchForErrors } from "./error-log.ts";
import { POP_OUT_PREFIX } from "../shared/pop-out.ts";
import { isWindowAction } from "../shared/title-bar.ts";
import { isSchemeChoice } from "../shared/scheme.ts";
import { shotsSwitches, shotsWindow } from "./shots-mode.ts";

// A copy of the app started for screenshots (OTTO_SHOTS=1) keeps drawing while covered; the normal app adds nothing here. See shots-mode.ts.
for (const { name, value } of shotsSwitches(process.env, app.commandLine.getSwitchValue("disable-features"))) {
  if (value === undefined) app.commandLine.appendSwitch(name);
  else app.commandLine.appendSwitch(name, value);
}

// The app's own settings folder (the look, the locked Deepgram key) is %APPDATA%\ottos-library whether the app runs from
// the project or installed: an installed app would otherwise take its folder name from the product name. A run given its
// own --user-data-dir (the dummy and screenshot runs) keeps that one.
if (!app.commandLine.hasSwitch("user-data-dir")) app.setPath("userData", join(app.getPath("appData"), "ottos-library"));

let db: StudyDb | undefined;
/** The update events that came before the study record was open (on the update screen, at the start). */
const early: { kind: string; data: Record<string, unknown>; at: Date }[] = [];
let librarian: Librarian | undefined;
let questions: QuestionQueue | undefined;
let review: ReviewBridge | undefined;
let practiceStop: (() => void) | undefined;
let lessonsStop: (() => void) | undefined;
/** Lets the formula pass finish the calls under way and start no other, as the app closes. */
let formulaPassStop: (() => void) | undefined;
/** Lets the figures being drawn finish and starts no other, as the app closes. */
let figuresStop: (() => void) | undefined;

/** How long the setup screen shows "Restarting..." before the app restarts (the same wait as after replacing the study record). */
const RESTART_AFTER_MS = 1500;

/**
 * How long the app waits at its start for the answer to "is there a newer version?" before it opens anyway (the look goes on in the
 * background). A guard against a slow network: the two requests to GitHub took about 0.6 s together, at most 0.37 s each (measured
 * 2026-12-07).
 */
const START_UPDATE_WAIT_MS = 10_000;

/** The address of the app's own page: the dev server while it runs, else the built page's file. */
function ownPageUrl(): string {
  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (!app.isPackaged && devUrl !== undefined) return devUrl;
  return pathToFileURL(join(import.meta.dirname, "../renderer/index.html")).href;
}

function openWindow(): void {
  const shots = shotsWindow();
  const win = new BrowserWindow({
    width: 1240,
    height: 820,
    // The least window the layout is made for, at each of the three sizes (at Large a page has 869 by 557 pixels of its own here);
    // there is no phone layout.
    minWidth: 1000,
    minHeight: 640,
    title: "Otto's Library",
    // The logo on the window and its taskbar button (build/icon.ico, drawn by `npm run logo`). Run from the project, the
    // program is Electron's own, so the window names the icon; an installed app's program file carries it already.
    ...(app.isPackaged ? {} : { icon: join(app.getAppPath(), "build", "icon.ico") }),
    show: false,
    // Windows' own title bar is hidden, so the page runs to the top of the window. The page draws the strip the window is
    // dragged by (styles.css, .title-strip) and the minimise, maximise and close buttons at its right end
    // (WindowButtons.tsx), in the theme's colours. Windows' own buttons are not used: drawn over the page, they cannot be
    // styled by it, and they showed no shade under the mouse.
    ...(process.platform === "win32" ? { titleBarStyle: "hidden" as const } : {}),
    ...shots?.options,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      ...shots?.webPreferences,
    },
  });
  // The page's middle window button shows "restore" while the window is maximised.
  const tellMaximised = (): void => win.webContents.send(CHANNELS.windowMaximised, win.isMaximized());
  win.on("maximize", tellMaximised);
  win.on("unmaximize", tellMaximised);
  win.once("ready-to-show", () => {
    if (shots === undefined) return win.show();
    // Off screen, not focused, and deaf to the mouse: the user cannot disturb the shots, nor the shots the user.
    win.setIgnoreMouseEvents(true);
    win.showInactive();
  });

  // The window shows only our own page; any link out goes to the user's browser.
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    // A pop-out (src/renderer/practice/PopOutPane.tsx): an empty page the app's own window draws one side of an item into. It holds no page
    // of its own, so it can never load anything; it has Windows' usual frame, and closes with the main window.
    if (url === "about:blank" && frameName.startsWith(POP_OUT_PREFIX)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 760,
          height: 860,
          minWidth: 420,
          minHeight: 400,
          autoHideMenuBar: true,
          // Until the page is drawn: pale or dark as the page will be (Windows is told the user's light or dark, above).
          backgroundColor: nativeTheme.shouldUseDarkColors ? "#16191e" : "#f6f7f9",
          ...(app.isPackaged ? {} : { icon: join(app.getAppPath(), "build", "icon.ico") }),
          // In a screenshot run the pop-out opens off screen and hidden like the main window, and is shown below without focus.
          ...(shots === undefined ? {} : { ...shots.options, show: false }),
        },
      };
    }
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  // A pop-out's own page never navigates either, and a link in it opens in the browser like one in the main window.
  win.webContents.on("did-create-window", (child) => {
    child.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://")) void shell.openExternal(url);
      return { action: "deny" };
    });
    child.webContents.on("will-navigate", (event) => event.preventDefault());
    if (shots !== undefined) {
      child.setIgnoreMouseEvents(true);
      child.showInactive();
    }
    // The pop-out shows the page at the app's text size (Small, Default or Large are page zooms, which are kept per window).
    child.webContents.setZoomFactor(win.webContents.getZoomFactor());
    const closeChild = (): void => {
      if (!child.isDestroyed()) child.close();
    };
    win.once("closed", closeChild);
    child.once("closed", () => win.removeListener("closed", closeChild));
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });

  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (!app.isPackaged && devUrl !== undefined) void win.loadURL(devUrl);
  else void win.loadFile(join(import.meta.dirname, "../renderer/index.html"));
}

function registerBridge(study: StudyDb): void {
  ipcMain.handle(CHANNELS.getAppInfo, (): AppInfo => ({ studyDay: studyDayOf(new Date()), schemaVersion: schemaVersion(study) }));
  ipcMain.handle(CHANNELS.viewOpened, (_event, view: unknown): void => {
    // The window is not trusted to send only what the bridge promises.
    if (typeof view !== "string" || !VIEWS.includes(view as View)) return;
    logEvent(study, "view_opened", { view });
  });
  ipcMain.handle(CHANNELS.getBackupStatus, () => backupStatus());
  // The page's own window buttons: only the three known actions are taken, and each acts on the window that sent it.
  ipcMain.on(CHANNELS.windowAction, (event, action: unknown): void => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win === null || !isWindowAction(action)) return;
    if (action === "minimise") win.minimize();
    else if (action === "close") win.close();
    else if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.handle(CHANNELS.getWindowMaximised, (event): boolean => BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false);
}

/**
 * Opens the study record and starts everything that works on it. It runs only when git is there: the notes keep their history in git,
 * so the study record cannot open without it.
 */
async function startApp(fakes: Fakes): Promise<void> {
  db = openStudyDb();
  logEvent(db, "app_started", { version: app.getVersion() });
  errors.open(db);
  for (const e of early.splice(0)) logEvent(db, e.kind, e.data, () => e.at);
  registerBridge(db);
  const notes = await NoteStore.open(studyDirPath(), db);
  registerNotesBridge(db, notes);
  // Every file is kept in one store: Practice's files move into it once (milestone 5b, step 4), before anything reads a file.
  movePracticeFiles(db, studyDirPath());
  const sources = new SourceStore(studyDirPath());
  // The user's Claude plan usage: read without a prompt, and the stop that keeps new work from starting near the limit.
  const usage = new PlanUsage({ db, ...(fakes.usage === null ? {} : { reader: fakeUsageReader(fakes.usage) }) });
  // Docker: the one runner, the starter that opens Docker Desktop when the app is about to use it, and the installer (Settings > Checking code).
  const studyDb = db;
  /** Draws the figures that wait; set once the figures' service is made, just below. */
  let drawFigures: () => void = () => undefined;
  const docker = createDockerSetup({
    fakes,
    log: (kind, data) => void logEvent(studyDb, kind, data),
    onStartChange: (status) => {
      broadcastDockerStart(status);
      // Docker Desktop has started: figures that waited for it are drawn.
      if (status.state === "started") drawFigures();
    },
  });
  // The figures a note's writer asks for are drawn in the background: after each saved note, and at the app's start for what waits.
  const figures = registerFiguresBridge(db, notes, usage, docker, fakes);
  drawFigures = () => figures.kick();
  figuresStop = () => void figures.stop();
  // The tool finder starts after a course's yes, in the background (RD-61).
  const finder = registerFinderBridge(db, docker, usage);
  // Whether a writer gets the code tool is decided at the start of each of its calls (RD-60). The quick looks one action makes in a row share a failed start.
  const codeChecking = dockerCodeChecking(db, docker.runner, () => finder.requestAsked(), () => docker.starter.ensure({ reuseRecentFailure: true }));
  // The Practice planner plans a course's Practice right after the tool finder, so it knows the checking containers (PD-13).
  // A course's Materials follows up every file given to it (milestone 5b, step 4). It is made after the parts it sends files on to,
  // which reach it through these two names.
  let materials: Materials | null = null;
  let materialsChanged: () => void = () => undefined;
  /** Whether a course's files are being sorted, for what its materials wait for. */
  const sorting: SortingNow = { sorting: (subject, id) => materials?.sorting(subject, id) ?? false, sortProblem: (subject) => materials?.sortProblem(subject) ?? null };
  // A course's timetable is read from its files of course facts, after the course plan's yes (milestone 5b, step 6).
  const timetables = registerTimetableBridge(db, sources, usage, (noteIds) => conceptsStarted(noteIds), (fields, scopes) => practice.schedules.make(fields, scopes));
  const practice = registerPracticeBridge(db, studyDirPath(), notes, usage, codeChecking, fakes.scheduler ? fakes.waitMs : undefined, {
    onFileTicked: (subject, sourceId, ticked) => void materials?.setProblemsUse(subject, sourceId, ticked),
    onFilesChanged: () => materialsChanged(),
  }, figures, sources);
  practiceStop = () => practice.stop();
  // Concepts started with no lesson (a "Studied before" mark, a note written in a course learned in class, a topic the class has
  // covered): their Review questions are written ahead, and Practice lists their skills.
  const conceptsStarted = (noteIds: readonly string[]): void => {
    if (noteIds.length === 0) return;
    questions?.enqueue([...noteIds]);
    for (const id of noteIds) practice.conceptStarted(id);
  };
  // Practice is planned once the course's files that hold problems are read, so the plan sees their problems.
  const planPractice = (subject: string): void => void practice.files.whenIdle().then(() => practice.setUp(subject));
  // A note is written, dropped or taken out of the queue: a lesson asked for with "Write all" may have waited for it. Set once the
  // lessons are made, below.
  let notesMoved: () => void = () => undefined;
  librarian = registerLibrarianBridge(db, notes, sources, studyDirPath(), usage, {
    // A note saved with figures asked for: they are drawn now.
    onNoteCommitted: () => drawFigures(),
    onChange: () => notesMoved(),
    // A course's own files are sorted before it is planned, for the user to look at.
    sortFiles: (subject) => void materials?.sortCourse(subject),
    onWantsChanged: (subject) => materials?.wantsChanged(subject),
    onGoalsAdded: () => practice.schedules.adopt(),
    // The course's first plan says what the files are used for that nobody has sorted.
    onPlanReady: (subject, plan) => materials?.planSorted(subject, plan),
    sorting,
    onCourseApproved: (subject) => {
      // The files that hold problems are read from now on: the course has the concepts their problems are sorted by.
      materials?.courseConfirmed(subject);
      timetables.sync(subject);
      // A schedule made with the course reads what it covers now that the course's skills are known.
      practice.schedules.coursesChanged();
      // Practice is planned beside the first notes, unless the user switched it off on the plan's yes page.
      const plan = (): void => {
        if (practice.wanted(subject)) planPractice(subject);
      };
      if (!finder.find(subject, plan)) plan();
    },
    onConceptsAdded: (subject) => practice.conceptsAdded(subject),
    onDepthsChanged: (subject, keys) => practice.depthsChanged(subject, keys),
    onConceptsStarted: conceptsStarted,
  });
  const inbox = registerInboxBridge(db, sources, {
    studyDir: studyDirPath(),
    afterDrop: (subject, entries) => materials?.afterDrop(subject, entries),
    onChange: () => materialsChanged(),
  });
  const materialsBridge = registerMaterialsBridge({
    db,
    sources,
    notes,
    inbox,
    usage,
    routes: {
      // Pages given to a course made from the user's pages get a plan of their own, for the user's yes.
      pagesAdded: (subject, files) => librarian?.pagesAdded(subject, files),
      pickForRefine: (subject, ids) => librarian?.pickForRefine(subject, ids),
      unpickForRefine: (subject, id) => librarian?.unpickForRefine(subject, id),
      problemFilesChanged: (subject) => practice.files.syncCourse(subject),
      factsFilesChanged: (subject) => timetables.sync(subject),
    },
    partOf: (row) => practice.files.partOf(row),
    additions: {
      strikeAddition: async (subject, id) => (await librarian?.strikeAddition(subject, id)) ?? { ok: true },
      addAgain: async (subject, id) => (await librarian?.addAgain(subject, id)) ?? { ok: true },
      additionsSeen: (subject) => librarian?.additionsSeen(subject),
    },
    setRefinePick: (subject, sourceId, picked) => (picked ? librarian?.pickForRefine(subject, [sourceId]) : librarian?.unpickForRefine(subject, sourceId)),
  });
  materials = materialsBridge.materials;
  materialsChanged = materialsBridge.changed;
  timetables.start();
  // Each started concept's next Review question is written ahead in the background (RD-23): at the app's start for
  // what is due, and after each finished lesson.
  questions = new QuestionQueue({ db, studyDir: studyDirPath(), notes, usage, call: { codeChecking }, figures, onChange: () => review?.changed() });
  try {
    questions.rescan();
  } catch (e) {
    // Writing ahead is background work: if the scan fails, the app still opens and Review writes what it needs.
    logEvent(db, "review_queue_failed", { error: e instanceof Error ? e.message : String(e) });
  }
  // The written notes of a course learned in class start as the app opens when they are not started yet (written before the course
  // was one learned in class), just as a note written now would.
  conceptsStarted(startClassNotes(db));
  // An untouched shared skill may have been placed from another course's mark.
  checkSkillStarts(db);
  const lessons = registerLearnBridge(
    db,
    studyDirPath(),
    notes,
    usage,
    (noteId) => {
      librarian?.kick();
      questions?.enqueue([noteId]);
      // The first started concept of a section brings the section's ladders, in the background (PD-44).
      practice.conceptStarted(noteId);
    },
    codeChecking,
    figures,
    (course, noteId) => practice.ladderOffer(course, noteId),
    {
      bringForward: (noteIds) => librarian?.bringNotesForward(noteIds) ?? new Map(),
      putBack: (refs, keepFor) => librarian?.putNotesBack(refs, keepFor),
    },
  );
  // Several changes in a row are looked at once.
  let looking = false;
  notesMoved = () => {
    if (looking) return;
    looking = true;
    setTimeout(() => {
      looking = false;
      lessons.asks.kick();
    }, 300);
  };
  lessonsStop = () => lessons.asks.close();
  // Lessons asked for together before the app was closed go on now.
  lessons.asks.kick();
  const reviews = (review = registerReviewBridge(db, studyDirPath(), questions, () => lessons.list(), notes, usage, codeChecking));
  registerNotificationsBridge({
    db,
    sources,
    sorting,
    tools: finder,
    refiningPractice: (subject) => practice.refining(subject),
    schedules: practice.schedules,
    questionFailures: () => reviews.sessions.failures(),
  });
  // New usage percents, or Resume now: every background writer the usage stop holds judges again at once.
  const settings = registerSettingsBridge(db, { claude: fakes.claudeModels ?? sdkClaudeModels(), codex: fakes.tools.codex ?? realCodexBackend(), gemini: fakes.tools.gemini ?? realGeminiBackend() }, usage, () => {
    librarian?.usageSettingsChanged();
    practice.usageSettingsChanged();
    questions?.usageSettingsChanged();
    lessons.asks.resume();
    lessons.prepareAhead().catch((e: unknown) => logEvent(studyDb, "lesson_write_ahead_failed", { error: e instanceof Error ? e.message : String(e) }));
  }, (on) => practice.autoLaddersChanged(on));
  // The models each sign-in offers are asked once as the app opens, in the background, so a newer model of a job's family becomes its
  // default without the user opening a menu.
  void settings.readModelLists();
  // Export and import of the whole study record; an import closes the work with shutDown before it swaps the study folder.
  registerStudyRecordBridge(db, { studyDir: studyDirPath(), stopEverything: shutDown });
  registerProblemsBridge(db);
  registerLifetimeBridge(db);
  registerReviewSettingsBridge(db);
  // The one-time pass that rewrites the maths of older notes as formulas, when the user says yes on the Library's card.
  const formulaPass = registerFormulaPassBridge(db, notes, usage);
  formulaPassStop = () => void formulaPass.stop();
  registerCheckingBridge(db, docker);
  registerSignIn(fakes);
  drawFigures();
  // The microphone: a Deepgram token for the window, and the microphone for the app's own window only.
  registerDictationBridge(db, app.getAppPath(), ownPageUrl(), () => BrowserWindow.getAllWindows().map((w) => w.webContents));
  startBackups(db);
}

/**
 * Claude's sign-in: the window may start it and stop it, and the app looks at it once in the background at its start (the
 * window does not wait for it; Home shows a card when Claude is signed out) and again, while it reads as signed out, each time its
 * window comes back to the front. A copy of the app with its model calls switched off
 * (screenshot runs) never looks at the real sign-in nor starts a real one, unless a fake stands in.
 */
function registerSignIn(fakes: Fakes): void {
  const fake = fakes.signedOut ? fakeSignIn(fakes.waitMs) : undefined;
  const off = callsSwitchedOff();
  const service = registerSignInBridge({
    start: fake?.start ?? (off ? refusingStarter : startProcess),
    ...(fake !== undefined ? { check: fake.check } : off ? { check: async () => ({ signedIn: true as const }) } : {}),
  });
  void service.checkNow();
  // A sign-in made outside the app (in a terminal, say) is noticed with no press: the app looks again when its window comes back to the front.
  app.on("browser-window-focus", () => void service.lookAgain());
}

// Before anything registers a handler, so every handler's errors are logged.
watchForErrors();

void app.whenReady().then(async () => {
  // The user's light or dark (the Theme page) goes to Windows, so that the frames Windows draws, a pop-out's, match the page.
  // It is taken before any window opens, since the page sends it as it starts; "system" follows Windows' own setting.
  ipcMain.on(CHANNELS.windowScheme, (_event, choice: unknown): void => {
    if (isSchemeChoice(choice)) nativeTheme.themeSource = choice;
  });
  const fakes = fakeSwitches(process.env, app.isPackaged);
  const fakedGit = fakes.noGit ? fakeGit(fakes.waitMs) : undefined;
  // Git is looked for before the study record opens (src/core/git-program.ts). A faked missing git stays missing until the fake installer succeeds.
  const find = (): Promise<FindGitResult> => (fakedGit === undefined ? resolveGit() : fakedGit.find(resolveGit));
  let gitReady = (await chooseStartup(find)) === "app";
  // Windows' installer, which no copy of the app with its model calls switched off may run for real.
  const installer: ProcessStarter = fakedGit?.start ?? (callsSwitchedOff() ? refusingStarter : startProcess);
  const setup = new GitSetup({
    find,
    start: installer,
    onFound: () => {
      gitReady = true;
      if (fakedGit === undefined) {
        // The running app's PATH does not hold a Git installed just now, so the app starts again; the new run finds Git in its folder.
        // The window gets its answer first and says the app is restarting. app.exit does not run the quit handlers; nothing is open yet.
        setTimeout(() => {
          app.relaunch();
          app.exit(0);
        }, RESTART_AFTER_MS);
        return;
      }
      // A faked install does not restart (the restart would fake the missing git again): the app starts in place and the window loads again.
      if (db !== undefined) return undefined;
      return startApp(fakes).then(() => {
        for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.reload();
      });
    },
  });
  registerGitSetupBridge(setup, () => gitReady);
  // Updates are set up before the study record opens: with automatic updates on, a newer version found at the start is installed
  // before the study record opens, on the update screen. Their events go into the study record once it is open.
  const updates = registerUpdatesBridge({
    env: process.env,
    fakeWaitMs: fakes.waitMs,
    studyOpen: () => db !== undefined,
    // An event that comes before the study record is open waits for it, with its own time.
    log: (kind, data) => {
      if (db !== undefined) logEvent(db, kind, data);
      else early.push({ kind, data, at: new Date() });
    },
  });
  let windowOpen = false;
  if (gitReady) {
    const atStart = await updates.service.start(START_UPDATE_WAIT_MS, () => {
      openWindow();
      windowOpen = true;
    });
    // The installer runs once the app has closed, and it opens the app again when it is done. A fake or test update installs nothing,
    // so the app opens here as the installer would have opened it.
    if (atStart === "install" && !updates.installsNothing) return;
    await startApp(fakes);
  }
  // A window opened for the update screen loads again, now as the app.
  if (windowOpen) {
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.reload();
  } else {
    openWindow();
  }
  updates.startChecks();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on("window-all-closed", () => {
  app.quit();
});

/**
 * Stops the backups and the background work, then closes the database. It runs once: a second call finds nothing open. All of it is done
 * when the function returns, except a backup already running: the promise resolves when that has ended.
 */
function shutDown(): Promise<void> {
  if (db === undefined) return Promise.resolve();
  const backupsEnded = stopBackups();
  librarian?.stop();
  practiceStop?.();
  lessonsStop?.();
  formulaPassStop?.();
  figuresStop?.();
  questions?.stop();
  errors.close();
  logEvent(db, "app_quit");
  db.close();
  db = undefined;
  return backupsEnded;
}

app.on("before-quit", () => void shutDown());
