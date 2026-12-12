// Asks the Claude Code process a question that needs no prompt: the plan's usage, or the models the sign-in offers.
//
// The Agent SDK answers these as control requests to the Claude Code process, which needs no user message for them. The app opens a
// query in streaming-input mode whose input never gives a message, asks, and closes it, so nothing is sent to a model.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query, type Options, type Query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { cleanEnv } from "./env.ts";
import { withPackedClaude } from "./sign-in.ts";
import { callsSwitchedOff, NO_CALLS_MESSAGE } from "./no-calls.ts";

export interface QuietQueryOptions {
  env?: Record<string, string>;
  tempRoot?: string;
  /** How long the answer may take before it is given up. */
  timeoutMs: number;
}

/**
 * Opens a query with no prompt, puts one question to it with `ask`, and closes it. `what` names the question in the error a late
 * answer gives ("the usage reading"); `title` is the session's title, given so that Claude Code does not make one up.
 */
export async function askQuietly<T>(what: string, title: string, ask: (q: Query) => Promise<T>, options: QuietQueryOptions): Promise<T> {
  // OTTO_NO_CALLS=1: no query is opened, so nothing reaches the user's Claude account.
  if (callsSwitchedOff()) throw new Error(NO_CALLS_MESSAGE);
  const root = options.tempRoot ?? join(tmpdir(), "ottos-library-calls");
  mkdirSync(root, { recursive: true });
  const cwd = mkdtempSync(join(root, `${title}-`));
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
    title,
    env: options.env ?? cleanEnv(process.env),
    // In the installed app, Claude Code sits outside the packed archive (sign-in.ts, packedClaudeExecutable).
    ...withPackedClaude(),
  };
  const q = query({ prompt: noMessages(), options: params });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const give = ask(q);
    // When the timeout wins, closing the query rejects this request later; nobody is waiting for it then.
    give.catch(() => undefined);
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took longer than ${options.timeoutMs} ms`)), options.timeoutMs);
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
}
