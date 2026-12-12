// Reads the user's Claude plan usage from the Agent SDK without sending any prompt to a model.
//
// The SDK's usage method is a control request to the Claude Code process: the process asks the
// claude.ai usage endpoint for the plan's windows and answers. It needs no user message, so the app
// asks it through a query that is never given a prompt (quiet-query.ts).
// Measured 2026-11-27 on the user's sign-in: 885 ms from start to answer, no model call made.
// The method is marked experimental in the SDK, so anything it does not give is read as "no
// reading" and the app then behaves as it did before this check existed.
import { askQuietly } from "./quiet-query.ts";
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
  return () =>
    askQuietly("the usage reading", "usage-reading", (q) => q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), {
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.tempRoot === undefined ? {} : { tempRoot: options.tempRoot }),
      timeoutMs: options.timeoutMs ?? READ_TIMEOUT_MS,
    });
}
