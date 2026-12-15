import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/source-sans-3/wght.css";
// Reading Room's title and reading font, with its optical-size axis (the letters redraw finer at large sizes).
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
// Glass Workbench's reading font: IBM Plex Serif in four static files.
import "@fontsource/ibm-plex-serif/400.css";
import "@fontsource/ibm-plex-serif/700.css";
import "@fontsource/ibm-plex-serif/400-italic.css";
import "@fontsource/ibm-plex-serif/700-italic.css";
// The shared tokens and base styles come first, so each screen's stylesheet can build on them.
import "./styles.css";
// Rules only Reading Room needs, after the tokens and before the screens (whose stylesheets load with the App).
import "./theme-reading-room.css";
import { Root } from "./Root.tsx";
import { WindowButtons } from "./WindowButtons.tsx";
import { UpdateButton } from "./updates/Updates.tsx";
import { installArrowNav } from "./arrow-nav.ts";
import { loadSidebar } from "./sidebar-store.ts";
import { applySize, loadSize } from "./size-store.ts";
import { applyScheme, applyTheme, loadScheme, loadTheme } from "./theme-store.ts";

// An error nothing in the page catches goes to the app's events log; the page itself goes on as before.
window.addEventListener("error", (event) => {
  const error: unknown = event.error;
  window.otto.pageError(event.message, error instanceof Error ? (error.stack ?? null) : null);
});
window.addEventListener("unhandledrejection", (event) => {
  const reason: unknown = event.reason;
  window.otto.pageError(reason instanceof Error ? reason.message : String(reason), reason instanceof Error ? (reason.stack ?? null) : null);
});

// The theme and its light or dark, the size (the page zoom and the reading column's width) and whether the side bar is
// collapsed are set before anything is drawn, so the first paint already has them.
applyTheme(loadTheme());
applyScheme(loadScheme());
applySize(loadSize());
loadSidebar();
// One keydown listener gives every marked group (the side bar, tab rows, lists of rows) its arrow keys.
installArrowNav();

// The window's own buttons stand outside the app's tree, so every screen has them: the update and set-up screens too. The
// "Update" button stands with them, at their left, so an update can be taken from any screen, the welcome page included.
const buttons = document.getElementById("window-buttons");
if (buttons !== null) {
  createRoot(buttons).render(
    <>
      <UpdateButton />
      <WindowButtons />
    </>,
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
createRoot(root).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
