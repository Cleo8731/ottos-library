// The app's own tools for a Codex call: a small local MCP server (Model Context Protocol,
// the standard way to hand tools to a model that runs outside the app) that lives for one
// call. Codex's command-line tool connects to it by address and lists the tools the same
// way Claude does through the Agent SDK's in-process server (call.ts).
//
// The server listens only on this computer's loopback address, under a random secret path,
// so nothing else on the computer can use the app's tools.
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { AppTool } from "./app-tools.ts";

export interface ToolServer {
  /** The address Codex connects to. */
  url: string;
  /** Stops the server; the call is over. */
  close(): Promise<void>;
}

/** The reply the model reads for one tool call; a failure inside a tool is told to the model, which can go on without it. */
async function runTool(tool: AppTool, input: Record<string, unknown>): Promise<CallToolResult> {
  try {
    const reply = await tool.run(input);
    return { content: [{ type: "text", text: reply.text }], ...(reply.isError === true ? { isError: true } : {}) };
  } catch (e) {
    return { content: [{ type: "text", text: `The ${tool.name} tool failed: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
  }
}

/** A tool server for these tools; with no tools there is nothing to serve and the caller starts none. */
export async function startToolServer(tools: readonly AppTool[], serverName: string): Promise<ToolServer> {
  const path = `/${randomBytes(18).toString("hex")}/mcp`;
  // Each request gets its own MCP server and transport (stateless mode): the tools keep their state in the app.
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.url !== path) {
      res.writeHead(404).end();
      return;
    }
    const mcp = new McpServer({ name: serverName, version: "0.1.0" });
    for (const t of tools) {
      mcp.registerTool(t.name, { description: t.description, inputSchema: t.fields }, (input: Record<string, unknown>) => runTool(t, input));
    }
    // Stateless mode is spelled by leaving the session id generator undefined, which the option's type does not allow.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true } as unknown as ConstructorParameters<typeof StreamableHTTPServerTransport>[0]);
    res.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
  };
  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}${path}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
