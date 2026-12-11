// The Claude sign-in's part of the preload bridge (see src/shared/sign-in.ts).
import type { IpcRenderer } from "electron";
import { SIGN_IN_CHANNELS as CH, type SignInApi, type SignInView } from "../shared/sign-in.ts";

export function signInApi(ipc: IpcRenderer): SignInApi {
  return {
    getSignIn: () => ipc.invoke(CH.getSignIn),
    startSignIn: () => ipc.invoke(CH.startSignIn),
    sendSignInCode: (code) => ipc.invoke(CH.sendSignInCode, code),
    cancelSignIn: () => ipc.invoke(CH.cancelSignIn),
    onSignInChanged: (listener) => {
      const handler = (_event: unknown, view: SignInView): void => listener(view);
      ipc.on(CH.signInChanged, handler);
      return () => void ipc.removeListener(CH.signInChanged, handler);
    },
  };
}
