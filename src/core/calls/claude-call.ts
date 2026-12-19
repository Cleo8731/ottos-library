// One call to Claude, through the Agent SDK, on the user's own subscription sign-in (R10).
//
// - The call runs in the app's own clean Claude Code setup (R11): no settings, CLAUDE.md,
//   skills, plugins, hooks or MCP servers from this computer, no built-in tools except
//   web search when the request asks for it, and a working folder of its own under the
//   system temp folder. A request may also add the app's own tools (app-tools.ts) to the
//   same tool server as the output tool.
// - The model gives its answer by calling one tool with a fixed shape; code checks the
//   input before anything uses it (R23). A bad shape goes back to the model once for a
//   rewrite; a second bad shape is a refusal.
// - A model that will not do the job calls the decline tool instead, and a stop by Claude's
//   safety check is read from the SDK's messages; both end the call as "declined" (declined.ts).
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSdkMcpServer, query, tool, type Options, type SDKPartialAssistantMessage, type SDKResultMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod/v4";
import { cleanEnv } from "./env.ts";
import { withPackedClaude } from "./sign-in.ts";
import { systemClock } from "../clock.ts";
import { checkAnswer, modelFacingFields } from "./output-shape.ts";
import { partialStringField } from "./partial-json.ts";
import { noteMessage, outageOf, type CallFacts, type Outage } from "./outage.ts";
import type { ResolvedSetting } from "./settings.ts";
import { usageOf, ZERO_USAGE } from "./usage.ts";
import { replyContent } from "./app-tools.ts";
import { DECLINE_TOOL, DEFAULT_TIMEOUT_MS, MAX_TRIES, MCP_SERVER, NO_ANSWER, WEB_SEARCH_TOOL, type AnswerTry, type CallDeps, type CallOutcome, type CallRequest, type Declined, type ImageFile, type Ran, type ToolUses } from "./call-types.ts";
import { declinedOf, declineRule, noteCheck, type CheckFacts } from "./declined.ts";
import { attachedName } from "./attachment-names.ts";

/** The parts of a user message this layer builds: attached PDFs, pictures and files read as text, then the request's text. */
type ContentBlock =
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } }
  | { type: "image"; source: { type: "base64"; media_type: "image/png" | "image/jpeg"; data: string } }
  | { type: "text"; text: string };

/**
 * The request as the SDK takes it: the text alone, or one message with the attached files before the text. Each PDF and each set of
 * pictures comes after its name, the pictures numbered across the request (attachment-names.ts), so the prompt can say which is which.
 */
export function promptFor(req: Pick<CallRequest<z.ZodObject>, "prompt" | "attachments">): string | AsyncIterable<SDKUserMessage> {
  const attachments = req.attachments ?? [];
  if (attachments.length === 0) return req.prompt;
  const content: ContentBlock[] = [];
  let next = 1;
  for (const a of attachments) {
    if (a.kind === "pdf") {
      content.push({ type: "text", text: `[${attachedName({ kind: "pdf", label: a.label, pictures: 0 }, next)}]` });
      content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(a.data).toString("base64") } });
    } else if (a.kind === "text") content.push({ type: "text", text: a.text });
    else if (a.images.length > 0) {
      content.push({ type: "text", text: `[${attachedName({ kind: "images", label: a.label, pictures: a.images.length }, next)}]` });
      next += a.images.length;
      for (const image of a.images) content.push({ type: "image", source: { type: "base64", media_type: image.mediaType, data: Buffer.from(image.data).toString("base64") } });
    }
  }
  content.push({ type: "text", text: req.prompt });
  async function* one(): AsyncGenerator<SDKUserMessage> {
    yield { type: "user", message: { role: "user", content }, parent_tool_use_id: null };
  }
  return one();
}

/** What the output tool's handler has seen so far. */
interface ToolState<T> {
  tries: number;
  /** Each answer the model gave, with its time and what the checks found. */
  answers: AnswerTry[];
  accepted?: { value: T };
  /** The last input the model gave, accepted or not. */
  lastInput?: unknown;
  /** The problems found in the latest refused input. */
  problems: string[];
  /** The latest input, when it was refused by an extra check although it has the schema's shape. */
  lastParsed?: T;
  /** The shape was refused on every try. */
  refused: boolean;
  /** The model called the decline tool, with its sentence. */
  declined?: string;
}

function toolReply(text: string, how: "error" | "continue" | "end", images?: readonly ImageFile[]): CallToolResult {
  const result: CallToolResult = { content: replyContent({ text, ...(images === undefined ? {} : { images }) }) };
  if (how === "error") result.isError = true;
  // The CLI ends the turn on a successful result with this flag, with no further request.
  else if (how === "end") result._meta = { "claude/endTurn": true };
  return result;
}

