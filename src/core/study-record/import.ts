// Importing a study record from a zip, in two steps the user sees apart:
//   prepareImport      unpacks the zip into a new temporary folder and checks it is a study record this app can open.
//                      The study folder is not touched.
//   replaceStudyFolder after the user's yes and a backup, swaps the study folder's contents for the unpacked record
//                      (or, given none, empties the study folder: the reset).
import { existsSync } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, rmdir, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { checkDatabaseFile } from "../backup/check.ts";
import { copyTree } from "../backup/files.ts";
import { DB_FILE_NAME } from "../db.ts";
import { DATABASE_FILES } from "./export.ts";
import { checkNotesRepository, EXPORT_MANIFEST, newestKnownSchema, readSchemaVersion } from "./manifest.ts";
import { extractZip, windowsTarPath } from "./zip.ts";

export interface PreparedImport {
  /** The temporary folder the zip was unpacked into: the record, with otto-export.json beside it when the zip had one. */
  folder: string;
  /** The zip's file name, for the confirm step. */
  fileName: string;
  /** From otto-export.json; null when the zip has none. */
  exportedAt: string | null;
  appVersion: string | null;
}

export type PrepareResult = { ok: true; prepared: PreparedImport } | { ok: false; reason: string };

export interface PrepareOptions {
  zipPath: string;
  tar?: string | undefined;
  tempRoot?: string | undefined;
  /** The newest schema version this app can open; the app's own migrations by default. */
  newestSchema?: number | undefined;
}

/** Unpacks and checks a zip. A zip that is not a usable study record gives the reason in plain words, and nothing is left behind. */
export async function prepareImport(options: PrepareOptions): Promise<PrepareResult> {
  const folder = await mkdtemp(join(options.tempRoot ?? tmpdir(), "otto-import-"));
  try {
    const refusal = await unpackAndCheck(options, folder);
    if (refusal !== null) {
      await rm(folder, { recursive: true, force: true });
      return { ok: false, reason: refusal };
    }
    const manifest = await readManifest(folder);
    return { ok: true, prepared: { folder, fileName: basename(options.zipPath), exportedAt: manifest?.exportedAt ?? null, appVersion: manifest?.appVersion ?? null } };
  } catch (e) {
    await rm(folder, { recursive: true, force: true });
    throw e;
  }
}

/** Drops an unpacked record that will not be used. */
export async function discardImport(prepared: PreparedImport): Promise<void> {
  await rm(prepared.folder, { recursive: true, force: true });
}

/** The reason in plain words that the unpacked folder is not a record this app can use, or null when it is one. */
async function unpackAndCheck(options: PrepareOptions, folder: string): Promise<string | null> {
  try {
    await extractZip(options.zipPath, folder, options.tar ?? windowsTarPath());
  } catch (e) {
    return `This is not a zip file the app can read, or it is damaged (${e instanceof Error ? e.message : String(e)}). Nothing was changed.`;
  }
  const dbPath = join(folder, DB_FILE_NAME);
  if (!existsSync(dbPath)) {
    return `This zip is not a study record: it has no ${DB_FILE_NAME} at its top. Choose a zip saved by Export on this tab. Nothing was changed.`;
  }
  if (!existsSync(join(folder, "notes"))) {
    return "This zip is not a whole study record: it has no notes folder. Choose a zip saved by Export on this tab. Nothing was changed.";
  }
  // A link could point out of the folder to somewhere else on this computer; a study record has none.
  const link = await findLink(folder);
  if (link !== null) return `This zip holds a link (${link}), which a study record does not, so it was not used. Nothing was changed.`;

  const check = checkDatabaseFile(dbPath);
  if (check !== "ok") return `The database in this zip is damaged (${check}), so it was not used. Nothing was changed.`;

  let version: number;
  try {
    version = readSchemaVersion(dbPath);
  } catch {
    return `The ${DB_FILE_NAME} in this zip is not one of this app's databases, so it was not used. Nothing was changed.`;
  }
  const newest = options.newestSchema ?? newestKnownSchema();
  const manifest = await readManifest(folder);
  const claimed = Math.max(version, manifest?.schemaVersion ?? 0);
  if (claimed > newest) {
    return `A newer version of Otto's Library made this record (its database is at version ${claimed}; this app opens up to version ${newest}). Install that version of the app first, then import again. Nothing was changed.`;
  }
  try {
    await checkNotesRepository(join(folder, "notes"));
  } catch (e) {
    return `The notes' history in this zip is damaged (${e instanceof Error ? e.message : String(e)}), so it was not used. Nothing was changed.`;
  }
  return null;
}

