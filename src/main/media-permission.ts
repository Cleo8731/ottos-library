// Which permission requests the app's window may have granted (M20.3): the microphone, for sound only, asked for by the app's
// own page. Everything else (the camera, the screen, notifications, any other page) is refused.

export interface PermissionAsk {
  permission: string;
  /** What the page asked to record: "audio", "video". For a check without a list, the single kind or undefined. */
  mediaTypes: readonly string[] | undefined;
  /** The address of the page asking, or its origin. */
  requestingUrl: string;
}

/** Whether a page address belongs to the app's own page (`ownPage`: the dev server's origin, or the built page's file address). */
export function isOwnPage(url: string, ownPage: string): boolean {
  if (url === "") return false;
  try {
    const asked = new URL(url);
    const own = new URL(ownPage);
    // The built app is one file page, and a check names only its origin ("file:///"), so any file address counts; a dev page is a server, so the same origin counts.
    return own.protocol === "file:" ? asked.protocol === "file:" : asked.origin === own.origin;
  } catch {
    return false;
  }
}

export function mediaAllowed(ask: PermissionAsk, ownPage: string): boolean {
  if (ask.permission !== "media") return false;
  // A request must name sound and nothing else; a check that says only "unknown" names no camera.
  const kinds = ask.mediaTypes ?? [];
  if (kinds.some((k) => k !== "audio" && k !== "unknown")) return false;
  return isOwnPage(ask.requestingUrl, ownPage);
}
