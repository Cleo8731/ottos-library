// Practice's part of the preload bridge (see src/shared/practice.ts).
import type { IpcRenderer } from "electron";
import { PRACTICE_CHANNELS as CH, type PracticeApi } from "../shared/practice.ts";
import { PRACTICE_CONVERSATION_CHANNELS as VCH, type PracticeConversationApi } from "../shared/practice-conversation.ts";
import { PRACTICE_ITEM_CHANNELS as ICH, type PracticeItemApi } from "../shared/practice-item.ts";
import { PRACTICE_LIST_CHANNELS as LCH, type PracticeListsApi } from "../shared/practice-lists.ts";
import { PRACTICE_SCHEDULE_CHANNELS as SCH, type PracticeScheduleApi } from "../shared/practice-schedule.ts";

export function practiceApi(ipc: IpcRenderer): PracticeApi & PracticeListsApi & PracticeItemApi & PracticeConversationApi & PracticeScheduleApi {
  return {
    getPracticeSchedules: () => ipc.invoke(SCH.getPracticeSchedules),
    makePracticeSchedule: (goalId, level) => ipc.invoke(SCH.makePracticeSchedule, goalId, level),
    setScheduleLevel: (goalId, level) => ipc.invoke(SCH.setScheduleLevel, goalId, level),
    setScheduleMinutes: (goalId, minutes) => ipc.invoke(SCH.setScheduleMinutes, goalId, minutes),
    showPracticeSchedule: (goalId) => ipc.invoke(SCH.showPracticeSchedule, goalId),
    planScheduleAgain: (goalId) => ipc.invoke(SCH.planScheduleAgain, goalId),
    setScheduleColor: (goalId, color) => ipc.invoke(SCH.setScheduleColor, goalId, color),
    removePracticeSchedule: (goalId) => ipc.invoke(SCH.removePracticeSchedule, goalId),
    onPracticeSchedulesChanged: (callback) => {
      const listener = (): void => callback();
      ipc.on(SCH.practiceSchedulesChanged, listener);
      return () => void ipc.removeListener(SCH.practiceSchedulesChanged, listener);
    },
    getPractice: () => ipc.invoke(CH.getPractice),
    setUpPractice: (subject) => ipc.invoke(CH.setUpPractice, subject),
    setPracticeWanted: (subject, on) => ipc.invoke(CH.setPracticeWanted, subject, on),
    refinePractice: (subject, text) => ipc.invoke(CH.refinePractice, subject, text),
    askForCapstones: (subject) => ipc.invoke(CH.askForCapstones, subject),
    setPracticeRecipe: (subject, concept, preset) => ipc.invoke(CH.setPracticeRecipe, subject, concept, preset),
    setPracticeSourceTicked: (subject, url, ticked) => ipc.invoke(CH.setPracticeSourceTicked, subject, url, ticked),
    readPracticeFileAgain: (subject, id) => ipc.invoke(CH.readPracticeFileAgain, subject, id),
    readAllPracticeFilesAgain: (subject) => ipc.invoke(CH.readAllPracticeFilesAgain, subject),
    retryPracticeSections: (sections) => ipc.invoke(CH.retryPracticeSections, sections),
    setPracticeFileTicked: (subject, id, ticked) => ipc.invoke(CH.setPracticeFileTicked, subject, id, ticked),
    setCapstoneDropped: (subject, key, dropped) => ipc.invoke(CH.setCapstoneDropped, subject, key, dropped),
    approvePractice: (subject) => ipc.invoke(CH.approvePractice, subject),
    setPracticeSwitch: (subject, which, on) => ipc.invoke(CH.setPracticeSwitch, subject, which, on),
    suggestPracticeSetup: (subject) => ipc.invoke(CH.suggestPracticeSetup, subject),
    setPracticeWords: (subject, words) => ipc.invoke(CH.setPracticeWords, subject, words),
    addPracticeLink: (subject, url, line) => ipc.invoke(CH.addPracticeLink, subject, url, line),
    removePracticeLink: (subject, id) => ipc.invoke(CH.removePracticeLink, subject, id),
    setPracticeLinkLine: (subject, id, line) => ipc.invoke(CH.setPracticeLinkLine, subject, id, line),
    planPracticeSection: (subject, section, scope) => ipc.invoke(CH.planPracticeSection, subject, section, scope),
    getLadderOffer: (subject, section) => ipc.invoke(CH.getLadderOffer, subject, section),
    dismissRecipeNotice: (subject, entry) => ipc.invoke(CH.dismissRecipeNotice, subject, entry),
    setEntryRecipe: (subject, entry, preset) => ipc.invoke(CH.setEntryRecipe, subject, entry, preset),
    setEntryStart: (subject, entry, rung) => ipc.invoke(CH.setEntryStart, subject, entry, rung),
    savePracticeStatement: (itemId, text) => ipc.invoke(ICH.savePracticeStatement, itemId, text),
    savePracticeWork: (itemId, patch) => ipc.invoke(ICH.savePracticeWork, itemId, patch),
    addPracticeImage: (itemId, name, bytes) => ipc.invoke(ICH.addPracticeImage, itemId, name, bytes),
    removePracticeImage: (itemId, imageId) => ipc.invoke(ICH.removePracticeImage, itemId, imageId),
    savePracticeInkPages: (itemId, pages) => ipc.invoke(ICH.savePracticeInkPages, itemId, pages),
    savePracticeAnswerPicture: (itemId, picture) => ipc.invoke(ICH.savePracticeAnswerPicture, itemId, picture),
    drawPracticeNotation: (itemId, text) => ipc.invoke(ICH.drawPracticeNotation, itemId, text),
    savePracticeTypedPicture: (itemId) => ipc.invoke(ICH.savePracticeTypedPicture, itemId),
    getPracticeImage: (itemId, imageId) => ipc.invoke(ICH.getPracticeImage, itemId, imageId),
    getPracticeFigure: (itemId) => ipc.invoke(ICH.getPracticeFigure, itemId),
    askPracticeHint: (itemId, stuck) => ipc.invoke(ICH.askPracticeHint, itemId, stuck),
    showPracticeNudge: (itemId) => ipc.invoke(ICH.showPracticeNudge, itemId),
    openPracticeStudy: (itemId) => ipc.invoke(ICH.openPracticeStudy, itemId),
    givePracticeUp: (itemId) => ipc.invoke(ICH.givePracticeUp, itemId),
    reportPracticeBack: (itemId) => ipc.invoke(ICH.reportPracticeBack, itemId),
    submitPracticeAnswer: (itemId) => ipc.invoke(ICH.submitPracticeAnswer, itemId),
    getPracticeCodeBox: (itemId) => ipc.invoke(ICH.getPracticeCodeBox, itemId),
    runPracticeTests: (itemId) => ipc.invoke(ICH.runPracticeTests, itemId),
    revealPracticeSketch: (itemId) => ipc.invoke(ICH.revealPracticeSketch, itemId),
    savePracticeTicks: (itemId, ticks) => ipc.invoke(ICH.savePracticeTicks, itemId, ticks),
    finishPracticeTicks: (itemId) => ipc.invoke(ICH.finishPracticeTicks, itemId),
    backPracticeToRung: (findingId) => ipc.invoke(ICH.backPracticeToRung, findingId),
    retryPracticeJudge: (itemId, how) => ipc.invoke(ICH.retryPracticeJudge, itemId, how),
    markPracticeBroken: (itemId, reason) => ipc.invoke(ICH.markPracticeBroken, itemId, reason),
    getPracticeResult: (attemptId) => ipc.invoke(ICH.getPracticeResult, attemptId),
    choosePracticeAfterHints: (attemptId, choice) => ipc.invoke(ICH.choosePracticeAfterHints, attemptId, choice),
    writePracticeReference: (attemptId) => ipc.invoke(ICH.writePracticeReference, attemptId),
    savePracticeResultStatement: (attemptId, text) => ipc.invoke(ICH.savePracticeResultStatement, attemptId, text),
    leavePracticeResult: (entryId) => ipc.invoke(ICH.leavePracticeResult, entryId),
    startPracticeConversation: (attemptId, findingId) => ipc.invoke(VCH.startPracticeConversation, attemptId, findingId),
    getPracticeConversation: () => ipc.invoke(VCH.getPracticeConversation),
    replyPracticeConversation: (sessionId, turnNumber, reply, thinking) => ipc.invoke(VCH.replyPracticeConversation, sessionId, turnNumber, reply, thinking),
    continuePracticeConversation: (sessionId) => ipc.invoke(VCH.continuePracticeConversation, sessionId),
    teachMeNowPractice: (sessionId) => ipc.invoke(VCH.teachMeNowPractice, sessionId),
    writePracticeReteach: (sessionId) => ipc.invoke(VCH.writePracticeReteach, sessionId),
    leavePracticeConversation: (sessionId) => ipc.invoke(VCH.leavePracticeConversation, sessionId),
    finishPracticeReteach: (reteachId) => ipc.invoke(VCH.finishPracticeReteach, reteachId),
    takePracticeBack: (conversationId) => ipc.invoke(VCH.takePracticeBack, conversationId),
    contestPracticeVerdict: (attemptId, argument) => ipc.invoke(VCH.contestPracticeVerdict, attemptId, argument),
    getPracticePage: (options) => ipc.invoke(LCH.getPracticePage, options),
    openPracticeEntry: (entryId) => ipc.invoke(LCH.openPracticeEntry, entryId),
    retryPracticeItems: (entryIds) => ipc.invoke(LCH.retryPracticeItems, entryIds),
    practiceTooEasy: (entryId) => ipc.invoke(LCH.practiceTooEasy, entryId),
    practiceKnowThis: (entryId) => ipc.invoke(LCH.practiceKnowThis, entryId),
    undoPracticeKnowThis: (wordId) => ipc.invoke(LCH.undoPracticeKnowThis, wordId),
    getHomePractice: () => ipc.invoke(LCH.getHomePractice),
    onPracticeChanged: (callback) => {
      const handler = (): void => callback();
      ipc.on(LCH.practiceChanged, handler);
      return () => void ipc.removeListener(LCH.practiceChanged, handler);
    },
  };
}
