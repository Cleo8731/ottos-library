// "Screenshot mode": how the main process starts the window when the app is photographed by
// scripts/capture-screens.ts (the design tours, `npm run shots:design`). It changes nothing for the
// normal app: every function here answers "no change" unless OTTO_SHOTS=1 is in the environment.
//
// The signal is OTTO_SHOTS=1, which capture-screens.ts sets for the copy of the app it starts. A
// screenshot run needs two things the normal app does not:
//  - The window keeps drawing while another window covers it or while it sits off screen. Windows and
//    Chromium (the engine inside Electron) stop drawing a covered window, and a screenshot then waits
//    for ever. So the occlusion check and the background slowing-down are switched off.
//  - Nobody can disturb the shot. The window opens off screen, without taking focus, without a taskbar
//    button, ignoring the mouse and unable to take the keyboard, so the user's own clicks, typing or
//    pointer cannot reach the page and the window never covers their work.
import type { BrowserWindowConstructorOptions } from "electron";

/** The environment variable that puts the app into screenshot mode when it is "1". */
export const SHOTS_ENV = "OTTO_SHOTS";

type Env = Readonly<Record<string, string | undefined>>;

/** True when this copy of the app is started for screenshots. */
export function shotsMode(env: Env = process.env): boolean {
  return env[SHOTS_ENV] === "1";
}

/** A command-line switch for Chromium: its name and, for some, a value. */
export interface Switch {
  name: string;
  value?: string;
}

/**
 * The Chromium switches to add before the app is ready, none when not in screenshot mode.
 * `existingDisableFeatures` is what "disable-features" already holds, since setting that switch again would replace it.
 */
export function shotsSwitches(env: Env = process.env, existingDisableFeatures = ""): Switch[] {
  if (!shotsMode(env)) return [];
  const features = [...existingDisableFeatures.split(",").filter((f) => f !== ""), "CalculateNativeWinOcclusion"];
  return [
    // Windows' own check for "is another window covering this one" feeds Chromium's idea of hidden; this stops it.
    { name: "disable-features", value: [...new Set(features)].join(",") },
    { name: "disable-backgrounding-occluded-windows" },
    { name: "disable-renderer-backgrounding" },
    { name: "disable-background-timer-throttling" },
  ];
}

/** Where the screenshot window sits: far outside any screen, so it never covers the user's work. */
const OFF_SCREEN = -32000;

/** What a screenshot run changes about the window. */
export interface ShotsWindow {
  /** Options added to the BrowserWindow's own. */
  options: BrowserWindowConstructorOptions;
  /** Added to the window's webPreferences: the page keeps its timers and drawing when the window is hidden. */
  webPreferences: { backgroundThrottling: false };
  /** Show the window without giving it focus, and have it ignore the mouse. */
  quiet: true;
}

/** The window's changes for a screenshot run, or undefined for the normal app. */
export function shotsWindow(env: Env = process.env): ShotsWindow | undefined {
  if (!shotsMode(env)) return undefined;
  return {
    options: { x: OFF_SCREEN, y: OFF_SCREEN, focusable: false, skipTaskbar: true },
    webPreferences: { backgroundThrottling: false },
    quiet: true,
  };
}
