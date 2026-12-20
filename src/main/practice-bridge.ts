// Practice's side of the bridge (milestone 3): runs the Practice planner and the item writer, and answers the buttons of a course's Practice plan and settings and the
// Practice page. It owns the app's one PracticePlanner and one PracticeWriter. The planner tells the window when something changed through the
// same message the courses use, so the card and the course refresh together; the page and Home's card hear the Practice message.
import { BrowserWindow, ipcMain } from "electron";
import type { CodeChecking } from "../core/containers/code-tool.ts";
import type { TextFigures } from "../core/figures/figures.ts";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { StudyDb } from "../core/db.ts";
import type { NoteStore } from "../core/notes/store.ts";
import { autoLadders } from "../core/options.ts";
import { PracticeConversations } from "../core/practice/conversation.ts";
import { PracticeDoing } from "../core/practice/doing.ts";
import { PracticeFiles } from "../core/practice/files.ts";
import { fileSourceById } from "../core/practice/files-store.ts";
import { itemScreen } from "../core/practice/item-screen.ts";
import { homePractice, nextUpkeepOf, practicePage } from "../core/practice/lists.ts";
import { PracticePlanner } from "../core/practice/planner.ts";
import { PracticeSchedules } from "../core/practice/schedules.ts";
import { knowThis, PracticeRefused, tooEasy, undoKnowThis } from "../core/practice/rules.ts";
import { entryById, practiceWanted } from "../core/practice/store.ts";
import { practiceView } from "../core/practice/view.ts";
import { PracticeWriter } from "../core/practice/writer-queue.ts";
import { refineTooLong } from "../shared/input-caps.ts";
import { readInk } from "../shared/ink.ts";
import { LIBRARIAN_CHANNELS } from "../shared/librarian-api.ts";
import { PRACTICE_CHANNELS as CH, type LadderOfferPlace, type PracticeResult } from "../shared/practice.ts";
import { PRACTICE_CONVERSATION_CHANNELS as VCH } from "../shared/practice-conversation.ts";
import type { ProbeReply } from "../shared/probe.ts";
import { PRACTICE_ITEM_CHANNELS as ICH, REPORT_OUTCOMES, type OpenItemResult, type WorkPatch } from "../shared/practice-item.ts";
import { PRACTICE_LIST_CHANNELS as LCH, PRACTICE_SORTS, type KnowResult, type PracticePageOptions } from "../shared/practice-lists.ts";
import { PRACTICE_SCHEDULE_CHANNELS as SCH, SCHEDULE_COLORS, type ScheduleColor, type ScheduleResult } from "../shared/practice-schedule.ts";
import { GOAL_LEVELS, type GoalLevel } from "../shared/review.ts";
import { backupAfter } from "./backups.ts";
import { errors } from "./error-log.ts";

const isText = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const isId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const SWITCHES = ["outsideSites", "codeBox", "paper", "microphone"] as const;
const no = (reason: string): PracticeResult & { ok: false } => ({ ok: false, reason });
const isLevel = (v: unknown): v is GoalLevel => (GOAL_LEVELS as readonly unknown[]).includes(v);

/** What the app's start and the Librarian call: the planner's and the writer's entry points, behind one object. */
export interface PracticeBridge {
  setUp(subject: string): PracticeResult;
  /** Whether the user wants this course practised (the switch on the course plan's yes page). */
  wanted(subject: string): boolean;
  /** A lesson started a concept: its section's ladders are planned in the background, and the skill may join New. */
  conceptStarted(noteId: string): void;
  conceptsAdded(subject: string): void;
  usageSettingsChanged(): void;
  /** "Plan practice ladders automatically" was turned on or off (Settings > Advanced). */
  autoLaddersChanged(on: boolean): void;
  /** Where a finished lesson's page offers to plan ladders, for the lesson's course and concept; null when it offers none. */
  ladderOffer(subject: string, noteId: string): LadderOfferPlace | null;
  stop(): void;
  /** The reader of the course's files that hold problems: the course's Materials tells it when a file's uses change. */
  files: PracticeFiles;
}

