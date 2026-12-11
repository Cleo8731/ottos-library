// Reads the user's Claude plan usage from the Agent SDK without sending any prompt to a model.
//
// The SDK's usage method is a control request to the Claude Code process: the process asks the
// claude.ai usage endpoint for the plan's windows and answers. It needs no user message, so the app
// opens a query in streaming-input mode whose input never yields a message, asks, and closes it.
// Measured 2026-11-27 on the user's sign-in: 885 ms from start to answer, no model call made.
// The method is marked experimental in the SDK, so anything it does not give is read as "no
// reading" and the app then behaves as it did before this check existed.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query, type Options, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { cleanEnv } from "./env.ts";
import { withPackedClaude } from "./sign-in.ts";
import { callsSwitchedOff, NO_CALLS_MESSAGE } from "./no-calls.ts";
import type { RawUsage } from "./usage-windows.ts";

/**
 * A read still waiting after this long is given up: the work goes on without a reading and the
 * query is closed. The largest real read took 885 ms (2026-11-27), so this is 22 times that.
 */
export const READ_TIMEOUT_MS = 20_000;

/** Asks for the plan's usage windows; resolves to the raw answer, or rejects with why it could not. */
export type UsageReader = () => Promise<RawUsage>;

export interface UsageReaderOptions {
  env?: Record<string, string>;
  tempRoot?: string;
  timeoutMs?: number;
}

/** The reader that opens the Agent SDK's query with no prompt and asks for the usage. */
export function sdkUsageReader(options: UsageReaderOptions = {}): UsageReader {
  return async () => {
    // OTTO_NO_CALLS=1: no query is opened, so nothing reaches the user's Claude account; the app then behaves as with no reading.
    if (callsSwitchedOff()) throw new Error(NO_CALLS_MESSAGE);
    const root = options.tempRoot ?? join(tmpdir(), "ottos-library-calls");
    mkdirSync(root, { recursive: true });
    const cwd = mkdtempSync(join(root, "usage-"));
    // The query's input waits here and never gives a message, so no prompt is sent.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function* noMessages(): AsyncGenerator<SDKUserMessage> {
      await gate;
    }
    const params: Options = {
      cwd,
      // The same clean setup as every call (R11): nothing from this computer's Claude settings, no tools.
      settingSources: [],
      tools: [],
      skills: [],
      plugins: [],
      strictMcpConfig: true,
      persistSession: false,
      title: "usage-reading",
      env: options.env ?? cleanEnv(process.env),
      // In the installed app, Claude Code sits outside the packed archive (sign-in.ts, packedClaudeExecutable).
      ...withPackedClaude(),
    };
    const q = query({ prompt: noMessages(), options: params });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const give = q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
      // When the timeout wins, closing the query rejects this request later; nobody is waiting for it then.
      give.catch(() => undefined);
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`the usage reading took longer than ${READ_TIMEOUT_MS} ms`)), options.timeoutMs ?? READ_TIMEOUT_MS);
      });
      return await Promise.race([give, late]);
    } finally {
      clearTimeout(timer);
      release();
      q.close();
      try {
        rmSync(cwd, { recursive: true, force: true });
      } catch {
        // The process may hold the folder for a moment; it is under the system temp folder.
      }
    }
  };
}
