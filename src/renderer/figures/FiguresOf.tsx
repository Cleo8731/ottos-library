// The figures of one lesson, Review question or Practice problem, for the text drawn below this part (src/shared/figures.ts).
// A page wraps the text in `FiguresOf` with the text's key; the Markdown part of that text (LessonMarkdown.tsx) then draws each
// figure's line as the figure. A figure of a lesson is drawn after the lesson is kept, so the figures are read again at each
// change. Text outside a `FiguresOf` shows nothing where a figure's line stands.
import { createContext, useContext, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { FIGURE_ADDRESS, type FigureView } from "../../shared/figures.ts";

/** One text's figures as they stand, with the text's key. */
export interface FiguresHeld {
  owner: string;
  figures: readonly FigureView[];
}

const Held = createContext<FiguresHeld | null>(null);

export function FiguresOf({ owner, children }: { owner: string; children: ReactNode }): ReactElement {
  const [held, setHeld] = useState<FiguresHeld | null>(null);
  useEffect(() => {
    let current = true;
    const read = (): void => {
      void window.otto.getFiguresOf(owner).then((figures) => {
        if (current) setHeld({ owner, figures });
      });
    };
    read();
    const stop = window.otto.onFiguresChanged(read);
    return () => {
      current = false;
      stop();
    };
  }, [owner]);
  // The figures of the text shown before this one are never drawn in this one's places.
  return <Held.Provider value={held !== null && held.owner === owner ? held : null}>{children}</Held.Provider>;
}

/** The figures of the text this part is drawn in; null outside a `FiguresOf` and until they are read. */
export function useFigures(): FiguresHeld | null {
  return useContext(Held);
}

/** The figure a paragraph holds, when the paragraph is nothing but one figure's line; null otherwise. */
export function onlyFigure(node: { children?: readonly unknown[] } | undefined): string | null {
  const parts = (node?.children ?? []) as readonly { type: string; tagName?: string; value?: string; properties?: { src?: unknown } }[];
  const real = parts.filter((c) => !(c.type === "text" && (c.value ?? "").trim() === ""));
  const one = real.length === 1 ? real[0] : undefined;
  if (one === undefined || one.type !== "element" || one.tagName !== "img" || typeof one.properties?.src !== "string") return null;
  return FIGURE_ADDRESS.exec(one.properties.src)?.[1] ?? null;
}
