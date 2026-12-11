// The three tools a model uses on saved sources (M39.2, M31.2): save_page saves a web
// page (code fetches it, never the model), search_sources searches the saved text of the
// subject's sources, and read_source reads a saved text on from a place.
//
// A file's uses decide who reads it (materials/uses.ts): the tools find and read only the subject's own sources that this
// reader may read, so a writer of notes never sees a file marked as solutions, as a marking guide or as not used.
import * as z from "zod/v4";
import { defineAppTool, type AppTool } from "../calls/app-tools.ts";
import { PageRefused, shortNameFor, takePage, type PageDeps } from "./page.ts";
import type { StudyDb } from "../db.ts";
import { readableBy } from "../materials/uses.ts";
import type { MaterialReader } from "../../shared/materials.ts";
import { readSource, searchSources } from "./search.ts";
import type { SourceRecord, SourceStore } from "./store.ts";

export interface SourceToolsDeps {
  store: SourceStore;
  /** The subject code the call works for: sources are saved to it and searched within it. */
  subject: string;
  /** The study record, where each file's uses are kept. */
  db: StudyDb;
  /** Who reads: a writer of notes, or a planner of the course. */
  reader: MaterialReader;
  page?: PageDeps;
  /** Only the user's own pages: the tools find and read only "yours" sources, and save_page is not offered. */
  pagesOnly?: boolean;
}

/** Headings of a saved text with their places, so a model can find a part without reading it all. */
export function headingOutline(text: string, max: number): string {
  const lines: string[] = [];
  for (const m of text.matchAll(/^#{1,4} .+$/gm)) {
    lines.push(`  ${m[0].slice(0, 90)} (at ${m.index})`);
    if (lines.length >= max) break;
  }
  return lines.join("\n");
}

export function sourceTools(deps: SourceToolsDeps): AppTool[] {
  const { store, subject } = deps;
  const only = deps.pagesOnly === true ? "yours" : undefined;
  // Read at each use of a tool, so a use the learner changes while a call runs holds from the next read on.
  const allowed = (): ((record: SourceRecord) => boolean) => {
    const may = readableBy(deps.db, subject, deps.reader);
    // A page the app saved for another course may still be read by its id, as a note of that course cites it; the learner's own
    // files are read only in the course they were given to, where their uses are set.
    return (record) => (record.kind !== "yours" || record.subjects.includes(subject)) && may(record);
  };
  const savePage = defineAppTool({
    name: "save_page",
    description:
      "Saves a web page so notes can quote it. The app fetches the page and keeps its text (headings, lists, tables, code and formulas). Only HTML, plain text and Markdown pages can be saved; a page that needs JavaScript or a sign-in is refused. Quote only text that was saved this way.",
    fields: {
      url: z.string().describe("The page's web address, starting with https://"),
      short_name: z.string().optional().describe('A short name to cite the page by, for example "Python docs", "Khan Academy" or "Cambridge Grammar" (at most 40 characters).'),
    },
    run: async ({ url, short_name }) => {
      try {
        const page = await takePage(url, deps.page);
        const { record, duplicate } = store.add({
          text: page.text,
          original: page.original,
          originalExtension: page.originalExtension,
          url: page.finalUrl,
          title: page.title,
          short: shortNameFor(short_name, page.finalUrl),
          subject,
          contentType: page.contentType,
        });
        const head = `${duplicate ? "Already saved" : "Saved"} as ${record.id} ("${record.short}"): ${record.title}, ${record.textLength} characters.`;
        const headings = headingOutline(page.text, 12);
        return { text: `${head} Search it with search_sources or read it with read_source.${headings === "" ? "" : `\nHeadings:\n${headings}`}` };
      } catch (e) {
        if (e instanceof PageRefused) return { text: `Not saved: ${e.message}.`, isError: true };
        throw e;
      }
    },
  });

  const search = defineAppTool({
    name: "search_sources",
    description:
      "Searches the saved text of this subject's sources for the words of a query and returns up to 8 passages, each with its source id and its place (a character offset). It is a plain word search: use the words a page would use.",
    fields: { query: z.string().describe("The words to look for.") },
    run: async ({ query }) => {
      const passages = searchSources(store, subject, query, undefined, only, allowed());
      if (passages.length === 0) return { text: "No saved passage has those words. Try other words, or save another page with save_page." };
      return { text: passages.map((p, i) => `${i + 1}. [${p.source} "${p.short}" at ${p.at}${p.page === null ? "" : `, page ${p.page}`}]\n${p.text}`).join("\n\n") };
    },
  });

  const read = defineAppTool({
    name: "read_source",
    description: "Reads a saved source's text from a place on (a character offset; 0 is the start) and tells where to continue.",
    fields: {
      source: z.string().describe("The source id, for example web-03."),
      from: z.number().int().optional().describe("The place to start reading; 0 by default."),
      length: z.number().int().optional().describe("How many characters to read; 6000 by default, at most 12000."),
    },
    run: async ({ source, from, length }) => {
      const record = store.record(source);
      const r = record === null || (only !== undefined && record.kind !== only) || !allowed()(record) ? null : readSource(store, source, from, length);
      if (r === null) return { text: `There is no saved source ${source}.`, isError: true };
      const more = r.next < r.total ? ` Continue with from=${r.next}.` : " That is the end of the text.";
      const pages = r.pages === null ? "" : ` Pages ${r.pages.from} to ${r.pages.to}; a line holding only a page-break character separates two pages.`;
      return { text: `[${source}, characters ${r.from} to ${r.next} of ${r.total}.${pages}${more}]\n${r.text}` };
    },
  });

  return deps.pagesOnly === true ? [search, read] : [savePage, search, read];
}
