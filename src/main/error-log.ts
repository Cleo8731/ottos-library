// Wires the app's errors log (src/core/error-log.ts) to the places where an error would otherwise only be printed, or
// lost: the main process, each handler of a request from the window, and the window's own page.
import { app, ipcMain } from "electron";
import { ErrorLog } from "../core/error-log.ts";
import { CHANNELS } from "../shared/api.ts";

/** The one errors log of this run of the app. */
export const errors = new ErrorLog();

/**
 * Starts the watching. It runs once, before any bridge registers a handler, so every handler is covered. Nothing here
 * changes what the app does with an error: a handler's error still reaches the page that asked, and an error in the
 * main process still ends as it did before.
 */
export function watchForErrors(): void {
  // The "monitor" event sees an uncaught error without taking it over.
  process.on("uncaughtExceptionMonitor", (error) => errors.report("main", error));
  // Electron prints a promise's unhandled failure and goes on; a listener must print it itself.
  process.on("unhandledRejection", (reason) => {
    errors.report("main, a promise nobody waited for", reason);
    console.error(reason);
  });

  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) =>
    handle(channel, async (event, ...args) => {
      try {
        return (await listener(event, ...args)) as unknown;
      } catch (e) {
        errors.report(`handler ${channel}`, e);
        throw e;
      }
    });

  // The page reports its own uncaught errors (src/renderer/main.tsx). The window is not trusted to send only text.
  ipcMain.on(CHANNELS.pageError, (_event, message: unknown, detail: unknown): void => {
    if (typeof message !== "string") return;
    const error = new Error(message);
    error.stack = typeof detail === "string" ? detail : "";
    errors.report("page", error);
  });

  app.on("render-process-gone", (_event, _contents, details) => errors.report("page", `the page's process ended: ${details.reason} (exit code ${details.exitCode})`));
  app.on("child-process-gone", (_event, details) => errors.report("main", `a ${details.type} process ended: ${details.reason} (exit code ${details.exitCode})`));
}
