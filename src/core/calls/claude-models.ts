// Reads which Claude models the user's sign-in offers, from the Agent SDK, without sending any prompt to a model.
//
// `supportedModels()` is a control request to the Claude Code process, asked through a query that is never given a prompt
// (quiet-query.ts). Measured 2026-12-11 on the user's sign-in: 1.7 seconds from start to answer, 14 rows naming 13 models, and the
// query gave no message but its title's, so no model was called.
import { parseClaudeModels, type ModelChoice } from "./models.ts";
import { askQuietly } from "./quiet-query.ts";

/**
 * A read still waiting after this long is given up, and the app keeps the list it had. The real read took 1.7 seconds
 * (2026-12-11), so this is about 12 times that.
 */
export const CLAUDE_MODELS_TIMEOUT_MS = 20_000;

/** Asks which Claude models the sign-in offers; resolves to them (empty when the answer held none), or rejects with why it could not. */
export type ClaudeModelsReader = () => Promise<ModelChoice[]>;

/** The reader that opens the Agent SDK's query with no prompt and asks for the models. */
export function sdkClaudeModels(options: { env?: Record<string, string>; timeoutMs?: number } = {}): ClaudeModelsReader {
  return async () => {
    const rows = await askQuietly("reading Claude's models", "models-reading", (q) => q.supportedModels(), {
      ...(options.env === undefined ? {} : { env: options.env }),
      timeoutMs: options.timeoutMs ?? CLAUDE_MODELS_TIMEOUT_MS,
    });
    return parseClaudeModels(rows);
  };
}
