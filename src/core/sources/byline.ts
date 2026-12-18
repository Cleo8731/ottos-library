// Who made a saved source and when, as the source itself says, for the reference line a citation shows
// (docs/reviews/citation-consult/). A web page's are read from the tags in its head that publishers put there for search engines and
// reference managers: the scholarly citation_* tags, Dublin Core, Open Graph, schema.org's JSON-LD and the plain author tag. A PDF's
// come from its document information, and an Office file's from its core properties. They are read from the original file the store
// keeps, so every saved source has them, however long ago it was saved. Nothing is guessed: a fact the source does not state is left
// out, and so is a placeholder a program wrote in (an author called "User" or an email address).
import { parse, type DefaultTreeAdapterMap } from "parse5";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { SourceByline } from "../../shared/learn.ts";
import { unescapeXml, zipEntries } from "./office.ts";
import type { SourceRecord, SourceStore } from "./store.ts";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

const NONE: SourceByline = { authors: [] };

// ---- Dates ----------------------------------------------------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, "0");

/** A plausible year for something written: from the printing press to next year. */
function plausibleYear(year: number): boolean {
  return year >= 1450 && year <= new Date().getFullYear() + 1;
}

/**
 * A date as a source writes it, to "2019-03-04", "2019-03" or "2019"; null when it is not a date. The date's own day is kept as
 * written: "2019-03-04T23:30:00-05:00" is the 4th, the day the publisher meant.
 */
