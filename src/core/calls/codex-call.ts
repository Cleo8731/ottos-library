// One call to Codex, through the Codex command-line tool, on the user's ChatGPT sign-in (R12). The call itself is the one
// every command-line tool shares (tool-call.ts); this file is what is Codex's own: how a turn is started and how its events
// read. The answer's shape is enforced by Codex (`--output-schema`), and the app's tools reach it as a local MCP server.
import type * as z from "zod/v4";
import { CodexMissing, realCodexBackend, type CodexBackend, type CodexEvent } from "./codex-backend.ts";
import { MCP_SERVER, WEB_SEARCH_TOOL, type CallDeps, type CallRequest, type Ran, type ToolUses } from "./call-types.ts";
import type { Outage } from "./outage.ts";
import type { ResolvedSetting } from "./settings.ts";
import { outageFromText, runToolCall, type ToolTurn } from "./tool-call.ts";
import { ZERO_USAGE, type Usage } from "./usage.ts";

let realBackend: CodexBackend | undefined;
const backendOf = (deps: CallDeps): CodexBackend => deps.codex ?? (realBackend ??= realCodexBackend());

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Codex counts cached tokens inside its input tokens; the log keeps them apart, as the Agent SDK does. */
function usageOfEvent(raw: unknown): Usage {
  const u = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const cached = num(u["cached_input_tokens"]);
  return { input: Math.max(0, num(u["input_tokens"]) - cached), output: num(u["output_tokens"]), cacheRead: cached, cacheWrite: num(u["cache_write_input_tokens"]) };
}

/** A transient notice Codex prints while it retries; it is not a failure. */
const isRetryNotice = (message: string): boolean => /^reconnecting\b/i.test(message.trim());

/** Reads the events of one turn. */
async function readTurn(events: AsyncIterable<CodexEvent>, toolUses: ToolUses): Promise<ToolTurn> {
  const turn: ToolTurn = { texts: [], usage: ZERO_USAGE };
  let lastError: string | undefined;
  try {
    for await (const e of events) {
      const type = e["type"];
      if (type === "item.completed" && typeof e["item"] === "object" && e["item"] !== null) {
        const item = e["item"] as Record<string, unknown>;
        if (item["type"] === "agent_message" && typeof item["text"] === "string") {
          turn.texts.push(item["text"]);
          turn.answer = item["text"];
        } else if (item["type"] === "mcp_tool_call" && typeof item["tool"] === "string") {
          const name = `mcp__${MCP_SERVER}__${item["tool"]}`;
          toolUses[name] = (toolUses[name] ?? 0) + 1;
        } else if (item["type"] === "web_search") {
          toolUses[WEB_SEARCH_TOOL] = (toolUses[WEB_SEARCH_TOOL] ?? 0) + 1;
        }
      } else if (type === "turn.completed") {
        turn.usage = usageOfEvent(e["usage"]);
      } else if (type === "turn.failed") {
        const err = e["error"] as { message?: unknown } | undefined;
        turn.error = typeof err?.message === "string" ? err.message : "Codex stopped without saying why";
      } else if (type === "error" && typeof e["message"] === "string" && !isRetryNotice(e["message"])) {
        lastError = e["message"];
      }
    }
  } catch (e) {
    if (e instanceof CodexMissing) turn.missing = true;
    turn.error ??= e instanceof Error ? e.message : String(e);
  }
  if (turn.error === undefined && turn.answer === undefined && lastError !== undefined) turn.error = lastError;
  return turn;
}

/** The outage a failed Codex turn shows, from Codex's own error text; undefined for any other failure. */
export function codexOutageOf(error: string, missing = false): Outage | undefined {
  return outageFromText("codex", error, missing);
}

export function runCodex<S extends z.ZodObject>(deps: CallDeps, req: CallRequest<S>, setting: ResolvedSetting): Promise<Ran<z.infer<S>>> {
  const backend = backendOf(deps);
  return runToolCall(deps, req, setting, {
    provider: "codex",
    name: "Codex",
    status: () => backend.status(),
    rules: () => "do not run shell commands and do not read or change files on this computer.",
    // Codex shows the model the pictures of a tool's reply (a real call with seven, 2026-12-13).
    toolPictures: "parts",
    turn: (input, toolUses) => readTurn(backend.run(input), toolUses),
  });
}
