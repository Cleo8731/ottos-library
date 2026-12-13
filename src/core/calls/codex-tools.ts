// The app's own tools for a Codex or Gemini call: a small local MCP server (Model Context
// Protocol, the standard way to hand tools to a model that runs outside the app) that lives
// for one call. The provider's command-line tool connects to it by address and lists the
// tools the same way Claude does through the Agent SDK's in-process server (call.ts).
//
// The server listens only on this computer's loopback address, under a random secret path,
// so nothing else on the computer can use the app's tools.
//
// A reply's pictures go as picture parts of the reply. Gemini's tool does not show the model
// several or large pictures that come this way (real calls, 2026-12-13: it saved seven as
// files of its own and gave the model their paths), so for it each picture is written into
// the call's own folder and the reply's text names the files, the way the pictures a request
// starts with reach it (gemini-call.ts).
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { replyContent, type AppTool, type AppToolReply } from "./app-tools.ts";

export interface ToolServer {
  /** The address Codex connects to. */
  url: string;
  /** Stops the server; the call is over. */
  close(): Promise<void>;
}

const EXTENSION = { "image/png": "png", "image/jpeg": "jpg" } as const;

/** Where a call's tool pictures are written as files, and how many it has written so far (each file's name carries its number). */
export interface PictureFolder {
  folder: string;
  written: number;
}

/**
 * A reply whose pictures are files in the call's folder: each is written there under a name of its own, and the text names
 * them in the reply's order for the model to open.
 */
export function replyWithPictureFiles(reply: AppToolReply, to: PictureFolder): AppToolReply {
  const images = reply.images ?? [];
  if (images.length === 0) return reply;
  const names = images.map((image) => {
    const name = `tool-picture-${++to.written}.${EXTENSION[image.mediaType]}`;
    writeFileSync(join(to.folder, name), image.data);
    return name;
  });
  const said = names.length === 1 ? `The picture of this reply is the file ${names[0]} in your working folder (${to.folder}). Open it` : `The pictures of this reply are files in your working folder (${to.folder}), in this order: ${names.join(", ")}. Open each one`;
  return { text: `${reply.text}\n\n[${said} with your file reader and look at it before you go on.]`, ...(reply.isError === true ? { isError: true } : {}) };
}

/** The reply the model reads for one tool call; a failure inside a tool is told to the model, which can go on without it. */
async function runTool(tool: AppTool, input: Record<string, unknown>, pictureFiles: PictureFolder | undefined): Promise<CallToolResult> {
  try {
    const given = await tool.run(input);
    const reply = pictureFiles === undefined ? given : replyWithPictureFiles(given, pictureFiles);
    return { content: replyContent(reply), ...(reply.isError === true ? { isError: true } : {}) };
  } catch (e) {
    return { content: [{ type: "text", text: `The ${tool.name} tool failed: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
  }
}

/**
 * A tool server for these tools; with no tools there is nothing to serve and the caller starts none. `pictureFolder`: the
 * call's own folder, for a provider that is given a reply's pictures as files.
 */
export async function startToolServer(tools: readonly AppTool[], serverName: string, pictureFolder?: string): Promise<ToolServer> {
  const path = `/${randomBytes(18).toString("hex")}/mcp`;
  const pictureFiles: PictureFolder | undefined = pictureFolder === undefined ? undefined : { folder: pictureFolder, written: 0 };
  // Each request gets its own MCP server and transport (stateless mode): the tools keep their state in the app.
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.url !== path) {
      res.writeHead(404).end();
      return;
    }
    const mcp = new McpServer({ name: serverName, version: "0.1.0" });
    for (const t of tools) {
      mcp.registerTool(t.name, { description: t.description, inputSchema: t.fields }, (input: Record<string, unknown>) => runTool(t, input, pictureFiles));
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
