// A zip or a folder of a whole course's material, opened for the inbox (the user, 2026-12-06): every file of a kind the app reads is
// listed with its path inside the zip or folder, in the zip's own order (a folder's files in name order), and every other file is
// listed as skipped with the reason. The inbox then takes each readable file the way it takes a file dropped alone (inbox.ts).
// A picture that a Markdown file of the zip or folder shows goes with that file (pictures.ts), so it is not listed as skipped.
//
// A zip is unpacked into a new temporary folder with Windows' own tar.exe (the same program the study record's export and import use,
// zip.ts), and the folder is removed when the inbox is done with the files (`cleanup`). A folder is read where it stands: nothing is
// copied. A path inside the zip or folder starts with the zip's name without ".zip", or the folder's name ("Biology/Part 4/week 2.pdf");
// a zip whose only top folder already has the zip's name does not repeat it.
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { windowsTarPath } from "../study-record/zip.ts";
import { ZIP_EXTENSION, type BundleKind, type SkippedFile } from "../../shared/inbox.ts";
import { decodeText, FileRefused, fileTypeOf } from "./files.ts";
import { isPictureName, pictureRefs, placeBeside, type BesideReader } from "./pictures.ts";

/**
 * A guard against a tar.exe that hangs, not a limit on what the user gives: listing and unpacking are each stopped after this long, and
 * what was unpacked by then is still taken (and the user is told). Measured 2026-12-06 on this computer: a zip of 74.5 MB holding 118 MB
 * of mixed files (12 PDF-sized blobs of random bytes, text, HTML and slides; 48 files) was listed and unpacked in 0.34 to 0.39 s, so
 * this is more than a thousand times that.
 */
export const UNPACK_TIMEOUT_MS = 10 * 60_000;

/** A file of an opened zip or folder that the app reads. */
export interface BundleFile {
  /** The file's name alone, with its extension. */
  name: string;
  /** Its path inside the zip or folder, with the zip's or folder's name at the top. */
  path: string;
  read: () => Promise<Uint8Array>;
  /** For a Markdown file: reads a picture of the zip or folder that the file names from its own place. */
  beside?: BesideReader;
}

export interface OpenedBundle {
  /** The files the app reads, in the zip's order (a folder's: name order, folders in place). */
  files: BundleFile[];
  /** What was left out, by path, with the reason. */
  skipped: SkippedFile[];
  /** Things that went wrong while the zip or folder was opened but did not stop it, each one plain sentence. */
  notes: string[];
  /** Removes the temporary folder of a zip (nothing for a folder). Safe to call twice. */
  cleanup: () => Promise<void>;
}

/** A zip or a folder that was dropped, opened when its turn comes. */
export interface BundleSource {
  /** The name the row shows: the zip file's or the folder's name. */
  name: string;
  what: BundleKind;
  open: () => Promise<OpenedBundle>;
}

export interface UnpackOptions {
  /** The program that unpacks; Windows' own tar.exe by default. */
  tar?: string;
  /** Where the temporary folder is made; the system's by default. */
  tempRoot?: string;
  timeoutMs?: number;
}

// ---- Which files are read, which are left out ---------------------------------------------------------------------------------------

const NOT_READ = "not a kind of file the app reads";
const NESTED_ZIP = "a zip inside a zip or folder is not opened; drop it on its own";
const HIDDEN_FILE = "a hidden or system file";

/** Names the computer makes without the user knowing (the Mac's resource-fork copies, Windows' thumbnails and settings, Office's lock files). */
const SYSTEM_FILES = new Set(["thumbs.db", "ehthumbs.db", "desktop.ini", ".ds_store"]);

/** True for a folder or file name that is hidden or made by the system. */
function isHiddenName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith(".") || lower === "__macosx" || lower.startsWith("~$") || SYSTEM_FILES.has(lower);
}

/** One file of an unpacked zip or a folder: its path from the root, with "/" between the parts, and where to read it. */
interface Found {
  rel: string;
  absolute: string;
}

/** Sorts what was found into the files to take and the files to leave out; `top` is the name every path starts with (null: the paths already start with the right name). */
function sortOut(found: readonly Found[], top: string | null): { files: BundleFile[]; skipped: SkippedFile[] } {
  const files: BundleFile[] = [];
  const skipped: SkippedFile[] = [];
  const prefix = top === null ? "" : `${top}/`;
  // A hidden folder is one line however many files it holds.
  const hiddenFolders = new Map<string, number>();
  for (const f of found) {
    const parts = f.rel.split("/");
    const hiddenAt = parts.findIndex(isHiddenName);
    const name = parts.at(-1) as string;
    if (hiddenAt >= 0 && hiddenAt < parts.length - 1) {
      const folder = `${prefix}${parts.slice(0, hiddenAt + 1).join("/")}/`;
      hiddenFolders.set(folder, (hiddenFolders.get(folder) ?? 0) + 1);
      continue;
    }
    const path = `${prefix}${f.rel}`;
    if (hiddenAt >= 0) skipped.push({ path, reason: HIDDEN_FILE });
    else if (extname(name).toLowerCase() === ZIP_EXTENSION) skipped.push({ path, reason: NESTED_ZIP });
    else if (fileTypeOf(name) === null) skipped.push({ path, reason: NOT_READ });
    else files.push({ name, path, read: async () => new Uint8Array(await readFile(f.absolute)) });
  }
  for (const [path, count] of hiddenFolders) skipped.push({ path, reason: `a hidden or system folder (${count === 1 ? "1 file" : `${count} files`} in it)` });
  return { files, skipped };
}

