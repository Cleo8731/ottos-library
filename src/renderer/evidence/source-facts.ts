// What a citation shows of its saved source (SourceFacts, shared/learn.ts): its reference (who, when, where) and where it opens; and
// the section each quote stands in. They are asked of the main process once per source, or per quote, and kept while the window is
// open: a saved source never changes while a page is read. A mark asks for its source's facts when it is drawn, so they are there
// when its panel opens; until an answer comes the panel shows the source's title alone.
import { useEffect, useSyncExternalStore } from "react";
import type { SourceFacts } from "../../shared/learn.ts";

const known = new Map<string, SourceFacts | null>();
const asked = new Set<string>();
const sections = new Map<string, string[] | null>();
const sectionsAsked = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** Asks the main process for a source's facts, once while the window is open. */
export function askSourceFacts(sourceId: string): void {
  if (asked.has(sourceId)) return;
  asked.add(sourceId);
  void window.otto.getSourceFacts([sourceId]).then((facts) => {
    known.set(sourceId, facts[sourceId] ?? null);
    changed();
  });
}

const sectionKey = (sourceId: string, text: string, page: number | undefined): string => `${sourceId}\n${page ?? ""}\n${text}`;

/** The section of its source a quote stands in, outermost heading first: undefined until it is known, null when the text does not hold it. */
export function useQuoteSection(sourceId: string, text: string, page?: number): string[] | null | undefined {
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  const key = sectionKey(sourceId, text, page);
  useEffect(() => {
    if (sectionsAsked.has(key)) return;
    sectionsAsked.add(key);
    void window.otto.getSourceSections(sourceId, [{ text, ...(page === undefined ? {} : { page }) }]).then((found) => {
      sections.set(key, found[0] ?? null);
      changed();
    });
  }, [key, sourceId, text, page]);
  return sections.get(key);
}

/** The facts of a saved source: undefined until they are known, null when the store does not have it. */
export function useSourceFacts(sourceId: string | null): SourceFacts | null | undefined {
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  useEffect(() => {
    if (sourceId !== null) askSourceFacts(sourceId);
  }, [sourceId]);
  return sourceId === null ? null : known.get(sourceId);
}
