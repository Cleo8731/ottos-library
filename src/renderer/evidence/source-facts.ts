// What a citation shows of its saved source (SourceFacts, shared/learn.ts): its reference (who, when, where) and where it opens; and
// the section each quote stands in. The text stays the same, but a file can join another course while the window is open.
// A mark asks for its source's facts when it is drawn, so they are there
// when its panel opens; until an answer comes the panel shows the source's title alone.
import { createContext, useEffect, useSyncExternalStore } from "react";
import type { SourceFacts } from "../../shared/learn.ts";
import { pickCourse } from "../library/note-run.ts";

/** A note or lesson can be read in a different course from the one that wrote it. */
export const ReadingCourse = createContext<string | undefined>(undefined);

export function sourceCourse(courses: readonly string[], noteId: string, followed?: string): string | null {
  return pickCourse(courses, followed, noteId.split("-")[0]);
}

const known = new Map<string, SourceFacts | null>();
const asked = new Set<string>();
const sections = new Map<string, string[] | null>();
const sectionsAsked = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let materialsVersion = 0;
let watching = false;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** Share each request until a change to Materials can change the place a link opens. */
export function askSourceFacts(sourceId: string): void {
  if (!watching) {
    watching = true;
    window.otto.onMaterialsChanged(() => {
      materialsVersion++;
      known.clear();
      asked.clear();
      changed();
    });
  }
  if (asked.has(sourceId)) return;
  asked.add(sourceId);
  const at = materialsVersion;
  void window.otto.getSourceFacts([sourceId]).then((facts) => {
    if (at !== materialsVersion) return;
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
  const at = materialsVersion;
  useEffect(() => {
    if (sourceId !== null) askSourceFacts(sourceId);
  }, [sourceId, at]);
  return sourceId === null ? null : known.get(sourceId);
}