/**
 * The pictures that the Markdown files show go with those files: each such file can read them (`beside`), and they leave the list
 * of what was left out. A picture no Markdown file shows stays in that list. `top` is as for `sortOut`.
 */
async function withPictures(sorted: { files: BundleFile[]; skipped: SkippedFile[] }, found: readonly Found[], top: string | null): Promise<{ files: BundleFile[]; skipped: SkippedFile[] }> {
  const prefix = top === null ? "" : `${top}/`;
  const leftOut = new Set(sorted.skipped.filter((s) => s.reason === NOT_READ).map((s) => s.path));
  // By path from the root, without regard to capitals: a file's text and a zip made on another system may differ in them.
  const pictures = new Map<string, Found>();
  for (const f of found) if (isPictureName(f.rel) && leftOut.has(`${prefix}${f.rel}`)) pictures.set(f.rel.toLowerCase(), f);
  if (pictures.size === 0) return sorted;
  const shown = new Set<string>();
  const files: BundleFile[] = [];
  for (const file of sorted.files) {
    if (fileTypeOf(file.name) !== "md") {
      files.push(file);
      continue;
    }
    const rel = file.path.slice(prefix.length);
    const folder = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
    const find = (reference: string): Found | undefined => {
      const place = placeBeside(folder, reference);
      return place === null ? undefined : pictures.get(place.toLowerCase());
    };
    try {
      for (const ref of pictureRefs(decodeText(await file.read()))) {
        const picture = ref.file === null ? undefined : find(ref.file);
        if (picture !== undefined) shown.add(`${prefix}${picture.rel}`);
      }
    } catch {
      // A file that cannot be read is refused when its turn comes.
    }
    files.push({
      ...file,
      beside: async (reference) => {
        const picture = find(reference);
        return picture === undefined ? null : new Uint8Array(await readFile(picture.absolute));
      },
    });
  }
  return { files, skipped: sorted.skipped.filter((s) => !shown.has(s.path)) };
}

// ---- A folder ---------------------------------------------------------------------------------------------------------------------

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Every regular file under a folder, in name order with numbers read as numbers ("Week 2" before "Week 10"). A link or other odd entry is left out. */
async function walk(root: string, rel = ""): Promise<{ found: Found[]; links: string[] }> {
  const found: Found[] = [];
  const links: string[] = [];
  const entries = (await readdir(join(root, rel), { withFileTypes: true })).sort((a, b) => collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const here = rel === "" ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) {
      const inner = await walk(root, here);
      found.push(...inner.found);
      links.push(...inner.links);
    } else if (e.isFile()) found.push({ rel: here, absolute: join(root, here) });
    else links.push(here);
  }
  return { found, links };
}

/** Reads a folder where it stands. */
export async function openFolder(folder: string): Promise<OpenedBundle> {
  const { found, links } = await walk(folder);
  const { files, skipped } = await withPictures(sortOut(found, basename(folder)), found, basename(folder));
  for (const link of links) skipped.push({ path: `${basename(folder)}/${link}`, reason: "a link or other entry that is not a file" });
  return { files, skipped, notes: [], cleanup: async () => undefined };
}

// ---- A zip ------------------------------------------------------------------------------------------------------------------------

interface Run {
  stdout: Buffer;
  stderr: string;
  failed: boolean;
  timedOut: boolean;
}

/** Runs tar with the options and never throws: its output, and whether it failed or was stopped. */
function runTar(tar: string, args: readonly string[], timeoutMs: number): Promise<Run> {
  return new Promise((resolve) => {
    execFile(tar, [...args], { windowsHide: true, encoding: "buffer", maxBuffer: Infinity, timeout: timeoutMs }, (error, stdout, stderr) => {
      const killed = error !== null && (error as { killed?: boolean }).killed === true;
      resolve({ stdout, stderr: stderr.toString("latin1"), failed: error !== null, timedOut: killed });
    });
  });
}

/** tar prints names in the computer's own code page, so a listing is read as UTF-8 when it is valid UTF-8 and as Windows-1252 when not. */
function decodeNames(bytes: Buffer): string[] {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  return text.split(/\r?\n/).filter((l) => l !== "");
}

const keyOf = (rel: string): string => rel.normalize("NFC").toLowerCase();

