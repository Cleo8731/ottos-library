// Token usage of one model call, as the Agent SDK reports it. The app shows no money
// figures; the counts go in the model_calls table.
import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export const ZERO_USAGE: Usage = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

/** The SDK's per-model totals for a call (its `modelUsage`). */
type ModelUsageTotals = SDKResultMessage["modelUsage"];

/**
 * A call's usage and the models that ran it, from the final result's per-model totals.
 * These cover every request of the call (a rewrite's included), not only the main loop.
 */
export function usageOf(modelUsage: ModelUsageTotals | undefined): { usage: Usage; models: string[] } {
  const usage = { ...ZERO_USAGE };
  const models = Object.keys(modelUsage ?? {}).sort();
  for (const m of Object.values(modelUsage ?? {})) {
    usage.input += m.inputTokens;
    usage.output += m.outputTokens;
    usage.cacheRead += m.cacheReadInputTokens;
    usage.cacheWrite += m.cacheCreationInputTokens;
  }
  return { usage, models };
}