/** The path (inside the folder) of the first link found, or null. */
async function findLink(dir: string, prefix = ""): Promise<string | null> {
  for (const entry of await readdir(dir)) {
    const path = join(dir, entry);
    const info = await lstat(path);
    if (info.isSymbolicLink()) return `${prefix}${entry}`;
    if (info.isDirectory()) {
      const inner = await findLink(path, `${prefix}${entry}/`);
      if (inner !== null) return inner;
    }
  }
  return null;
}

/** otto-export.json, or null when the zip has none or it cannot be read; import does not need it. */
async function readManifest(folder: string): Promise<{ exportedAt: string | null; appVersion: string | null; schemaVersion: number } | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(folder, EXPORT_MANIFEST), "utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const m = parsed as Record<string, unknown>;
    return {
      exportedAt: typeof m["exportedAt"] === "string" ? m["exportedAt"] : null,
      appVersion: typeof m["appVersion"] === "string" ? m["appVersion"] : null,
      schemaVersion: typeof m["schemaVersion"] === "number" && Number.isFinite(m["schemaVersion"]) ? m["schemaVersion"] : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Replaces everything in the study folder with the unpacked record, or with nothing when `prepared` is null (the reset: the
 * study folder is left empty, as on a new computer). The app must have closed its database and every file
 * it holds there. The old contents are first moved, not deleted, into a folder inside the study folder; the database goes
 * first, because Windows refuses to move a file the app still has open, which stops the swap before anything has changed.
 * If any step fails, what was done is undone and the old contents are back as they were. When the swap succeeds the old
 * contents are deleted: the backup taken before it is the way back.
 * Returns the folder the old contents could not be deleted from, or null.
 */
export async function replaceStudyFolder(studyDir: string, prepared: PreparedImport | null, asideName: string): Promise<string | null> {
  await mkdir(studyDir, { recursive: true });
  const current = (await readdir(studyDir)).sort((a, b) => Number(DATABASE_FILES.includes(b)) - Number(DATABASE_FILES.includes(a)));
  const incoming = prepared === null ? [] : (await readdir(prepared.folder)).filter((name) => name !== EXPORT_MANIFEST).map((name) => ({ name, from: join(prepared.folder, name) }));
  const aside = join(studyDir, asideName);
  await mkdir(aside);

  const moved: string[] = [];
  const copied: string[] = [];
  try {
    for (const name of current) {
      try {
        await rename(join(studyDir, name), join(aside, name));
      } catch (e) {
        throw new Error(`Could not move ${name} out of the way (${e instanceof Error ? e.message : String(e)}). Is something still using it?`);
      }
      moved.push(name);
    }
    for (const { name, from } of incoming) {
      const to = join(studyDir, name);
      const info = await stat(from);
      // Counted before the copy, so a copy that stops halfway is removed too.
      copied.push(name);
      if (info.isDirectory()) {
        await copyTree(from, to);
      } else {
        await copyFile(from, to);
        await utimes(to, info.atime, info.mtime);
      }
    }
  } catch (e) {
    // Undo: remove what was copied in, put back what was moved.
    for (const name of [...copied].reverse()) await rm(join(studyDir, name), { recursive: true, force: true });
    for (const name of [...moved].reverse()) await rename(join(aside, name), join(studyDir, name));
    await rmdir(aside);
    throw e;
  }
  try {
    await rm(aside, { recursive: true, force: true });
    return null;
  } catch {
    return aside;
  }
}
