// The log's part of the preload bridge (see src/shared/problems.ts).
import type { IpcRenderer } from "electron";
import { PROBLEMS_CHANNELS as CH, type ProblemsApi } from "../shared/problems.ts";

export function problemsApi(ipc: IpcRenderer): ProblemsApi {
  return {
    getProblems: () => ipc.invoke(CH.getProblems),
  };
}