export interface PracticeBridgeHooks {
  /** The user ticked or unticked a file on the yes page: the course's Materials keeps it as the file's use "Problems". */
  onFileTicked?: (subject: string, sourceId: string, ticked: boolean) => void;
  /** Called after what a course's files gave has changed: the Materials page shows it. */
  onFilesChanged?: () => void;
}

/** Tells every window a message, after a short wait so a burst of changes is one message. */
function notifier(channel: string, waitMs: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel);
    }, waitMs);
  };
}

/** The page's options as the window sent them: a known sort, and a list of subject codes and one of sections, or nothing. */
function pageOptionsOf(v: unknown): PracticePageOptions {
  const o = (v ?? {}) as { sort?: unknown; subjects?: unknown; sections?: unknown };
  const sort = (PRACTICE_SORTS as readonly unknown[]).includes(o.sort) ? (o.sort as PracticePageOptions["sort"]) : "best";
  const subjects = Array.isArray(o.subjects) ? o.subjects.filter((s): s is string => isText(s, 4)) : null;
  // A section's key is its subject's code, a stroke and its title (a title runs to 300 characters).
  const sections = Array.isArray(o.sections) ? o.sections.filter((s): s is string => isText(s, 310)) : [];
  return { sort, subjects: subjects === null || subjects.length === 0 ? null : subjects, sections: sections.length === 0 ? null : sections };
}

/**
 * `fakeSchedulerMs` (OTTO_FAKE_SCHEDULER, screenshot tours with model calls off): practice schedules are planned by code after this many
 * milliseconds instead of by the practice scheduler's call.
 */
