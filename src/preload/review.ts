// Review's part of the preload bridge (see src/shared/review-session.ts).
import type { IpcRenderer } from "electron";
import { REVIEW_CHANNELS as CH, type ReviewApi } from "../shared/review-session.ts";

export function reviewApi(ipc: IpcRenderer): ReviewApi {
  return {
    getReviewOverview: () => ipc.invoke(CH.getReviewOverview),
    startReview: (choice) => ipc.invoke(CH.startReview, choice),
    resumeReview: (id) => ipc.invoke(CH.resumeReview, id),
    getReviewView: (id) => ipc.invoke(CH.getReviewView, id),
    getReviewEnd: (id) => ipc.invoke(CH.getReviewEnd, id),
    submitReviewAnswer: (answerId, response) => ipc.invoke(CH.submitReviewAnswer, answerId, response),
    skipReviewQuestion: (answerId) => ipc.invoke(CH.skipReviewQuestion, answerId),
    undoReviewSkip: (answerId) => ipc.invoke(CH.undoReviewSkip, answerId),
    cornerBackToNormal: (noteId) => ipc.invoke(CH.cornerBackToNormal, noteId),
    cornerSeeMoreOften: (noteId) => ipc.invoke(CH.cornerSeeMoreOften, noteId),
    finishQuizForNow: (sessionId) => ipc.invoke(CH.finishQuizForNow, sessionId),
    setReviewTick: (sessionId, noteId, ticked, note) => ipc.invoke(CH.setReviewTick, sessionId, noteId, ticked, note),
    keyIsWrong: (sessionId, answerId, line) => ipc.invoke(CH.keyIsWrong, sessionId, answerId, line),
    continueReview: (sessionId) => ipc.invoke(CH.continueReview, sessionId),
    probeReply: (sessionId, turnNumber, reply, thinking) => ipc.invoke(CH.probeReply, sessionId, turnNumber, reply, thinking),
    probeContinue: (sessionId) => ipc.invoke(CH.probeContinue, sessionId),
    teachMeNow: (sessionId) => ipc.invoke(CH.teachMeNow, sessionId),
    writeReteach: (sessionId) => ipc.invoke(CH.writeReteach, sessionId),
    saveReteachProgress: (reteachId, unitAt, answers) => ipc.invoke(CH.saveReteachProgress, reteachId, unitAt, answers),
    finishReteach: (reteachId) => ipc.invoke(CH.finishReteach, reteachId),
    leaveConversation: (sessionId) => ipc.invoke(CH.leaveConversation, sessionId),
    reviewScreenLeft: (sessionId) => ipc.invoke(CH.reviewScreenLeft, sessionId),
    homeOpened: () => ipc.invoke(CH.homeOpened),
    getHomeReview: () => ipc.invoke(CH.getHomeReview),
    tryWritingAgain: (code) => ipc.invoke(CH.tryWritingAgain, code),
    getGoalProgress: () => ipc.invoke(CH.getGoalProgress),
    getReviewWhy: () => ipc.invoke(CH.getReviewWhy),
    getHomeLessons: () => ipc.invoke(CH.getHomeLessons),
    onReviewChanged: (callback) => {
      const handler = (): void => callback();
      ipc.on(CH.reviewChanged, handler);
      return () => void ipc.removeListener(CH.reviewChanged, handler);
    },
  };
}
