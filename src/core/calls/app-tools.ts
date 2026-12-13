// Extra tools a call may give the model besides its output tool: the app's own lookup
// and saving tools, served on the same in-process tool server as the output tool. A
// tool's handler runs here in the main process; the model only sees its name, its
// description and its reply: text, and pictures when the tool gives any.
import type * as z from "zod/v4";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ImageFile } from "./call-types.ts";

export interface AppToolReply {
  /** What the model reads. */
  text: string;
  /** Pictures the model sees with the text, in this order: a source's own figures, for example (sources/tools.ts). */
  images?: readonly ImageFile[];
  /** True when the tool refused or failed; the model can read the reason and try something else. */
  isError?: boolean;
}

export interface AppTool {
  /** Letters, digits and underscores; the model sees `mcp__ottos__<name>`. */
  name: string;
  description: string;
  /** The input fields, as a Zod object's fields. */
  fields: z.ZodRawShape;
  /** True for a tool whose reply may hold pictures. A provider whose tool hands the model no picture from a reply is given them as files (codex-tools.ts). */
  givesPictures?: boolean;
  run(input: Record<string, unknown>): Promise<AppToolReply>;
}

/**
 * A reply as a tool server sends it (the Model Context Protocol's parts): the text first, then each picture. Claude's server
 * (claude-call.ts) and the one a Codex or Gemini call connects to (codex-tools.ts) send the same parts.
 */
export function replyContent(reply: AppToolReply): CallToolResult["content"] {
  return [
    { type: "text", text: reply.text },
    ...(reply.images ?? []).map((image) => ({ type: "image" as const, data: Buffer.from(image.data).toString("base64"), mimeType: image.mediaType })),
  ];
}

/** Builds a tool whose handler gets its input typed from its fields. */
export function defineAppTool<F extends z.ZodRawShape>(def: {
  name: string;
  description: string;
  fields: F;
  givesPictures?: boolean;
  run: (input: z.infer<z.ZodObject<F>>) => Promise<AppToolReply>;
}): AppTool {
  // The tool server has already checked the input against `fields` when this runs.
  return { name: def.name, description: def.description, fields: def.fields, ...(def.givesPictures === true ? { givesPictures: true } : {}), run: (input) => def.run(input as z.infer<z.ZodObject<F>>) };
}