export function registerPracticeBridge(
  db: StudyDb,
  studyDir: string,
  notes: NoteStore,
  usage?: PlanUsage,
  codeChecking?: CodeChecking,
  fakeSchedulerMs?: number,
  hooks: PracticeBridgeHooks = {},
  figures?: TextFigures,
): PracticeBridge {
  const coursesChanged = notifier(LIBRARIAN_CHANNELS.coursesChanged, 150);
  const practiceChanged = notifier(LCH.practiceChanged, 150);
  const schedulesChanged = notifier(SCH.practiceSchedulesChanged, 150);
  // The schedules are made after the planner exists (they ask it for ladders); a planner change before then has no schedule to tell.
  let schedules: PracticeSchedules | null = null;
  // The card lives on the courses' list, so a planner change is told as a change of the courses too. A schedule waiting for its
  // sections' ladders hears it too, and the Practice page's schedule is drawn again.
  const changed = (): void => {
    coursesChanged();
    practiceChanged();
    schedulesChanged();
    schedules?.laddersChanged();
  };
  const call = codeChecking === undefined ? {} : { call: { codeChecking } };
  const writer = new PracticeWriter({ db, studyDir, notes, ...(usage === undefined ? {} : { usage }), ...call, ...(figures === undefined ? {} : { figures }), onChange: practiceChanged });
  // Doing an item: the user's work, the live hint and judge calls (past the usage stop, because the user pressed them), and the result.
  const doing = new PracticeDoing({
    db,
    studyDir,
    writer,
    ...(usage === undefined ? {} : { usage }),
    // The checking containers the code box runs the user's code in (PD-26); the app never runs it anywhere else.
    ...call,
    onChange: practiceChanged,
    // A backup after a finished item, as after a lesson (PD-34).
    onFinished: () => backupAfter("practice item finished"),
    // A drawing typed in its box's notation is drawn in the figures' drawing tools.
    ...(figures === undefined ? {} : { notations: figures }),
  });
  // The probing conversation and the re-teach (PD-30): the same job as Review's, about one item. They follow the user's press, so the usage stop does not hold them.
  const conversations = new PracticeConversations({
    db,
    studyDir,
    notes,
    writer,
    ...(usage === undefined ? {} : { usage }),
    ...call,
    onChange: practiceChanged,
    // A backup after a conversation and its re-teach were finished, as after a Review sitting (PD-34).
    onFinished: () => backupAfter("practice conversation finished"),
  });
  // The course's files that hold problems, each read in calls of its own into the problem bank (PD-14). The planner waits for them: a plan
  // made while one is being read would not see its problems.
  const files = new PracticeFiles({
    db,
    studyDir,
    ...(usage === undefined ? {} : { usage }),
    ...call,
    onChange: () => {
      changed();
      hooks.onFilesChanged?.();
    },
  });
  const planner = new PracticePlanner({
    db,
    ...(usage === undefined ? {} : { usage }),
    ...call,
    onChange: changed,
    onLaddersPlanned: (ids) => writer.enqueue(ids),
    onConceptStarted: () => writer.rescan(),
    filesBusy: (subject) => files.busy(subject),
    autoLadders: () => autoLadders(db),
  });
  // Practice schedules (M29.7): a goal's missing ladders are planned now, because the user asked for the schedule.
  schedules = new PracticeSchedules({
    db,
    ...(usage === undefined ? {} : { usage }),
    ...call,
    planSection: (subject, section) => planner.planSection(subject, section, "missing"),
    onChange: () => {
      schedulesChanged();
      practiceChanged();
    },
    ...(fakeSchedulerMs === undefined ? {} : { fakeWaitMs: fakeSchedulerMs }),
  });
  const plans = schedules;

  // The window is not trusted to send only what the bridge promises. The words a user types into a Practice box are held to the
  // refine box's length guard, and a longer text is refused with a plain message, never cut.
  const typed = (text: unknown): string | PracticeResult => {
    if (typeof text !== "string") return no("Those words could not be read.");
    const tooLong = refineTooLong(text);
    return tooLong === null ? text : no(tooLong);
  };

  ipcMain.handle(CH.getPractice, () => practiceView(db, { refining: (s) => planner.refining(s) }));
  // Setting Practice up switches it on. The course's files that hold problems are read first, so the plan sees their problems:
  // a course whose Practice was off has read none of them.
  const setUp = (subject: string): PracticeResult => {
    planner.setWanted(subject, true);
    files.syncCourse(subject);
    if (!files.busy(subject)) return planner.setUp(subject);
    void files.whenIdle().then(() => planner.setUp(subject));
    return { ok: true };
  };
  ipcMain.handle(CH.setUpPractice, (_e, subject: unknown): PracticeResult => (isText(subject, 4) ? setUp(subject) : no("That course could not be read.")));
  ipcMain.handle(CH.setPracticeWanted, (_e, subject: unknown, on: unknown) => {
    if (isText(subject, 4) && typeof on === "boolean") planner.setWanted(subject, on);
  });
  ipcMain.handle(CH.refinePractice, (_e, subject: unknown, text: unknown): PracticeResult => {
    const words = typed(text);
    if (!isText(subject, 4) || typeof words !== "string") return typeof words === "string" ? no("That course could not be read.") : words;
    return planner.refine(subject, words);
  });
  ipcMain.handle(CH.askForCapstones, (_e, subject: unknown): PracticeResult => (isText(subject, 4) ? planner.askForCapstones(subject) : no("That course could not be read.")));
  ipcMain.handle(CH.setPracticeRecipe, (_e, subject: unknown, concept: unknown, preset: unknown) => {
    if (isText(subject, 4) && isText(concept, 60) && isText(preset, 40)) planner.setRecipe(subject, concept, preset);
  });
  ipcMain.handle(CH.setPracticeShared, (_e, subject: unknown, concept: unknown, share: unknown) => {
    if (isText(subject, 4) && (concept === null || isText(concept, 60)) && typeof share === "boolean") planner.setShared(subject, concept, share);
  });
  ipcMain.handle(CH.setPracticeSourceTicked, (_e, subject: unknown, url: unknown, ticked: unknown) => {
    if (isText(subject, 4) && isText(url, 2000) && typeof ticked === "boolean") planner.setSourceTicked(subject, url, ticked);
  });
  ipcMain.handle(CH.readPracticeFileAgain, (_e, subject: unknown, id: unknown): PracticeResult => (isText(subject, 4) && isId(id) ? files.readAgain(subject, id) : no("That file could not be read.")));
  ipcMain.handle(CH.setPracticeFileTicked, (_e, subject: unknown, id: unknown, ticked: unknown) => {
    if (!isText(subject, 4) || !isId(id) || typeof ticked !== "boolean") return;
    const file = fileSourceById(db, subject, id);
    if (file !== null && planner.setFileTicked(subject, id, ticked)) hooks.onFileTicked?.(subject, file.fileId, ticked);
  });
  ipcMain.handle(CH.setCapstoneDropped, (_e, subject: unknown, key: unknown, dropped: unknown) => {
    if (isText(subject, 4) && isText(key, 60) && typeof dropped === "boolean") planner.setCapstoneDropped(subject, key, dropped);
  });
  ipcMain.handle(CH.approvePractice, (_e, subject: unknown): PracticeResult => {
    if (!isText(subject, 4)) return no("That course could not be read.");
    try {
      return planner.approve(subject);
    } catch (e) {
      return no(e instanceof Error ? e.message : String(e));
    }
  });
  ipcMain.handle(CH.suggestPracticeSetup, (_e, subject: unknown) => {
    if (isText(subject, 4)) planner.suggestSetup(subject);
  });
  ipcMain.handle(CH.setPracticeSwitch, (_e, subject: unknown, which: unknown, on: unknown) => {
    if (isText(subject, 4) && (SWITCHES as readonly unknown[]).includes(which) && typeof on === "boolean") planner.setSwitch(subject, which as (typeof SWITCHES)[number], on);
  });
  ipcMain.handle(CH.setPracticeWords, (_e, subject: unknown, words: unknown): PracticeResult => {
    const text = typed(words);
    if (!isText(subject, 4)) return no("That course could not be read.");
    if (typeof text !== "string") return text;
    planner.setWords(subject, text);
    return { ok: true };
  });
  ipcMain.handle(CH.addPracticeLink, (_e, subject: unknown, url: unknown, line: unknown): PracticeResult => {
    const text = typed(line);
    if (!isText(subject, 4) || !isText(url, 2000)) return no("That link could not be read.");
    return typeof text === "string" ? planner.addLink(subject, url, text) : text;
  });
  ipcMain.handle(CH.removePracticeLink, (_e, subject: unknown, id: unknown) => {
    if (isText(subject, 4) && typeof id === "number" && Number.isInteger(id)) planner.removeLink(subject, id);
  });
  ipcMain.handle(CH.setPracticeLinkLine, (_e, subject: unknown, id: unknown, line: unknown): PracticeResult => {
    const text = typed(line);
    if (!isText(subject, 4) || typeof id !== "number" || !Number.isInteger(id)) return no("That line could not be read.");
    if (typeof text !== "string") return text;
    planner.setLinkLine(subject, id, text);
    return { ok: true };
  });
  ipcMain.handle(CH.planPracticeSection, (_e, subject: unknown, section: unknown, scope: unknown) => {
    // A window older than this build sends no scope: it asked for the whole section, as it always did.
    if (isText(subject, 4) && isText(section, 200)) planner.planSection(subject, section, scope === "missing" ? "missing" : "all");
  });
  ipcMain.handle(CH.getLadderOffer, (_e, subject: unknown, section: unknown) =>
    isText(subject, 4) && isText(section, 200) ? planner.ladderOfferState(subject, section) : null,
  );
  ipcMain.handle(CH.dismissRecipeNotice, (_e, subject: unknown, entry: unknown) => {
    if (isText(subject, 4) && isText(entry, 60)) planner.dismissRecipeNotice(subject, entry);
  });
  ipcMain.handle(CH.setEntryRecipe, (_e, subject: unknown, entry: unknown, preset: unknown) => {
    if (isText(subject, 4) && isText(entry, 60) && isText(preset, 40)) planner.setEntryRecipe(subject, entry, preset);
  });
  ipcMain.handle(CH.setEntryStart, (_e, subject: unknown, entry: unknown, rung: unknown) => {
    if (!isText(subject, 4) || !isText(entry, 60) || (rung !== null && !(typeof rung === "number" && Number.isInteger(rung)))) return;
    // A moved entry's waiting item was for its old rung: the writer writes it again from the new one.
    const moved = planner.setEntryStart(subject, entry, rung as number | null);
    if (moved !== null) writer.enqueue([moved]);
    practiceChanged();
  });

  // ---- The Practice page, its holder screen and Home's card (PD-22, PD-36) -----------------------------------
  ipcMain.handle(LCH.getPracticePage, (_e, options: unknown) => {
    writer.rescanIfNewDay();
    return practicePage({ db, writer }, pageOptionsOf(options));
  });
  ipcMain.handle(LCH.getHomePractice, () => {
    writer.rescanIfNewDay();
    return homePractice({ db, writer });
  });
  ipcMain.handle(LCH.openPracticeEntry, async (_e, entryId: unknown): Promise<OpenItemResult> => {
    if (!isId(entryId)) return no("That row could not be read.");
    const opened = await writer.openItem(entryId);
    const entry = entryById(db, entryId);
    if (!opened.ok || entry === null) return no(opened.ok ? "That entry is not there any more." : opened.message);
    return { ok: true, item: itemScreen(db, entry, opened.item) };
  });
  ipcMain.handle(LCH.practiceTooEasy, (_e, entryId: unknown): PracticeResult => {
    if (!isId(entryId)) return no("That row could not be read.");
    try {
      tooEasy({ db }, entryId);
    } catch (e) {
      if (e instanceof PracticeRefused) return no(e.message);
      throw e;
    }
    // The next rung's item is written at once; a capstone may have opened.
    writer.enqueue([entryId]);
    writer.rescan();
    practiceChanged();
    return { ok: true };
  });
  ipcMain.handle(LCH.practiceKnowThis, (_e, entryId: unknown): KnowResult => {
    if (!isId(entryId)) return no("That row could not be read.");
    try {
      const effect = knowThis({ db }, entryId);
      practiceChanged();
      return { ok: true, wordId: effect.wordId, nextDue: nextUpkeepOf({ db }, entryId) };
    } catch (e) {
      if (e instanceof PracticeRefused) return no(e.message);
      throw e;
    }
  });
  ipcMain.handle(LCH.undoPracticeKnowThis, (_e, wordId: unknown): PracticeResult => {
    if (!isId(wordId)) return no("That could not be read.");
    try {
      undoKnowThis({ db }, wordId);
      practiceChanged();
      return { ok: true };
    } catch (e) {
      if (e instanceof PracticeRefused) return no(e.message);
      throw e;
    }
  });

  // ---- Doing an item (PD-24, PD-25, PD-28) ---------------------------------------------------------------------------
  // The window is not trusted to send only what the bridge promises: ids are whole numbers, text is text, and a patch is read field by field.
  const patchOf = (v: unknown): WorkPatch | null => {
    if (typeof v !== "object" || v === null) return null;
    const o = v as Record<string, unknown>;
    const patch: WorkPatch = {};
    if (o["seconds"] !== undefined) {
      if (typeof o["seconds"] !== "number" || !Number.isFinite(o["seconds"])) return null;
      patch.seconds = o["seconds"];
    }
    for (const key of ["code", "finalAnswer", "words"] as const) {
      if (o[key] === undefined) continue;
      if (typeof o[key] !== "string") return null;
      patch[key] = o[key];
    }
    // A final answer's parts are held to the item's own box where the item is known (PracticeDoing.saveWork, answer-record.ts).
    if (o["finalRecord"] !== undefined) {
      if (typeof o["finalRecord"] !== "object" || o["finalRecord"] === null) return null;
      patch.finalRecord = o["finalRecord"] as NonNullable<WorkPatch["finalRecord"]>;
    }
    if (o["ink"] !== undefined) {
      const ink = o["ink"] === null ? null : readInk(o["ink"]);
      if (o["ink"] !== null && ink === null) return null;
      patch.ink = ink;
    }
    if (o["outcome"] !== undefined) {
      if (o["outcome"] !== null && !(REPORT_OUTCOMES as readonly unknown[]).includes(o["outcome"])) return null;
      patch.outcome = o["outcome"] as NonNullable<WorkPatch["outcome"]> | null;
    }
    if (o["minutes"] !== undefined) {
      if (o["minutes"] !== null && (typeof o["minutes"] !== "number" || !Number.isFinite(o["minutes"]) || o["minutes"] < 0)) return null;
      patch.minutes = o["minutes"] as number | null;
    }
    if (o["skipCheck"] !== undefined) {
      if (typeof o["skipCheck"] !== "boolean") return null;
      patch.skipCheck = o["skipCheck"];
    }
    return patch;
  };
  const unread = { ok: false, reason: "That could not be read." } as const;
  ipcMain.handle(ICH.savePracticeStatement, (_e, itemId: unknown, text: unknown) => (isId(itemId) && typeof text === "string" ? doing.saveStatement(itemId, text) : unread));
  ipcMain.handle(ICH.savePracticeWork, (_e, itemId: unknown, patch: unknown) => {
    const read = patchOf(patch);
    return isId(itemId) && read !== null ? doing.saveWork(itemId, read) : unread;
  });
  ipcMain.handle(ICH.addPracticeImage, (_e, itemId: unknown, name: unknown, bytes: unknown) =>
    isId(itemId) && typeof name === "string" && bytes instanceof Uint8Array ? doing.addImage(itemId, name, bytes) : unread,
  );
  ipcMain.handle(ICH.savePracticeInkPages, (_e, itemId: unknown, pages: unknown) =>
    isId(itemId) && Array.isArray(pages) && pages.every((p) => p instanceof Uint8Array) ? doing.saveInkPages(itemId, pages as Uint8Array[]) : unread,
  );
  ipcMain.handle(ICH.savePracticeAnswerPicture, (_e, itemId: unknown, picture: unknown) =>
    isId(itemId) && (picture === null || picture instanceof Uint8Array) ? doing.saveAnswerPicture(itemId, picture) : unread,
  );
  ipcMain.handle(ICH.drawPracticeNotation, (_e, itemId: unknown, text: unknown) =>
    isId(itemId) && typeof text === "string" ? doing.drawNotation(itemId, text) : { ok: false, reason: "That could not be read.", unavailable: false },
  );
  ipcMain.handle(ICH.savePracticeTypedPicture, (_e, itemId: unknown) => (isId(itemId) ? doing.saveTypedPicture(itemId) : unread));
  ipcMain.handle(ICH.getPracticeFigure, (_e, itemId: unknown) => (isId(itemId) ? doing.figureData(itemId) : null));
  ipcMain.handle(ICH.removePracticeImage, (_e, itemId: unknown, imageId: unknown) => (isId(itemId) && isId(imageId) ? doing.removeImage(itemId, imageId) : unread));
  ipcMain.handle(ICH.getPracticeImage, (_e, itemId: unknown, imageId: unknown) => (isId(itemId) && isId(imageId) ? doing.imageData(itemId, imageId) : null));
  ipcMain.handle(ICH.askPracticeHint, (_e, itemId: unknown, stuck: unknown) => (isId(itemId) && typeof stuck === "string" ? doing.hint(itemId, stuck) : unread));
  ipcMain.handle(ICH.showPracticeNudge, (_e, itemId: unknown) => (isId(itemId) ? doing.nudge(itemId) : unread));
  ipcMain.handle(ICH.openPracticeStudy, (_e, itemId: unknown) => (isId(itemId) ? doing.study(itemId) : unread));
  const unreadReport = { ...unread, saved: false } as const;
  ipcMain.handle(ICH.givePracticeUp, (_e, itemId: unknown) => (isId(itemId) ? doing.giveUp(itemId) : unreadReport));
  ipcMain.handle(ICH.reportPracticeBack, (_e, itemId: unknown) => (isId(itemId) ? doing.report(itemId) : unreadReport));
  ipcMain.handle(ICH.submitPracticeAnswer, (_e, itemId: unknown) => (isId(itemId) ? doing.submit(itemId) : unreadReport));
  ipcMain.handle(ICH.getPracticeCodeBox, (_e, itemId: unknown) => (isId(itemId) ? doing.codeBox(itemId) : { ready: false, reason: "no_container", text: "That could not be read." }));
  ipcMain.handle(ICH.runPracticeTests, (_e, itemId: unknown) => (isId(itemId) ? doing.runTests(itemId) : unread));
  ipcMain.handle(ICH.revealPracticeSketch, (_e, itemId: unknown) => (isId(itemId) ? doing.reveal(itemId) : unread));
  ipcMain.handle(ICH.savePracticeTicks, (_e, itemId: unknown, ticks: unknown) =>
    isId(itemId) && Array.isArray(ticks) && ticks.every((n) => typeof n === "number") ? doing.saveTicks(itemId, ticks as number[]) : unread,
  );
  ipcMain.handle(ICH.finishPracticeTicks, (_e, itemId: unknown) => (isId(itemId) ? doing.finishTicks(itemId) : unreadReport));
  ipcMain.handle(ICH.backPracticeToRung, (_e, findingId: unknown) => (isId(findingId) ? doing.backToRung(findingId) : unread));
  ipcMain.handle(ICH.retryPracticeJudge, (_e, itemId: unknown, how: unknown) =>
    isId(itemId) && (how === "again" || how === "skip" || how === "nothing") ? doing.retryJudge(itemId, how) : unreadReport,
  );
  ipcMain.handle(ICH.markPracticeBroken, (_e, itemId: unknown, reason: unknown) => (isId(itemId) && typeof reason === "string" ? doing.broken(itemId, reason) : unread));
  ipcMain.handle(ICH.getPracticeResult, (_e, attemptId: unknown) => (isId(attemptId) ? doing.result(attemptId) : unread));
  ipcMain.handle(ICH.choosePracticeAfterHints, (_e, attemptId: unknown, choice: unknown) => (isId(attemptId) && (choice === "same" || choice === "up") ? doing.choose(attemptId, choice) : unread));
  ipcMain.handle(ICH.writePracticeReference, (_e, attemptId: unknown) => (isId(attemptId) ? doing.writeReference(attemptId) : unread));
  ipcMain.handle(ICH.savePracticeResultStatement, (_e, attemptId: unknown, text: unknown) => (isId(attemptId) && typeof text === "string" ? doing.saveResultStatement(attemptId, text) : unread));
  ipcMain.handle(ICH.leavePracticeResult, (_e, entryId: unknown) => {
    if (isId(entryId)) doing.leaveResult(entryId);
  });

  // ---- Probing and re-teaching, and contests (PD-28, PD-30) --------------------------------------------------------
  const none = { kind: "none" } as const;
  ipcMain.handle(VCH.startPracticeConversation, (_e, attemptId: unknown, findingId: unknown) =>
    isId(attemptId) && (findingId === null || isId(findingId)) ? conversations.start(attemptId, findingId) : unread,
  );
  ipcMain.handle(VCH.getPracticeConversation, () => conversations.view());
  ipcMain.handle(VCH.replyPracticeConversation, (_e, sessionId: unknown, turnNumber: unknown, reply: unknown, thinking: unknown) =>
    isId(sessionId) && isId(turnNumber) && typeof reply === "object" && reply !== null ? conversations.reply(sessionId, turnNumber, reply as ProbeReply, typeof thinking === "string" ? thinking : "") : none,
  );
  ipcMain.handle(VCH.continuePracticeConversation, (_e, sessionId: unknown) => (isId(sessionId) ? conversations.continue(sessionId) : none));
  ipcMain.handle(VCH.teachMeNowPractice, (_e, sessionId: unknown) => (isId(sessionId) ? conversations.teachMeNow(sessionId) : none));
  ipcMain.handle(VCH.writePracticeReteach, (_e, sessionId: unknown) => (isId(sessionId) ? conversations.writeReteach(sessionId) : none));
  ipcMain.handle(VCH.leavePracticeConversation, (_e, sessionId: unknown) => (isId(sessionId) ? conversations.leave(sessionId) : none));
  ipcMain.handle(VCH.finishPracticeReteach, (_e, reteachId: unknown) => (isId(reteachId) ? conversations.finishReteach(reteachId) : none));
  ipcMain.handle(VCH.takePracticeBack, (_e, conversationId: unknown) => (isId(conversationId) ? conversations.takeBack(conversationId) : unread));
  ipcMain.handle(VCH.contestPracticeVerdict, (_e, attemptId: unknown, argument: unknown) => {
    if (!isId(attemptId) || typeof argument !== "string") return unread;
    const words = typed(argument);
    return typeof words === "string" ? doing.contest(attemptId, words) : words;
  });

  // ---- Practice schedules (M29.7) ------------------------------------------------------------------------------------
  // The window is not trusted to send only what the bridge promises: goal ids are whole numbers and a level is one of the three.
  const noSchedule: ScheduleResult = { ok: false, reason: "That could not be read." };
  ipcMain.handle(SCH.getPracticeSchedules, () => plans.view());
  ipcMain.handle(SCH.makePracticeSchedule, (_e, goalId: unknown, level: unknown) => (isId(goalId) && isLevel(level) ? plans.make(goalId, level) : noSchedule));
  ipcMain.handle(SCH.setScheduleLevel, (_e, goalId: unknown, level: unknown) => (isId(goalId) && isLevel(level) ? plans.setLevel(goalId, level) : noSchedule));
  ipcMain.handle(SCH.setScheduleMinutes, (_e, goalId: unknown, minutes: unknown) =>
    isId(goalId) && (minutes === null || typeof minutes === "number") ? plans.setMinutes(goalId, minutes) : noSchedule,
  );
  ipcMain.handle(SCH.showPracticeSchedule, (_e, goalId: unknown) => (goalId === null || isId(goalId) ? plans.show(goalId) : noSchedule));
  ipcMain.handle(SCH.planScheduleAgain, (_e, goalId: unknown) => (isId(goalId) ? plans.planAgain(goalId) : noSchedule));
  ipcMain.handle(SCH.setScheduleColor, (_e, goalId: unknown, color: unknown) =>
    isId(goalId) && (SCHEDULE_COLORS as readonly unknown[]).includes(color) ? plans.setColor(goalId, color as ScheduleColor) : noSchedule,
  );
  ipcMain.handle(SCH.removePracticeSchedule, (_e, goalId: unknown) => (isId(goalId) ? plans.remove(goalId) : noSchedule));

  // A plan or a section that was running when the app last closed is shown as stopped; sections that waited go on; entries without
  // a next item are written for. A schedule that was being planned is shown as stopped too.
  plans.start();
  planner.start();
  files.start();
  try {
    writer.rescan();
  } catch (e) {
    // A study record the rescan cannot read is the user's to see when they open Practice; the app still starts.
    errors.report("Practice's first scan", e);
  }
  return {
    setUp: (subject) => planner.setUp(subject),
    wanted: (subject) => practiceWanted(db, subject),
    conceptStarted: (noteId) => {
      planner.conceptStarted(noteId);
      // A lesson taken (or a section marked as studied before) moves a schedule's next step on.
      schedulesChanged();
    },
    conceptsAdded: (subject) => planner.conceptsAdded(subject),
    usageSettingsChanged: () => {
      planner.usageSettingsChanged();
      writer.usageSettingsChanged();
    },
    autoLaddersChanged: (on) => planner.autoLaddersChanged(on),
    ladderOffer: (subject, noteId) => planner.ladderOffer(subject, noteId),
    stop: () => {
      plans.stop();
      planner.stop();
      writer.stop();
    },
    files,
  };
}
