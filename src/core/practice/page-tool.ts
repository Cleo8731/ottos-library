// The Practice planner's tool for reading a web page (PD-13: "web fetch"). Unlike save_page it saves nothing: the planner reads
// practice sites and problem lists to see what they offer, and the app notes which sites it could read. The app fetches the page
// itself, with its own honest name, and never tries to get around a refusal or a bot check (a practice site answered a plain
// request with status 403 and a "Just a moment" check, 2026-11-30). A refused page is an ordinary reply the model reads.
import { cleanText } from "../../shared/locate-quote.ts";
import * as z from "zod/v4";
import { defineAppTool, type AppTool } from "../calls/app-tools.ts";
import { PageRefused, takePage, type PageDeps } from "../sources/page.ts";
import { normalizeUrl } from "./store.ts";
import type { PageReads } from "./shapes.ts";

/** How many characters one read_page reply holds; the reply says where to go on. */
const CHUNK = 8000;

/** `read_page` for one call. It remembers the pages it read, so reading on from a place costs no second request. */
export function readPageTool(reads: PageReads, page?: PageDeps): AppTool {
  const texts = new Map<string, { title: string; text: string }>();
  return defineAppTool({
    name: "read_page",
    description:
      "Reads one web page and gives back its text, from a place on (a character offset; 0 is the start). Use it to see what a practice site or a list of problems offers. The app fetches the page with its own name. Some sites refuse to be read by a program: if the reply says so, the app cannot read that site; say so in your plan and never try to get around the refusal. Nothing is saved.",
    fields: {
      url: z.string().describe("The page's web address, starting with https://"),
      from: z.number().int().optional().describe("The place to start reading; 0 by default."),
    },
    run: async ({ url, from }) => {
      const key = normalizeUrl(url) ?? url;
      let taken = texts.get(key);
      if (taken === undefined) {
        try {
          const got = await takePage(url, page);
          taken = { title: got.title, text: got.text };
          texts.set(key, taken);
          reads.note(url, true);
          reads.note(got.finalUrl, true);
        } catch (e) {
          if (!(e instanceof PageRefused)) throw e;
          reads.note(url, false);
          return { isError: true, text: `The app cannot read this page: ${e.message}. Record that it cannot read this site, and do not try to get around it.` };
        }
      }
      const start = Math.max(0, from ?? 0);
      const part = taken.text.slice(start, start + CHUNK);
      const end = start + part.length;
      const more = end < taken.text.length ? ` Continue with from=${end}.` : " That is the end of the page.";
      return { text: `[${cleanText(taken.title)}: characters ${start} to ${end} of ${taken.text.length}.${more}]\n${cleanText(part)}` };
    },
  });
}
