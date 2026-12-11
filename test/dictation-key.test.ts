// Where the Deepgram key is kept and found (M20.3, milestone 5): the locked file in the settings folder, the order the key is looked
// for in, and saving a pasted key only when Deepgram accepts it. Locking is driven by a fake pair of functions, so nothing here
// touches Electron's safeStorage; Deepgram is a fake fetch, so nothing goes to the network.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DictationKeys, KEY_FILE_NAME, readSavedKey, removeSavedKey, writeSavedKey, type KeyLock } from "../src/core/dictation/key-store.ts";
import { GRANT_URL } from "../src/core/dictation/token.ts";
import { SAVE_MESSAGE, TOKEN_MESSAGE } from "../src/shared/dictation.ts";

const KEY = "test-key-0123456789abcdef";
const ENV_KEY = "env-key-0123456789abcdef";
const TOKEN = "test-token-fedcba9876543210";

/** A fake lock that scrambles the text, so a file holding the key as plain text would be seen. */
function fakeLock(available = true): KeyLock {
  return {
    available: () => available,
    encrypt: (text) => Buffer.from(`locked:${Buffer.from(text, "utf8").toString("base64")}`),
    decrypt: (data) => {
      const raw = data.toString("utf8");
      if (!raw.startsWith("locked:")) throw new Error("not locked by this account");
      return Buffer.from(raw.slice("locked:".length), "base64").toString("utf8");
    },
  };
}

const folders: string[] = [];
function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "otto-key-"));
  folders.push(dir);
  return dir;
}
afterEach(() => {
  for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true });
});

function envFile(text: string): string {
  const path = join(folder(), ".env");
  writeFileSync(path, text);
  return path;
}

