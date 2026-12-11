// The small line under the title of a text a model wrote: "Written by Opus 5.5 · 2 Dec 2026" (src/shared/byline.ts).
// It draws nothing when the user has left "Show which model wrote each text" off in Settings (the default),
// and nothing when the app has no true thing to say about who wrote the text.
import { useSyncExternalStore, type ReactElement } from "react";
import { bylineText, type Byline as BylineValue } from "../shared/byline.ts";
import { loadShowByline, subscribeShowByline } from "./reading-store.ts";

export function Byline({ byline }: { byline: BylineValue | null | undefined }): ReactElement | null {
  const shown = useSyncExternalStore(subscribeShowByline, loadShowByline, loadShowByline);
  const text = !shown || byline === null || byline === undefined ? null : bylineText(byline);
  return text === null ? null : <p className="byline">{text}</p>;
}
