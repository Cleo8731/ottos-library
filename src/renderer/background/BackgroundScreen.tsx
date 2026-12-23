// Background: what the user says about themselves (the user, 2026-12-23). The app reads it with everything it writes, so it must be able to
// follow the user's life. A change waits for Apply, as on the settings pages (applying.tsx).
import { useEffect, useRef, useState } from "react";
import { BACKGROUND_BOXES, type Background } from "../../shared/background.ts";
import { boxTooLong } from "../../shared/input-caps.ts";
import { ApplyBar, Applying, useAskBeforeLeaving, useDrafts } from "../applying.tsx";
import { KeptScroll } from "../KeptScroll.tsx";
import { PageTitle } from "../ModeMark.tsx";
import { BackgroundBoxes } from "./BackgroundBoxes.tsx";

export function BackgroundScreen() {
  return (
    <Applying name="Background">
      <BackgroundPage />
    </Applying>
  );
}

function BackgroundPage() {
  // The saved words, read when the page opens; null until then. Each box is a change of its own, so the question before leaving names it.
  const [saved, setSaved] = useState<Background | null>(null);
  const latest = useRef<Background | null>(null);
  const show = (next: Background): void => {
    latest.current = next;
    setSaved(next);
  };
  useEffect(() => {
    void window.otto.getBackground().then(show);
  }, []);
  const nameOf = (key: string): string => BACKGROUND_BOXES.find((b) => b.key === key)?.name ?? "";
  const boxes = useDrafts<string>("background", (key) => saved?.[key as keyof Background] ?? "", {
    name: nameOf,
    invalid: (text, key) => boxTooLong(nameOf(key), text),
    save: async (text, key) => {
      if (latest.current === null) return null;
      const next = { ...latest.current, [key]: text };
      const result = await window.otto.setBackground(next);
      if (!result.ok) return result.reason;
      show(next);
      return null;
    },
  });
  useAskBeforeLeaving();
  return (
    <main className="screen">
      <KeptScroll place={saved === null ? null : "background"} className="panel panel-pad glass" data-design-rules="">
        <PageTitle mode="background">Background</PageTitle>
        {saved !== null && <BackgroundBoxes value={{ known: boxes.value("known"), style: boxes.value("style"), toward: boxes.value("toward") }} onBox={boxes.set} />}
        <ApplyBar className="bottom-bar" />
      </KeptScroll>
    </main>
  );
}
