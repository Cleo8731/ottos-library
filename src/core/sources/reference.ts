// What a citation shows of a saved source (SourceFacts, shared/learn.ts): the store's record, what the source states about who made
// it and when (byline.ts), and the section each quote stands in (section.ts). They are read from the store when the window asks,
// so a lesson written before any of this was kept shows them too. A source's byline is read from its original file once and kept
// while the app runs: the file a source keeps never changes.
import type { SourceByline, SourceFacts } from "../../shared/learn.ts";
import { bylineOf } from "./byline.ts";
import { sectionOfQuote } from "./section.ts";
import { SourceStore } from "./store.ts";

/** One quote whose section is asked for: its words, and its page when it names one. */
export interface QuotePlace {
  text: string;
  page?: number;
}

export class SourceReferences {
  private readonly store: SourceStore;
  private readonly bylines = new Map<string, Promise<SourceByline>>();

  constructor(studyDir: string) {
    this.store = new SourceStore(studyDir);
  }

  /** A saved source's facts; null when the store does not have it. */
  async facts(id: string): Promise<SourceFacts | null> {
    const record = this.store.record(id);
    if (record === null) return null;
    const key = `${id}:${record.originalHash ?? record.textHash}`;
    let byline = this.bylines.get(key);
    if (byline === undefined) {
      byline = bylineOf(this.store, record);
      this.bylines.set(key, byline);
    }
    const path = this.store.originalPath(id);
    const file = record.kind === "web" ? undefined : (record.path ?? record.fileName);
    return {
      ...(await byline),
      url: record.url,
      kind: record.kind,
      courses: record.subjects,
      title: record.title,
      short: record.short,
      format: path === null ? "" : path.slice(path.lastIndexOf(".") + 1).toLowerCase(),
      ...(file === undefined ? {} : { file }),
      takenAt: record.takenAt,
    };
  }

  /** The section each quote stands in, in the order asked; null for a quote the saved text does not hold, or a source the store does not have. */
  sections(id: string, quotes: readonly QuotePlace[]): (string[] | null)[] {
    const text = this.store.text(id);
    return quotes.map((q) => (text === null ? null : sectionOfQuote(text, q.text, q.page)));
  }
}
