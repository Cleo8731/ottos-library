// The figures' part of the preload bridge (see src/shared/figures.ts).
import type { IpcRenderer } from "electron";
import { FIGURES_CHANNELS as CH, type FiguresApi, type FiguresView } from "../shared/figures.ts";

export function figuresApi(ipc: IpcRenderer): FiguresApi {
  return {
    getFiguresOf: (owner) => ipc.invoke(CH.figuresOf, owner),
    drawFigureAgain: (owner, figureId) => ipc.invoke(CH.drawAgain, owner, figureId),
    drawFailedFigures: (owner) => ipc.invoke(CH.drawFailed, owner),
    redrawFigure: (owner, figureId, words) => ipc.invoke(CH.redraw, owner, figureId, words),
    keepFigure: (owner, figureId) => ipc.invoke(CH.keep, owner, figureId),
    getFigureWords: (subject) => ipc.invoke(CH.getWords, subject),
    setFigureWords: (subject, words) => ipc.invoke(CH.setWords, subject, words),
    getFigures: () => ipc.invoke(CH.get),
    getFigureTools: () => ipc.invoke(CH.getTools),
    startDockerForFigures: () => ipc.invoke(CH.startDocker),
    onFiguresChanged: (listener) => {
      const handler = (_event: unknown, view: FiguresView): void => listener(view);
      ipc.on(CH.changed, handler);
      return () => void ipc.removeListener(CH.changed, handler);
    },
  };
}
