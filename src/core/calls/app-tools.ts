// Extra tools a call may give the model besides its output tool: the app's own lookup
// and saving tools, served on the same in-process tool server as the output tool. A
// tool's handler runs here in the main process; the model only sees its name, its
// description and its text reply.
import type * as z from "zod/v4";

export interface AppToolReply {
  /** What the model reads. */
  text: string;
  /** True when the tool refused or failed; the model can read the reason and try something else. */
  isError?: boolean;
}

export interface AppTool {
  /** Letters, digits and underscores; the model sees `mcp__ottos__<name>`. */
  name: string;
  description: string;
  /** The input fields, as a Zod object's fields. */
  fields: z.ZodRawShape;
  run(input: Record<string, unknown>): Promise<AppToolReply>;
}

/** Builds a tool whose handler gets its input typed from its fields. */
export function defineAppTool<F extends z.ZodRawShape>(def: {
  name: string;
  description: string;
  fields: F;
  run: (input: z.infer<z.ZodObject<F>>) => Promise<AppToolReply>;
}): AppTool {
  // The tool server has already checked the input against `fields` when this runs.
  return { name: def.name, description: def.description, fields: def.fields, run: (input) => def.run(input as z.infer<z.ZodObject<F>>) };
}
