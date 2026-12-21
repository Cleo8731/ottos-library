// A press can change several views at once. Reading a file for Practice, for example, also changes Materials.
// Collect just the channels touched by the press, across bridges, and send each once when its handler returns.
import { BrowserWindow, ipcMain } from "electron";

const timers = new Map<string, ReturnType<typeof setTimeout>>();
let pressed: Set<string> | null = null;

function send(channel: string): void {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel);
}

/** Background changes share the first change's timer. A press includes any pending change on the same channel. */
export function notifier(channel: string, waitMs = 150): () => void {
  return () => {
    if (pressed !== null) {
      pressed.add(channel);
    } else if (!timers.has(channel)) {
      timers.set(channel, setTimeout(() => {
        timers.delete(channel);
        send(channel);
      }, waitMs));
    }
  };
}

/** Only the synchronous change belongs to the press. A job it starts, or other work during an await, keeps its usual wait. */
export function fromPress<T>(change: () => T): T {
  if (pressed !== null) return change();
  const channels = new Set<string>();
  pressed = channels;
  try {
    return change();
  } finally {
    pressed = null;
    for (const channel of channels) {
      clearTimeout(timers.get(channel));
      timers.delete(channel);
      send(channel);
    }
  }
}

export function handlePress(channel: string, handler: Parameters<typeof ipcMain.handle>[1]): void {
  ipcMain.handle(channel, (event, ...args) => fromPress(() => handler(event, ...args)));
}
