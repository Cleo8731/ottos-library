// The Deepgram key and the short-lived token made from it (M20.3). This runs in the main process only: the key is found (key-store.ts)
// when a recording starts, goes to Deepgram in one request, and is never returned, logged or put in a message.
// What the window gets is the token, which stops working after 300 seconds.
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { DEEPGRAM_KEY_NAME, TOKEN_MESSAGE, TOKEN_SECONDS, type DictationTokenResult, type TokenProblem } from "../../shared/dictation.ts";

/** Deepgram's page for making a token from a key. */
export const GRANT_URL = "https://api.deepgram.com/v1/auth/grant";

/**
 * A guard against a request that never answers. A token request took 305 to 364 ms in three real requests
 * (2026-12-01, from this computer), so 30 s is about 80 times the largest. When it is hit the recording does not start and the box says so; nothing is retried.
 */
export const TOKEN_TIME_LIMIT_MS = 30_000;

/** The key from an `.env` file, or from the environment when the file has none; undefined when there is no key. Used only by a run from the project. */
export function readDeepgramKey(envFile: string, env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  let fromFile: string | undefined;
  try {
    fromFile = parseEnv(readFileSync(envFile, "utf8"))[DEEPGRAM_KEY_NAME];
  } catch {
    // No file, or one that cannot be read: the same as no key in it.
  }
  const key = (fromFile ?? env[DEEPGRAM_KEY_NAME] ?? "").trim();
  return key === "" ? undefined : key;
}

const problem = (reason: TokenProblem, message = TOKEN_MESSAGE[reason]): DictationTokenResult => ({ ok: false, reason, message });

/**
 * Asks Deepgram for a token that lasts 300 seconds. The key needs Member permission in Deepgram's console; a plain
 * transcription key is answered with 403. The answer's body is never copied into a message, only its status.
 */
export async function mintToken(key: string | undefined, fetchFn: typeof fetch = fetch, timeLimitMs: number = TOKEN_TIME_LIMIT_MS): Promise<DictationTokenResult> {
  if (key === undefined) return problem("no_key");
  let res: Response;
  try {
    res = await fetchFn(GRANT_URL, {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl_seconds: TOKEN_SECONDS }),
      signal: AbortSignal.timeout(timeLimitMs),
    });
  } catch {
    return problem("offline");
  }
  if (res.status === 401 || res.status === 403) return problem("refused");
  if (!res.ok) return problem("failed", `Deepgram could not give a token just now (it answered with status ${res.status}). Try again in a moment.`);
  let token: unknown;
  try {
    token = ((await res.json()) as { access_token?: unknown }).access_token;
  } catch {
    return problem("failed");
  }
  return typeof token === "string" && token !== "" ? { ok: true, token } : problem("failed");
}