export function plainDate(raw: string): string | null {
  const s = raw.trim();
  // ISO 8601 and its look-alikes: 2019, 2019-03, 2019-03-04, 2019/03/04, 2019-03-04T12:00:00Z.
  const iso = /^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?(?:$|[T\s])/.exec(s);
  // A PDF's own form: D:20190304120000+01'00', or its date part alone.
  const pdf = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(?:\d|[Z+\-']|$)/.exec(s);
  const parts = iso ?? (s.startsWith("D:") || /^\d{8}/.test(s) ? pdf : null);
  if (parts !== null) {
    const year = Number(parts[1]);
    const month = parts[2] === undefined ? null : Number(parts[2]);
    const day = parts[3] === undefined ? null : Number(parts[3]);
    if (!plausibleYear(year)) return null;
    if (month === null || month < 1 || month > 12) return String(year);
    if (day === null || day < 1 || day > 31) return `${year}-${pad(month)}`;
    return `${year}-${pad(month)}-${pad(day)}`;
  }
  // Written out in words, as "March 4, 2019" or "4 March 2019".
  if (!/[a-z]/i.test(s) || !/\d{4}/.test(s)) return null;
  const at = new Date(s);
  if (Number.isNaN(at.getTime()) || !plausibleYear(at.getFullYear())) return null;
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

// ---- Names ----------------------------------------------------------------------------------------------------------------------

/** What programs write in an author field when nobody filled it in. */
const PLACEHOLDER_AUTHOR = /^(?:user|admin|administrator|owner|author|unknown|anonymous|default|guest|pc|windows user|microsoft office user|microsoft account|none|n\/a|-+)$/i;

/** An author as written, tidied; null when it is not a name: empty, a placeholder, an address or a link. */
function authorName(raw: string): string | null {
  const name = raw.replace(/\s+/g, " ").trim();
  if (name === "" || !/\p{L}/u.test(name) || PLACEHOLDER_AUTHOR.test(name)) return null;
  if (name.includes("@") || /^https?:\/\//i.test(name) || /^www\./i.test(name)) return null;
  return name;
}

/** The authors in the order given, each once. */
function authorsOf(raw: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of raw) {
    const name = authorName(r);
    if (name !== null && !out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

// ---- Web pages ------------------------------------------------------------------------------------------------------------------

const isElement = (n: Node): n is Element => "tagName" in n;
const childrenOf = (n: Node): Node[] => ("childNodes" in n ? (n.childNodes as Node[]) : []);
const attrOf = (el: Element, name: string): string | undefined => el.attrs.find((a) => a.name === name)?.value;

function eachElement(n: Node, visit: (el: Element) => void): void {
  for (const c of childrenOf(n)) {
    if (isElement(c)) visit(c);
    eachElement(c, visit);
  }
}

function textOf(n: Node): string {
  if (n.nodeName === "#text") return (n as DefaultTreeAdapterMap["textNode"]).value;
  return childrenOf(n).map(textOf).join("");
}

/** A JSON-LD value's names: a string, an object with a name, or a list of either. */
function namesIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(namesIn);
  if (value !== null && typeof value === "object") {
    const name = (value as { name?: unknown }).name;
    return typeof name === "string" ? [name] : [];
  }
  return [];
}

/** Every object in a page's JSON-LD blocks, the ones inside an "@graph" list included. */
function linkedDataNodes(blocks: readonly string[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === "object") {
      out.push(value as Record<string, unknown>);
      walk((value as { "@graph"?: unknown })["@graph"]);
    }
  };
  for (const block of blocks) {
    try {
      walk(JSON.parse(block));
    } catch {
      // A block that is not JSON says nothing.
    }
  }
  return out;
}

/** The JSON-LD object that describes the page's own text: an article, or a page; a website's own object is not it. */
function mainNode(nodes: readonly Record<string, unknown>[]): Record<string, unknown> | null {
  const typesOf = (n: Record<string, unknown>): string[] => (Array.isArray(n["@type"]) ? n["@type"] : [n["@type"]]).filter((t): t is string => typeof t === "string");
  const article = nodes.find((n) => typesOf(n).some((t) => /Article|BlogPosting|Report|Thesis|Book|Chapter|Course|LearningResource|Posting/.test(t)));
  return article ?? nodes.find((n) => typesOf(n).some((t) => /WebPage$/.test(t))) ?? null;
}

/** The author, date and site name a web page's head states. */
export function htmlByline(html: string): SourceByline {
  const doc = parse(html);
  const meta = new Map<string, string[]>();
  const blocks: string[] = [];
  eachElement(doc, (el) => {
    if (el.tagName === "meta") {
      const key = (attrOf(el, "name") ?? attrOf(el, "property") ?? attrOf(el, "itemprop"))?.toLowerCase();
      const content = attrOf(el, "content");
      if (key !== undefined && content !== undefined && content.trim() !== "") meta.set(key, [...(meta.get(key) ?? []), content.trim()]);
    } else if (el.tagName === "script" && attrOf(el, "type")?.toLowerCase() === "application/ld+json") {
      blocks.push(textOf(el));
    }
  });
  const first = (...keys: string[]): string | undefined => keys.map((k) => meta.get(k)?.[0]).find((v) => v !== undefined);
  const node = mainNode(linkedDataNodes(blocks));
  const ld = (key: string): unknown => node?.[key];

  // Authors: the scholarly tags list each one, which is the most exact; then Dublin Core, JSON-LD and the plain tags.
  const lists = [meta.get("citation_author"), meta.get("dc.creator"), meta.get("dcterms.creator"), namesIn(ld("author")), meta.get("author"), meta.get("article:author"), meta.get("parsely-author")];
  const authors = authorsOf(lists.find((l) => l !== undefined && authorsOf(l).length > 0) ?? []);

  const published = first("citation_publication_date", "citation_date", "citation_online_date", "dc.date.issued", "dcterms.issued", "article:published_time", "datepublished", "dc.date", "dcterms.date", "date");
  const ldPublished = typeof ld("datePublished") === "string" ? (ld("datePublished") as string) : undefined;
  const modified = first("article:modified_time", "datemodified", "dcterms.modified") ?? (typeof ld("dateModified") === "string" ? (ld("dateModified") as string) : undefined);
  const dated = [published, ldPublished].map((d) => (d === undefined ? null : plainDate(d))).find((d) => d !== null) ?? null;
  const changed = modified === undefined ? null : plainDate(modified);

  const site = first("og:site_name", "citation_journal_title", "citation_conference_title", "application-name")?.replace(/\s+/g, " ").trim();
  return {
    authors: site === undefined ? authors : authors.filter((a) => a.toLowerCase() !== site.toLowerCase()),
    ...(dated !== null ? { dated } : changed !== null ? { dated: changed, updated: true } : {}),
    ...(site !== undefined && site !== "" ? { site } : {}),
  };
}

// ---- Files ----------------------------------------------------------------------------------------------------------------------

/** The author and the day it was made, from a Word, PowerPoint or Excel file's core properties. */
export function officeByline(bytes: Uint8Array): SourceByline {
  let xml: string;
  try {
    const part = zipEntries(bytes, (n) => n === "docProps/core.xml").get("docProps/core.xml");
    if (part === undefined) return NONE;
    xml = new TextDecoder().decode(part);
  } catch {
    return NONE;
  }
  const tag = (name: string): string | undefined => {
    const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml);
    return m?.[1] === undefined ? undefined : unescapeXml(m[1]).trim();
  };
  const creator = tag("creator");
  const created = tag("created");
  const dated = created === undefined ? null : plainDate(created);
  return { authors: authorsOf(creator === undefined ? [] : [creator]), ...(dated === null ? {} : { dated }) };
}

/** The author and the day it was made, from a PDF's document information. */
export async function pdfByline(bytes: Uint8Array): Promise<SourceByline> {
  // PDF.js takes over the buffer it is given, so it gets a copy.
  const loading = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 });
  try {
    const pdf = await loading.promise;
    const info = (await pdf.getMetadata())?.info as { Author?: unknown; CreationDate?: unknown } | undefined;
    const author = typeof info?.Author === "string" ? info.Author : "";
    const dated = typeof info?.CreationDate === "string" ? plainDate(info.CreationDate) : null;
    return { authors: authorsOf([author]), ...(dated === null ? {} : { dated }) };
  } catch {
    return NONE;
  } finally {
    await loading.destroy().catch(() => undefined);
  }
}

/** What a saved source states about who made it and when, read from its original file by the file's kind. */
export async function bylineOf(store: SourceStore, record: SourceRecord): Promise<SourceByline> {
  const path = store.originalPath(record.id);
  const bytes = path === null ? null : store.original(record.id);
  if (path === null || bytes === null) return NONE;
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "html") return htmlByline(new TextDecoder().decode(bytes));
  if (extension === "pdf") return pdfByline(bytes);
  if (extension === "docx" || extension === "pptx" || extension === "xlsx") return officeByline(bytes);
  return NONE;
}