/**
 * Follows the SDK's stream events for the output tool's call and passes on the text of one field as it grows. The tool's
 * input arrives as pieces of JSON; each new tool block (the rewrite after a refusal is one) starts the field over.
 */
function outputStreamer(toolName: string, stream: NonNullable<CallRequest<z.ZodObject>["stream"]>): (event: SDKPartialAssistantMessage["event"]) => void {
  let block: number | undefined;
  let json = "";
  let sent = "";
  return (event) => {
    if (event.type === "content_block_start") {
      if (event.content_block.type === "tool_use" && event.content_block.name === toolName) {
        block = event.index;
        json = "";
        sent = "";
        stream.onText("");
      } else if (event.index === block) {
        block = undefined;
      }
    } else if (event.type === "content_block_delta" && event.index === block && event.delta.type === "input_json_delta") {
      json += event.delta.partial_json;
      const text = partialStringField(json, stream.field);
      if (text !== null && text !== sent) {
        sent = text;
        stream.onText(text);
      }
    }
  };
}

export async function runClaude<S extends z.ZodObject>(deps: CallDeps, req: CallRequest<S>, setting: ResolvedSetting): Promise<Ran<z.infer<S>>> {
  type T = z.infer<S>;
  const toolName = req.shape.name;
  const system = `${req.system}\n\nGive your answer by calling the ${toolName} tool, once. Do not answer in plain text. ${declineRule(DECLINE_TOOL)}`;
  if (setting.effort === "ultra") throw new Error("Claude's models do not offer the effort \"ultra\"");

  const clock = deps.clock ?? systemClock;
  const state: ToolState<T> = { tries: 0, answers: [], problems: [], refused: false };
  const appTools = (req.tools ?? []).map((t) =>
    tool(t.name, t.description, t.fields, async (input) => {
      try {
        const reply = await t.run(input as Record<string, unknown>);
        return toolReply(reply.text, reply.isError === true ? "error" : "continue", reply.images);
      } catch (e) {
        // A bug or an outage inside a tool is told to the model, which can go on without it.
        return toolReply(`The ${t.name} tool failed: ${e instanceof Error ? e.message : String(e)}`, "error");
      }
    }),
  );
  const server = createSdkMcpServer({
    name: MCP_SERVER,
    version: "0.1.0",
    alwaysLoad: true,
    tools: [
      ...appTools,
      tool(toolName, req.shape.description, modelFacingFields(req.shape.schema), async (input) => {
        if (state.accepted !== undefined || state.refused) return toolReply("The answer is already settled. Stop.", "end");
        state.tries += 1;
        state.lastInput = input;
        const at = clock();
        const checked = await checkAnswer(req.shape, input);
        state.answers.push({ at, answer: JSON.stringify(input), problems: checked.ok ? [] : checked.problems });
        if (checked.ok) {
          state.accepted = { value: checked.value };
          return toolReply("Accepted.", "end");
        }
        state.problems = checked.problems;
        if (checked.parsed === undefined) delete state.lastParsed;
        else state.lastParsed = checked.parsed;
        if (state.tries < MAX_TRIES) {
          const list = checked.problems.map((p) => `- ${p}`).join("\n");
          return toolReply(`Refused:\n${list}\nRewrite your answer once, fixing each point, and call ${toolName} again.`, "error");
        }
        state.refused = true;
        return toolReply("Refused again. Stop; the answer is dropped.", "end");
      }),
      tool(DECLINE_TOOL, `Use only in place of ${toolName}, when you will not do this task at all because it goes against your usage policies or safety rules.`, { why: z.string().describe("One sentence: what you will not do, and why.") }, async (input) => {
        if (state.accepted !== undefined || state.refused || state.declined !== undefined) return toolReply("The answer is already settled. Stop.", "end");
        state.declined = input.why;
        return toolReply("Noted. Stop.", "end");
      }),
    ],
  });

  const root = deps.tempRoot ?? join(tmpdir(), "ottos-library-calls");
  mkdirSync(root, { recursive: true });
  const cwd = mkdtempSync(join(root, `${req.job}-`));
  const abort = new AbortController();
  const timeoutMs = deps.timeoutMs ?? setting.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, timeoutMs);

  const options: Options = {
    model: setting.model,
    effort: setting.effort,
    cwd,
    // Isolation: no user, project or local settings, no skills or plugins, no built-in
    // tools but web search when asked for, and only our own tool server.
    settingSources: [],
    tools: req.webSearch === true ? [WEB_SEARCH_TOOL] : [],
    skills: [],
    plugins: [],
    mcpServers: { [MCP_SERVER]: server },
    strictMcpConfig: true,
    allowedTools: [`mcp__${MCP_SERVER}__${toolName}`, ...appTools.map((t) => `mcp__${MCP_SERVER}__${t.name}`), ...(req.webSearch === true ? [WEB_SEARCH_TOOL] : []), `mcp__${MCP_SERVER}__${DECLINE_TOOL}`],
    permissionMode: "dontAsk",
    permissionPrompts: "none",
    systemPrompt: system,
    // A title of our own: without one, Claude Code writes a title from the first message with a second model.
    title: req.job,
    persistSession: false,
    env: deps.env ?? cleanEnv(process.env),
    abortController: abort,
    // In the installed app, Claude Code sits outside the packed archive (sign-in.ts, packedClaudeExecutable).
    ...withPackedClaude(),
    // The SDK sends the pieces of the model's tool call as it writes them only when asked.
    ...(req.stream === undefined ? {} : { includePartialMessages: true }),
  };

  let facts: CallFacts = {};
  let check: CheckFacts = {};
  const texts: string[] = [];
  const toolUses: ToolUses = {};
  let result: SDKResultMessage | undefined;
  let error: string | undefined;
  const q = (deps.query ?? query)({ prompt: promptFor(req), options });
  const streamer = req.stream === undefined ? undefined : outputStreamer(`mcp__${MCP_SERVER}__${toolName}`, req.stream);
  try {
    for await (const m of q) {
      facts = noteMessage(facts, m);
      check = noteCheck(check, m);
      if (m.type === "stream_event" && m.parent_tool_use_id === null) streamer?.(m.event);
      if (m.type === "rate_limit_event") deps.usage?.noteEvent(m.rate_limit_info);
      if (m.type === "assistant" && m.parent_tool_use_id === null) {
        for (const block of m.message.content) {
          if (block.type === "text") texts.push(block.text);
          else if (block.type === "tool_use") toolUses[block.name] = (toolUses[block.name] ?? 0) + 1;
        }
      } else if (m.type === "result") {
        result = m;
      }
    }
    if (result === undefined) {
      facts = { ...facts, processEnded: true };
      error = "the model process ended without a result";
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    if (!timedOut) facts = { ...facts, processEnded: true };
  } finally {
    clearTimeout(timer);
    q.close();
    try {
      rmSync(cwd, { recursive: true, force: true });
    } catch {
      // A process may still hold the folder for a moment; it is under the system temp folder.
    }
  }
  if (result !== undefined) {
    if (result.subtype !== "success") error = `${result.subtype}: ${result.errors.join("; ")}`;
    else if (result.is_error) error = result.result;
  }

  // What the call came to, in order of what settles it.
  let outcome: CallOutcome;
  let reason = "";
  let outage: Outage | undefined;
  let declined: Declined | undefined;
  if (state.accepted !== undefined) {
    outcome = "ok";
  } else if (state.declined !== undefined) {
    outcome = "declined";
    declined = { by: "model", why: state.declined, category: null };
    reason = `the model declined: ${state.declined}`;
  } else if (state.refused) {
    outcome = "refused_shape";
    reason = `the output was refused twice: ${state.problems.join("; ")}`;
  } else if ((declined = declinedOf(check, error)) !== undefined) {
    outcome = "declined";
    reason = `Claude's safety check stopped the answer${declined.category === null ? "" : ` (category ${declined.category})`}${error === undefined ? "" : `: ${error}`}`;
  } else if (timedOut) {
    outcome = "timeout";
    reason = `the call took longer than ${timeoutMs} ms and was stopped`;
  } else if ((outage = outageOf(facts, error)) !== undefined) {
    outcome = outage.why;
    reason = outage.detail;
  } else if (error !== undefined) {
    outcome = "error";
    reason = error;
  } else {
    outcome = "refused_shape";
    const wrote = texts.join(" ").trim();
    reason =
      state.tries > 0
        ? `the rewrite never came: ${state.problems.join("; ")}`
        : `${NO_ANSWER}: it did not give its answer through the ${toolName} tool${wrote === "" ? "" : `, and wrote instead: "${wrote}"`}`;
  }

  const { usage, models } = result === undefined ? { usage: ZERO_USAGE, models: [] } : usageOf(result.modelUsage);
  return {
    system,
    tries: state.tries,
    answers: state.answers,
    ...(state.accepted === undefined ? {} : { accepted: state.accepted }),
    ...(state.lastInput === undefined ? {} : { lastInput: state.lastInput }),
    ...(state.accepted !== undefined || state.lastParsed === undefined ? {} : { refused: { value: state.lastParsed, problems: state.problems } }),
    texts,
    toolUses,
    usage,
    models,
    outcome,
    reason,
    ...(outage === undefined ? {} : { outage }),
    ...(declined === undefined ? {} : { declined }),
    ...(outcome === "ok" && check.fallback !== undefined ? { fallback: check.fallback } : {}),
  };
}
