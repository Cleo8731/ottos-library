// Taking a web page (M39.2): the app fetches the page itself (a model never hands over
// page text), converts it to text, and refuses a page that has no readable text.
//
// Accepted: HTML, plain text and Markdown. PDFs are not read yet. A page that needs
// JavaScript to show its text, or a sign-in, comes back with little or no text and is
// refused with a reason the model can read.
import { htmlToText } from "./html-to-text.ts";

/** A page the app will not save, with the reason in plain words (the model reads it and tries another page). */
export class PageRefused extends Error {}

export interface PageDeps {
  /** The fetch function; tests pass a fake. */
  fetch?: typeof fetch;
  /** Address checks are skipped for local addresses; only tests set this. */
  allowPrivateHosts?: boolean;
  timeoutMs?: number;
}

export interface TakenPage {
  finalUrl: string;
  title: string;
  text: string;
  original: Uint8Array;
  /** The extension the original is kept under. */
  originalExtension: "html" | "txt" | "md";
  contentType: string;
}

/** Most bytes read from one page. */
export const MAX_PAGE_BYTES = 6_000_000;
/** A page with less text than this has nothing to quote from. */
export const MIN_TEXT_LENGTH = 400;
const TIMEOUT_MS = 25_000;

/** True for an address on this computer or its own network, which a page from the web has no business pointing at. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host === "::1" || host === "::" || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host)) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4 !== null) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return false;
}

function checkAddress(url: URL, deps: PageDeps): void {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new PageRefused("only web addresses (http or https) can be saved");
  if (deps.allowPrivateHosts !== true && isPrivateHost(url.hostname)) throw new PageRefused("this address is on a private network, not the public web");
}

async function readBody(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new PageRefused(`the page is too large (${declared} bytes)`);
  const reader = res.body?.getReader();
  if (reader === undefined) return new Uint8Array(await res.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new PageRefused("the page is too large");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return all;
}

function decode(bytes: Uint8Array, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
  }
}

/** The text of a plain text or Markdown file: line ends made `\n`, nothing else changed. */
function plainText(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").trim();
}

/** Fetches a page and turns it into text. Throws PageRefused with a reason for a page that cannot be saved. */
export async function takePage(address: string, deps: PageDeps = {}): Promise<TakenPage> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new PageRefused("this is not a web address");
  }
  checkAddress(url, deps);

  const doFetch = deps.fetch ?? fetch;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), deps.timeoutMs ?? TIMEOUT_MS);
  let res: Response;
  let bytes: Uint8Array;
  try {
    res = await doFetch(url, {
      redirect: "follow",
      signal: abort.signal,
      headers: { "user-agent": "OttosLibrary/0.1 (a personal study app saving pages to read)", accept: "text/html,text/plain,text/markdown;q=0.9,*/*;q=0.1" },
    });
    checkAddress(new URL(res.url || url.href), deps);
    if (res.status === 401 || res.status === 403) throw new PageRefused(`the site refused (status ${res.status}); the page needs a sign-in or blocks automatic readers`);
    if (!res.ok) throw new PageRefused(`the page could not be fetched (status ${res.status})`);
    bytes = await readBody(res, MAX_PAGE_BYTES);
  } catch (e) {
    if (e instanceof PageRefused) throw e;
    throw new PageRefused(abort.signal.aborted ? "the page took too long to answer" : `the page could not be fetched (${e instanceof Error ? e.message : String(e)})`);
  } finally {
    clearTimeout(timer);
  }

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  const finalUrl = res.url || url.href;
  const kind = /html|xml/.test(contentType) ? "html" : /markdown/.test(contentType) || /\.(md|markdown)$/i.test(new URL(finalUrl).pathname) ? "md" : /^text\/plain/.test(contentType) ? "txt" : null;
  if (/pdf/.test(contentType) || /\.pdf$/i.test(new URL(finalUrl).pathname)) throw new PageRefused("PDF files cannot be saved yet; find an HTML or text version of the same material");
  if (kind === null) throw new PageRefused(`this kind of file (${contentType || "unknown"}) cannot be saved; only HTML, plain text and Markdown can`);

  const raw = decode(bytes, contentType);
  let title: string;
  let text: string;
  if (kind === "html") {
    ({ title, text } = htmlToText(raw));
  } else {
    text = plainText(raw);
    title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? decodeURIComponent(new URL(finalUrl).pathname.split("/").filter((s) => s !== "").at(-1) ?? finalUrl);
  }
  if (text.length < MIN_TEXT_LENGTH) {
    const needsScript = /enable javascript|javascript is (required|disabled)|requires javascript/i.test(raw);
    throw new PageRefused(
      `the page has almost no text (${text.length} characters). ${needsScript ? "It says it needs JavaScript. " : ""}It probably needs JavaScript or a sign-in to show its content; try another page.`,
    );
  }
  return { finalUrl, title, text, original: bytes, originalExtension: kind, contentType };
}

/** A short name to cite a page by, from the model's suggestion or else the site's name. */
export function shortNameFor(suggested: string | undefined, url: string): string {
  const clean = (suggested ?? "").replace(/[()⟦⟧\n\r]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  if (clean !== "") return clean;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "web page";
  }
}
