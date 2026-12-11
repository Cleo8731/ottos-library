// The real Deepgram token request, once, with the key in this project's .env (M20.3). It runs only when OTTO_DEEPGRAM_TESTS=1, because it
// reaches Deepgram. It asks for a token and prints only "token ok" and how long the answer took, or why it failed; no sound is sent, and
// neither the key nor the token is ever printed or kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mintToken, readDeepgramKey } from "../src/core/dictation/token.ts";

test("the real key is given a token by Deepgram", { skip: process.env["OTTO_DEEPGRAM_TESTS"] !== "1" ? "needs OTTO_DEEPGRAM_TESTS=1 and the key in .env" : false }, async () => {
  const key = readDeepgramKey(join(import.meta.dirname, "..", ".env"));
  const started = performance.now();
  const result = await mintToken(key);
  const ms = Math.round(performance.now() - started);
  // Only the outcome is shown: never the key, never the token.
  console.log(result.ok ? `token ok (${ms} ms)` : `token failed: ${result.reason} (${result.message}) after ${ms} ms`);
  assert.ok(result.ok);
});