/** Every file under an unpacked folder, unsorted. */
async function listFiles(root: string, rel = ""): Promise<Found[]> {
  const found: Found[] = [];
  for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
    const here = rel === "" ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) found.push(...(await listFiles(root, here)));
    else if (e.isFile()) found.push({ rel: here, absolute: join(root, here) });
  }
  return found;
}

/** A wait in plain words: "10 minutes", "1 second". */
function waitWords(ms: number): string {
  if (ms >= 60_000) return `${Math.round(ms / 60_000)} minutes`;
  const seconds = Math.max(1, Math.round(ms / 1000));
  return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
}

/** The first line tar wrote to its error output. */
const firstLine = (stderr: string): string => stderr.trim().split(/\r?\n/)[0] ?? "";

/** The name every path in a zip starts with: the zip's, unless every file is under one top folder that already has that name (then null). */
function topOf(zipName: string, found: readonly Found[]): string | null {
  const name = zipName.replace(/\.zip$/i, "");
  // A Mac's __MACOSX folder beside the course folder does not count as a second top folder.
  const shown = found.filter((f) => !isHiddenName(f.rel.split("/")[0] as string));
  const roots = new Set(shown.map((f) => f.rel.split("/")[0] as string));
  const same = roots.size === 1 && shown.every((f) => f.rel.includes("/")) && keyOf([...roots][0] as string) === keyOf(name);
  return same ? null : name;
}

/**
 * Unpacks a zip into a new temporary folder and reads it. A zip tar cannot open at all is refused (FileRefused) with the reason; one it
 * opens only in part (a name it cannot read, a path too long, the time guard) is read as far as it went, and `notes` say so.
 */
export async function openZip(zipPath: string, options: UnpackOptions = {}): Promise<OpenedBundle> {
  const tar = options.tar ?? windowsTarPath();
  const timeoutMs = options.timeoutMs ?? UNPACK_TIMEOUT_MS;
  const name = basename(zipPath);
  const temp = await mkdtemp(join(options.tempRoot ?? tmpdir(), "otto-zip-"));
  const cleanup = async (): Promise<void> => void (await rm(temp, { recursive: true, force: true }));
  try {
    // The listing gives the zip's own order of its files; the unpacked folder gives their names as the computer reads them.
    const listed = await runTar(tar, ["-t", "-f", zipPath], timeoutMs);
    const order = new Map(decodeNames(listed.stdout).map((n, i) => [keyOf(n), i] as const));
    const unpacked = await runTar(tar, ["-x", "-f", zipPath, "-C", temp], timeoutMs);
    const found = await listFiles(temp);
    const notes: string[] = [];
    if (unpacked.timedOut) {
      notes.push(`Unpacking took more than ${waitWords(timeoutMs)}, so it was stopped. The files unpacked by then were taken.`);
    } else if (unpacked.failed) {
      if (found.length === 0) throw new FileRefused(`"${name}" could not be opened as a zip (${firstLine(unpacked.stderr) || "the unpacking program gave no reason"}).`);
      const unreadable = unpacked.stderr.split(/\r?\n/).filter((l) => /unreadable filename/i.test(l)).length;
      notes.push(
        unreadable > 0
          ? `${unreadable === 1 ? "One file in the zip has" : `${unreadable} files in the zip have`} a name that Windows' unpacking program cannot read, so ${unreadable === 1 ? "it was" : "they were"} left out.`
          : `Part of the zip could not be unpacked (${firstLine(unpacked.stderr) || "no reason given"}). The rest was taken.`,
      );
    }
    // The zip's order where tar's listing names the file, then the rest by name.
    const ranked = found.map((f) => ({ f, at: order.get(keyOf(f.rel)) ?? Number.MAX_SAFE_INTEGER }));
    ranked.sort((a, b) => a.at - b.at || collator.compare(a.f.rel, b.f.rel));
    const sorted = ranked.map((r) => r.f);
    const top = topOf(name, sorted);
    const { files, skipped } = await withPictures(sortOut(sorted, top), sorted, top);
    return { files, skipped, notes, cleanup };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

// ---- What the inbox is given ------------------------------------------------------------------------------------------------------

/** A dropped zip, opened when its turn comes. */
export function zipSource(zipPath: string, options: UnpackOptions = {}): BundleSource {
  return { name: basename(zipPath), what: "zip", open: () => openZip(zipPath, options) };
}

/** A dropped folder, read when its turn comes. */
export function folderSource(folder: string): BundleSource {
  return { name: basename(folder), what: "folder", open: () => openFolder(folder) };
}

/** What a dropped path is: a folder, a zip or a file; a path that cannot be looked at counts as a file, which is refused when its turn comes. */
export async function kindOfPath(path: string): Promise<BundleKind | "file"> {
  try {
    if ((await stat(path)).isDirectory()) return "folder";
  } catch {
    return "file";
  }
  return extname(path).toLowerCase() === ZIP_EXTENSION ? "zip" : "file";
}
