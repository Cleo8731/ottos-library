// A stand-in for the Agent SDK's `query`, for tests. The model is a script: it calls the
// output tool the way the model would, through a real in-memory connection to the call
// layer's tool server, and returns the SDK messages the call would have seen.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Options, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { MCP_SERVER, type QueryFn } from "../../src/core/calls/call.ts";

export interface ToolReply {
  text: string;
  isError: boolean;
}

/** A file the call handed to the model with its request. */
export interface SeenAttachment {
  mediaType: string;
  bytes: Buffer;
}

export interface ScriptContext {
  prompt: string;
  /** The files that came with the request (the pages of a PDF). */
  attachments: SeenAttachment[];
  options: Options;
  /** Calls the output tool with this input and returns what the tool answered. */
  callTool(input: Record<string, unknown>): Promise<ToolReply>;
  /** Calls one of the app's own tools (by its plain name) and returns what it answered. */
  callAppTool(name: string, input: Record<string, unknown>): Promise<ToolReply>;
}

/** What a scripted model does: call the tool as it likes, then return the SDK messages the call sees. */
export type Script = (ctx: ScriptContext) => Promise<SDKMessage[]>;

export type FakeQuery = QueryFn & { seen: { prompt: string; options: Options; attachments: SeenAttachment[]; names: string[] }[]; closed: number };

/** The text and the attached files of a request, which is a string or a single user message. */
/** The name the app puts before a PDF or a set of pictures (attachment-names.ts): kept apart from the request's own text. */
const ATTACHMENT_NAME = /^\[(?:Picture \d+|Pictures \d+ to \d+|A PDF): [^\n]*\]$/;

async function readPrompt(prompt: string | AsyncIterable<SDKUserMessage>): Promise<{ text: string; attachments: SeenAttachment[]; names: string[] }> {
  if (typeof prompt === "string") return { text: prompt, attachments: [], names: [] };
  let text = "";
  const attachments: SeenAttachment[] = [];
  const names: string[] = [];
  for await (const m of prompt) {
    const content = m.message.content;
    if (typeof content === "string") text += content;
    else
      for (const block of content) {
        if (block.type === "text" && ATTACHMENT_NAME.test(block.text)) names.push(block.text.slice(1, -1));
        else if (block.type === "text") text += block.text;
        else if ((block.type === "document" || block.type === "image") && block.source.type === "base64") attachments.push({ mediaType: block.source.media_type, bytes: Buffer.from(block.source.data, "base64") });
      }
  }
  return { text, attachments, names };
}

/** The jobs whose answer names the course's other ideas it needs (core/teach/course-ideas.ts). */
const NAMES_IDEAS = new Set(["write_lesson", "write_review_question", "probe_turn", "write_reteach"]);

/** A scripted answer of such a job needs no other idea of the course, unless the script says which (or gives the field as undefined, to leave it out). */
const withIdeas = (tool: string, input: Record<string, unknown>): Record<string, unknown> => (NAMES_IDEAS.has(tool) && !("alsoUses" in input) ? { ...input, alsoUses: [] } : input);

export function fakeQuery(script: Script): FakeQuery {
  const fake: FakeQuery = Object.assign(
    ({ prompt: request, options }: { prompt: string | AsyncIterable<SDKUserMessage>; options: Options }) => {
      async function* messages(): AsyncGenerator<SDKMessage> {
        const { text: prompt, attachments, names } = await readPrompt(request);
        fake.seen.push({ prompt, options, attachments, names });
        const config = options.mcpServers?.[MCP_SERVER] as { instance: McpServer } | undefined;
        const toolName = options.allowedTools?.[0]?.replace(`mcp__${MCP_SERVER}__`, "");
        if (config === undefined || toolName === undefined) throw new Error("the call did not set up its tool server");
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        await config.instance.connect(serverSide);
        const client = new Client({ name: "fake-model", version: "0" });
        await client.connect(clientSide);
        const call = async (name: string, input: Record<string, unknown>): Promise<ToolReply> => {
          const r = (await client.callTool({ name, arguments: input })) as { content: { type: string; text?: string }[]; isError?: boolean };
          return { text: r.content.map((c) => c.text ?? "").join(""), isError: r.isError === true };
        };
        try {
          const out = await script({
            prompt,
            attachments,
            options,
            callTool: (input) => call(toolName, withIdeas(toolName, input)),
            callAppTool: (name, input) => call(name, input),
          });
          yield* out;
        } finally {
          await client.close();
        }
      }
      return Object.assign(messages(), {
        close() {
          fake.closed += 1;
        },
      });
    },
    { seen: [] as { prompt: string; options: Options; attachments: SeenAttachment[]; names: string[] }[], closed: 0 },
  );
  return fake;
}

// The SDK messages a call reads. Only the fields the call layer uses are filled in.
const asMessage = (m: unknown): SDKMessage => m as SDKMessage;

/** The model's text, optionally carrying the SDK's error kind (for example "authentication_failed"). */
export function assistantText(text: string, error?: string): SDKMessage {
  return asMessage({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text }] }, ...(error === undefined ? {} : { error }) });
}

export function apiRetry(): SDKMessage {
  return asMessage({ type: "system", subtype: "api_retry", attempt: 1, max_retries: 2, retry_delay_ms: 100, error_status: 529, error: "overloaded" });
}

export function rateLimitRejected(resetsAtEpochSeconds?: number): SDKMessage {
  return asMessage({ type: "rate_limit_event", rate_limit_info: { status: "rejected", ...(resetsAtEpochSeconds === undefined ? {} : { resetsAt: resetsAtEpochSeconds }) } });
}

const USAGE = { inputTokens: 120, outputTokens: 30, cacheReadInputTokens: 400, cacheCreationInputTokens: 50 };

export function resultOk(modelUsage: Record<string, typeof USAGE> = { "claude-haiku-5-5": USAGE }): SDKMessage {
  return asMessage({ type: "result", subtype: "success", is_error: false, result: "", num_turns: 2, modelUsage });
}

/** A call that ended on an error; `text` is the SDK's result text. */
export function resultError(text: string): SDKMessage {
  return asMessage({ type: "result", subtype: "success", is_error: true, result: text, num_turns: 1, modelUsage: {} });
}

/**
 * The SDK's stream events for one tool call whose JSON input arrives in these pieces (the model writing its answer): the start
 * of the call's block, then one delta for each piece. A call asks for them with `includePartialMessages`.
 */
export function toolInputStream(toolName: string, pieces: readonly string[], index = 0): SDKMessage[] {
  const event = (e: unknown): SDKMessage => asMessage({ type: "stream_event", parent_tool_use_id: null, event: e });
  return [
    event({ type: "content_block_start", index, content_block: { type: "tool_use", id: `toolu_${index}`, name: toolName, input: {} } }),
    ...pieces.map((partial_json) => event({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json } })),
  ];
}
