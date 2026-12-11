// The formula pass's part of the preload bridge (see src/shared/formula-pass.ts).
import type { IpcRenderer } from "electron";
import { FORMULA_PASS_CHANNELS as CH, type FormulaPassApi, type FormulaPassView } from "../shared/formula-pass.ts";

export function formulaPassApi(ipc: IpcRenderer): FormulaPassApi {
  return {
    getFormulaPass: () => ipc.invoke(CH.get),
    startFormulaPass: () => ipc.invoke(CH.start),
    dismissFormulaPass: () => ipc.invoke(CH.dismiss),
    onFormulaPassChanged: (listener) => {
      const handler = (_event: unknown, view: FormulaPassView): void => listener(view);
      ipc.on(CH.changed, handler);
      return () => void ipc.removeListener(CH.changed, handler);
    },
  };
}
