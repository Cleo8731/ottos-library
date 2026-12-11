// The window a part of the page is drawn in. Most of the app is drawn in its own window, but a side of a Practice item can be popped out
// into a window of its own (PopOutPane.tsx) while React keeps running in the app's window. Code that needs the window its elements are in
// (to draw at the next frame, to watch an element's size, to listen for keys) asks for it here, because the app's own window stops drawing
// frames while it is minimised, and its listeners do not hear what happens in another window.
import { createContext, useContext } from "react";

/** A window with its own constructors (its ResizeObserver, its HTMLElement), as `window` itself is typed. */
export type Host = Window & typeof globalThis;

/** Null means the app's own window, which is looked up only when asked for, so this module also loads in the tests, which have none. */
const HostWindow = createContext<Host | null>(null);
export const HostWindowProvider = HostWindow.Provider;

/** The window this component's elements are in: the app's own, or a pop-out. */
export function useHostWindow(): Host {
  return useContext(HostWindow) ?? (globalThis as Host);
}