const answering = (status: number): { fetch: typeof fetch; calls: number } => {
  const fake = { calls: 0, fetch: undefined as unknown as typeof fetch };
  fake.fetch = (async (input: string | URL | Request): Promise<Response> => {
    fake.calls += 1;
    assert.equal(String(input), GRANT_URL);
    return new Response(JSON.stringify({ access_token: TOKEN }), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return fake;
};

function keys(over: Partial<ConstructorParameters<typeof DictationKeys>[0]> & { folder: string }): DictationKeys {
  return new DictationKeys({ lock: fakeLock(), packaged: true, envFile: () => join(over.folder, "no-such.env"), env: {}, ...over });
}

test("a saved key is written locked, read back, and removed", () => {
  const dir = folder();
  const lock = fakeLock();
  assert.equal(readSavedKey(dir, lock), undefined);
  writeSavedKey(dir, lock, KEY);
  const onDisk = readFileSync(join(dir, KEY_FILE_NAME));
  assert.ok(!onDisk.toString("utf8").includes(KEY), "the file never holds the key as plain text");
  assert.equal(readSavedKey(dir, lock), KEY);
  assert.deepEqual(readdirSync(dir), [KEY_FILE_NAME], "no half-written file is left behind");
  writeSavedKey(dir, lock, "another-key-0123456789");
  assert.equal(readSavedKey(dir, lock), "another-key-0123456789");
  removeSavedKey(dir);
  assert.equal(readSavedKey(dir, lock), undefined);
  assert.ok(!existsSync(join(dir, KEY_FILE_NAME)));
  assert.doesNotThrow(() => removeSavedKey(dir), "removing when nothing is saved is fine");
});

test("a file that cannot be unlocked is the same as no saved key", () => {
  const dir = folder();
  writeFileSync(join(dir, KEY_FILE_NAME), "scrambled by another Windows account");
  assert.equal(readSavedKey(dir, fakeLock()), undefined);
});

test("the saved key wins; the .env file is read only when the app is not packaged", () => {
  const dir = folder();
  const file = envFile(`DEEPGRAM_API_KEY=${ENV_KEY}\n`);
  const lock = fakeLock();

  // Not packaged, nothing saved: the .env file's key.
  const dev = keys({ folder: dir, packaged: false, envFile: () => file });
  assert.deepEqual(dev.find(), { key: ENV_KEY, source: "env-file" });
  assert.deepEqual(dev.status(), { keySet: true, source: "env-file", envFile: file });

  // A saved key beats the file, in either kind of run.
  writeSavedKey(dir, lock, KEY);
  assert.deepEqual(dev.find(), { key: KEY, source: "settings" });
  assert.deepEqual(dev.status(), { keySet: true, source: "settings" });

  // Packaged: the file is never read, even when it holds a key.
  removeSavedKey(dir);
  const installed = keys({ folder: dir, packaged: true, envFile: () => file, env: { DEEPGRAM_API_KEY: ENV_KEY } });
  assert.equal(installed.find(), undefined);
  assert.deepEqual(installed.status(), { keySet: false });
  writeSavedKey(dir, lock, KEY);
  assert.deepEqual(installed.find(), { key: KEY, source: "settings" });
});

test("saving needs no restart: the next find sees the new key, and removing falls back", async () => {
  const dir = folder();
  const fake = answering(200);
  const k = keys({ folder: dir, fetchFn: fake.fetch });
  assert.equal(k.find(), undefined);
  const saved = await k.save(KEY);
  assert.deepEqual(saved, { ok: true, status: { keySet: true, source: "settings" } });
  assert.equal(k.find()?.key, KEY);
  assert.deepEqual(k.remove(), { keySet: false });
  assert.equal(k.find(), undefined);
});

test("a pasted key is trimmed, checked with Deepgram once, and saved only when it works", async () => {
  const dir = folder();
  const fake = answering(200);
  const result = await keys({ folder: dir, fetchFn: fake.fetch }).save(`  ${KEY}\n`);
  assert.equal(result.ok, true);
  assert.equal(fake.calls, 1);
  assert.equal(readSavedKey(dir, fakeLock()), KEY);
});

test("an empty key is refused without asking Deepgram", async () => {
  const dir = folder();
  const fake = answering(200);
  const result = await keys({ folder: dir, fetchFn: fake.fetch }).save("   ");
  assert.deepEqual(result, { ok: false, reason: "empty", message: SAVE_MESSAGE.empty });
  assert.equal(fake.calls, 0);
  assert.equal(readSavedKey(dir, fakeLock()), undefined);
});

test("a key Deepgram refuses, or cannot answer for, is not saved and the reason is in plain words", async () => {
  for (const [status, reason] of [[401, "refused"], [403, "refused"], [500, "failed"]] as const) {
    const dir = folder();
    writeSavedKey(dir, fakeLock(), KEY);
    const result = await keys({ folder: dir, fetchFn: answering(status).fetch }).save("another-key-0123456789");
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.reason, reason);
    if (reason === "refused") assert.equal(result.message, TOKEN_MESSAGE.refused);
    assert.equal(readSavedKey(dir, fakeLock()), KEY, "the key that was saved before is left as it was");
  }
  const dir = folder();
  const offline = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  const result = await keys({ folder: dir, fetchFn: offline }).save(KEY);
  assert.deepEqual(result, { ok: false, reason: "offline", message: TOKEN_MESSAGE.offline });
  assert.equal(readSavedKey(dir, fakeLock()), undefined);
});

test("when this computer cannot lock the key, nothing is saved, and no plain text is written", async () => {
  const dir = folder();
  const fake = answering(200);
  const result = await keys({ folder: dir, lock: fakeLock(false), fetchFn: fake.fetch }).save(KEY);
  assert.deepEqual(result, { ok: false, reason: "cannot_lock", message: SAVE_MESSAGE.cannot_lock });
  assert.equal(fake.calls, 0);
  assert.deepEqual(readdirSync(dir), []);
});

test("nothing the window can ask for contains the key or the token", async () => {
  const dir = folder();
  const file = envFile(`DEEPGRAM_API_KEY=${ENV_KEY}\n`);
  const k = keys({ folder: dir, packaged: false, envFile: () => file, fetchFn: answering(200).fetch });
  const answers: unknown[] = [k.status()];
  answers.push(await k.save(KEY), k.status(), k.remove(), k.status());
  const refused = await keys({ folder: dir, fetchFn: answering(403).fetch }).save(KEY);
  answers.push(refused);
  const text = JSON.stringify(answers);
  for (const secret of [KEY, ENV_KEY, TOKEN]) assert.ok(!text.includes(secret), "an answer to the window held a secret");
});
