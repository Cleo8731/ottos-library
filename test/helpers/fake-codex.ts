// A stand-in for the Codex command-line tool, for tests. The model is a script: it sees
// the invocation (model, effort, prompt, schema, pictures, tool server address), may call
// the app's tools through a real connection to the call's local tool server, and returns the
// events Codex would have printed. No test starts Codex or touches the ChatGPT sign-in.
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CodexBackend, CodexEvent, CodexInvocation, CodexStatus } from "../../src/core/calls/codex-backend.ts";
import { CODEX_MODELS_KNOWN, type ModelChoice } from "../../src/core/calls/models.ts";

export interface ToolReply {
  text: string;
  isError: boolean;
}

export interface CodexContext {
  inv: CodexInvocation;
  /** Which turn of the call this is: 1, then 2 after a refused answer. */
  turn: number;
  /** The pictures the call handed over, as the bytes of each file. */
  images: Buffer[];
  /** Calls one of the app's own tools through the call's tool server. */
  callTool(name: string, input: Record<string, unknown>): Promise<ToolReply>;
}

/** What a scripted Codex does in one turn: use tools as it likes, then return the events of the turn. */
export type CodexScript = (ctx: CodexContext) => Promise<CodexEvent[]>;

export interface FakeCodex extends CodexBackend {
  /** Every invocation, in order. */
  seen: CodexInvocation[];
  /** How many times the sign-in was checked. */
  statusChecks: number;
  /** Changes what the sign-in check says. */
  setStatus(status: CodexStatus): void;
}

export const say = (text: string): CodexEvent => ({ type: "item.completed", item: { id: "item_9", type: "agent_message", text } });
export const completed = (usage: Record<string, number> = { input_tokens: 1000, cached_input_tokens: 400, cache_write_input_tokens: 0, output_tokens: 50, reasoning_output_tokens: 0 }): CodexEvent => ({ type: "turn.completed", usage });
export const failedTurn = (message: string): CodexEvent => ({ type: "turn.failed", error: { message } });
/** The turn of a model that answers with this JSON. */
export const answers = (answer: unknown, usage?: Record<string, number>): CodexEvent[] => [say(JSON.stringify(answer)), completed(usage)];

export function fakeCodex(script: CodexScript, status: CodexStatus = { ok: true }, models: ModelChoice[] = [...CODEX_MODELS_KNOWN]): FakeCodex {
  let turns = 0;
  let current = status;
  const fake: FakeCodex = {
    seen: [],
    statusChecks: 0,
    setStatus: (s) => void (current = s),
    status: async () => {
      fake.statusChecks += 1;
      return current;
    },
    models: async () => models,
    run(inv) {
      async function* events(): AsyncGenerator<CodexEvent> {
        fake.seen.push(inv);
        const turn = (turns += 1);
        let client: Client | undefined;
        const callTool = async (name: string, input: Record<string, unknown>): Promise<ToolReply> => {
          if (inv.mcpUrl === undefined) throw new Error("the call gave Codex no tool server");
          if (client === undefined) {
            client = new Client({ name: "fake-codex", version: "0" });
            await client.connect(new StreamableHTTPClientTransport(new URL(inv.mcpUrl)));
          }
          const r = (await client.callTool({ name, arguments: input })) as { content: { type: string; text?: string }[]; isError?: boolean };
          return { text: r.content.map((c) => c.text ?? "").join(""), isError: r.isError === true };
        };
        try {
          yield* await script({ inv, turn, images: inv.images.map((f) => readFileSync(f)), callTool });
        } finally {
          await client?.close();
        }
      }
      return events();
    },
  };
  return fake;
}
