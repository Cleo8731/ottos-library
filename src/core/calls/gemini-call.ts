// One call to Gemini, through Google's Antigravity command-line tool (`agy`), on the user's Google plan (R12). The call itself
// is the one every command-line tool shares (tool-call.ts); this file is what is Gemini's own: how its events read, and how
// pictures reach it. The answer's shape is enforced by the tool (`--json-schema`), and the app's tools reach it as a local MCP
// server. Real calls on 2026-12-11 showed each part working: a shaped answer, one of the app's tools, the tool's own web
// search, and a page read from a picture.
//
// The tool takes text only, so pictures (the pages of a scanned PDF, a photo of the user's work) are files in the call's
// working folder, and the request names them for the model to open with its own file reader. A picture in a reply of one of
// the app's tools reaches it the same way: as a file in that folder, which the reply names (codex-tools.ts).
import { basename } from "node:path";
import type * as z from "zod/v4";
import { MCP_SERVER, WEB_SEARCH_TOOL, type CallDeps, type CallRequest, type Ran, type ToolUses } from "./call-types.ts";
import { realGeminiBackend, type GeminiBackend, type GeminiEvent } from "./gemini-backend.ts";
import type { ResolvedSetting } from "./settings.ts";
import { runToolCall, type ToolTurn, type ToolTurnInput } from "./tool-call.ts";
import { ToolMissing } from "./tool-process.ts";
import { ZERO_USAGE, type Usage } from "./usage.ts";

let realBackend: GeminiBackend | undefined;
const backendOf = (deps: CallDeps): GeminiBackend => deps.gemini ?? (realBackend ??= realGeminiBackend());

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const record = (v: unknown): Record<string, unknown> | undefined => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : undefined);

/**
 * The tool's count for a turn. Its input tokens leave out the ones read from a cache, as the Agent SDK's do (a real turn's
 * steps, 2026-12-11: 2,322 input beside 9,457 cached), and its output tokens hold the thinking. It reports no tokens written
 * to a cache.
 */
function usageOfResult(raw: unknown): Usage {
  const u = record(raw) ?? {};
  return { input: num(u["input_tokens"]), output: num(u["output_tokens"]), cacheRead: num(u["cache_read_tokens"]), cacheWrite: 0 };
}

/**
 * The name the call log counts a tool under. The tool names one of the app's own tools either "mcp_ottos_<name>" or, for a
 * tool it loads late, "call_mcp_tool" with the name among its parameters; both are counted as Claude names them
 * ("mcp__ottos__<name>"). Its web search ("search_web") and reading a web page are counted as web search. Any other tool
 * keeps its own name.
 */
export function toolNameOf(toolName: string, parameters: Record<string, unknown> | undefined): string {
  if (toolName === "call_mcp_tool" && typeof parameters?.["ToolName"] === "string") return `mcp__${MCP_SERVER}__${parameters["ToolName"]}`;
  const own = new RegExp(`^mcp_+${MCP_SERVER}_+(.+)$`).exec(toolName);
  if (own !== null) return `mcp__${MCP_SERVER}__${own[1]}`;
  if (/search|read_url|browser/i.test(toolName)) return WEB_SEARCH_TOOL;
  return toolName;
}

/** Reads the events of one turn. `seen` is told the conversation the tool saved, so it can be deleted. */
export async function readGeminiTurn(events: AsyncIterable<GeminiEvent>, toolUses: ToolUses, seen: (conversationId: string) => void = () => undefined): Promise<ToolTurn> {
  const turn: ToolTurn = { texts: [], usage: ZERO_USAGE };
  try {
    for await (const e of events) {
      if (e["event"] === "step_update") {
        const step = record(e["step_update"]);
        // A tool is counted once, when its step is done.
        if (step?.["step_type"] !== "tool" || step["state"] !== "DONE") continue;
        const info = record(step["tool_info"]);
        const name = typeof step["tool_name"] === "string" ? step["tool_name"] : typeof info?.["name"] === "string" ? info["name"] : undefined;
        if (name === undefined) continue;
        const counted = toolNameOf(name, record(info?.["parameters"]));
        toolUses[counted] = (toolUses[counted] ?? 0) + 1;
      } else if (e["event"] === "result") {
        const result = record(e["result"]) ?? {};
        if (typeof result["conversation_id"] === "string" && result["conversation_id"] !== "") seen(result["conversation_id"]);
        turn.usage = usageOfResult(result["usage"]);
        const response = typeof result["response"] === "string" ? result["response"] : undefined;
        if (response !== undefined && response.trim() !== "") turn.texts.push(response);
        if (result["status"] === "SUCCESS") {
          // With a schema the tool gives the answer already read as JSON; its text is the fallback.
          const answer = result["structured_output"] !== undefined && result["structured_output"] !== null ? JSON.stringify(result["structured_output"]) : response;
          if (answer !== undefined) turn.answer = answer;
        } else {
          const err = result["error"];
          const said = typeof err === "string" ? err : typeof record(err)?.["message"] === "string" ? (record(err)?.["message"] as string) : undefined;
          turn.error = said ?? response ?? `Gemini stopped with the status ${String(result["status"])} and did not say why`;
        }
      }
    }
  } catch (e) {
    if (e instanceof ToolMissing) turn.missing = true;
    turn.error ??= e instanceof Error ? e.message : String(e);
  }
  return turn;
}

/** The request with its pictures named, for a model that opens them as files. */
function withPictures(input: ToolTurnInput): string {
  if (input.images.length === 0) return input.prompt;
  const names = input.images.map((file) => basename(file)).join(", ");
  return `${input.prompt}\n\n---\n\nThe pictures this request speaks of are files in your working folder (${input.cwd}), in this order: ${names}. Open each one with your file reader and look at it before you answer.`;
}

export function runGemini<S extends z.ZodObject>(deps: CallDeps, req: CallRequest<S>, setting: ResolvedSetting): Promise<Ran<z.infer<S>>> {
  const backend = backendOf(deps);
  return runToolCall(deps, req, setting, {
    provider: "gemini",
    name: "Gemini",
    status: () => backend.status(),
    // The tool's own web search needs no permission, so a job that may not search is told so.
    rules: (req) => `do not run shell commands and do not change files on this computer, and read no file but the pictures this request or a tool's reply names.${req.webSearch === true ? "" : " Do not search the web and do not open web pages."}`,
    toolPictures: "files",
    async turn(input, toolUses) {
      let saved: string | undefined;
      const turn = await readGeminiTurn(backend.run({ ...input, prompt: withPictures(input) }), toolUses, (id) => void (saved = id));
      if (saved !== undefined) await backend.forget(saved);
      return turn;
    },
  });
}
