// Signing in to Claude, the main process's side: the sign-in service (src/core/calls/sign-in-service.ts), what the window may ask of
// it, and the push of each change to the window.
import { BrowserWindow, ipcMain } from "electron";
import { SignInService, type SignInServiceDeps } from "../core/calls/sign-in-service.ts";
import { SIGN_IN_CHANNELS as CH, type SignInView } from "../shared/sign-in.ts";

export function registerSignInBridge(deps: Omit<SignInServiceDeps, "onChange">): SignInService {
  const service = new SignInService({
    ...deps,
    onChange: (view: SignInView) => {
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(CH.signInChanged, view);
    },
  });
  ipcMain.handle(CH.getSignIn, (): SignInView => service.view());
  ipcMain.handle(CH.startSignIn, (): SignInView => {
    service.start();
    return service.view();
  });
  // The window is not trusted to send only what the bridge promises.
  ipcMain.handle(CH.sendSignInCode, (_event, code: unknown): void => {
    if (typeof code === "string") service.sendCode(code);
  });
  ipcMain.handle(CH.cancelSignIn, (): void => service.cancel());
  return service;
}
