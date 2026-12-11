// Where the Deepgram key is kept and found (M20.3, milestone 5). The key pasted into Settings is stored locked, in its own file in the app's
// settings folder (not the study folder, so never in a backup or the zip). Locking is Electron's safeStorage (Windows' protection for the
// user's account); it is passed in as a pair of functions, so this file has no Electron in it and a test can drive it with fakes.
// Nothing here returns the key to the window: `status` and `save` answer with the status or a reason, and only `find` hands the key
// to the main process's own token request.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SAVE_MESSAGE, type DictationStatus, type SaveKeyResult } from "../../shared/dictation.ts";
import { mintToken, readDeepgramKey } from "./token.ts";

/** The pair that locks and unlocks text. In the app it is safeStorage's. */
export interface KeyLock {
  /** False when this computer cannot lock text; the key is then not saved (never kept as plain text). */
  available(): boolean;
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
}

/** The locked key's file in the settings folder. */
export const KEY_FILE_NAME = "deepgram-key.bin";

/** The saved key, or undefined when none is saved or the file cannot be unlocked (a file from another Windows account, say). */
export function readSavedKey(folder: string, lock: KeyLock): string | undefined {
  try {
    const key = lock.decrypt(readFileSync(join(folder, KEY_FILE_NAME))).trim();
    return key === "" ? undefined : key;
  } catch {
    return undefined;
  }
}

/** Locks the key and writes it. The file is written whole under another name and then renamed, so a stop halfway never leaves half a key. */
export function writeSavedKey(folder: string, lock: KeyLock, key: string): void {
  mkdirSync(folder, { recursive: true });
  const tmp = join(folder, `${KEY_FILE_NAME}.tmp`);
  writeFileSync(tmp, lock.encrypt(key));
  renameSync(tmp, join(folder, KEY_FILE_NAME));
}

export function removeSavedKey(folder: string): void {
  rmSync(join(folder, KEY_FILE_NAME), { force: true });
}

export interface DictationKeysDeps {
  /** The app's own settings folder (`app.getPath("userData")`). */
  folder: string;
  lock: KeyLock;
  /** True for an installed app. Only a run from the project may read the `.env` file. */
  packaged: boolean;
  /** The `.env` file of a run from the project. */
  envFile: () => string;
  /** The process's environment, which a run from the project may read as a fallback (the same as readDeepgramKey). */
  env?: Readonly<Record<string, string | undefined>>;
  fetchFn?: typeof fetch;
}

/** The key's whole life in the main process: where it comes from, what the window may know about it, saving and removing. */
export class DictationKeys {
  private readonly deps: DictationKeysDeps;

  constructor(deps: DictationKeysDeps) {
    this.deps = deps;
  }

  /** The key to use, read each time so a change needs no restart: the saved one, else (only from the project) the `.env` file's. */
  find(): { key: string; source: "settings" | "env-file" } | undefined {
    const saved = readSavedKey(this.deps.folder, this.deps.lock);
    if (saved !== undefined) return { key: saved, source: "settings" };
    if (this.deps.packaged) return undefined;
    const fromFile = readDeepgramKey(this.deps.envFile(), this.deps.env);
    return fromFile === undefined ? undefined : { key: fromFile, source: "env-file" };
  }

  /** What the window may know: whether a key is set and where from. Never the key. */
  status(): DictationStatus {
    const found = this.find();
    if (found === undefined) return { keySet: false };
    return found.source === "settings" ? { keySet: true, source: "settings" } : { keySet: true, source: "env-file", envFile: this.deps.envFile() };
  }

  /**
   * Checks the pasted key with one token request and saves it only when Deepgram accepts it. Anything else saves nothing and
   * says why. The token from the check is dropped at once.
   */
  async save(pasted: string): Promise<SaveKeyResult> {
    const key = pasted.trim();
    if (key === "") return { ok: false, reason: "empty", message: SAVE_MESSAGE.empty };
    if (!this.deps.lock.available()) return { ok: false, reason: "cannot_lock", message: SAVE_MESSAGE.cannot_lock };
    const checked = await mintToken(key, this.deps.fetchFn);
    if (!checked.ok) return checked;
    try {
      writeSavedKey(this.deps.folder, this.deps.lock, key);
    } catch {
      return { ok: false, reason: "failed", message: "The key works, but the app could not write it to this computer's settings folder, so it was not saved." };
    }
    return { ok: true, status: this.status() };
  }

  remove(): DictationStatus {
    removeSavedKey(this.deps.folder);
    return this.status();
  }
}
