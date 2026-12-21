// An output shape (R23): every model output is one tool call with a fixed shape, and code
// checks it before anything uses it. The shape is a Zod object; `extraChecks` adds
// rules a schema can't say (for example "no two options that look the same").
import * as z from "zod/v4";
import { cleanText } from "../../shared/locate-quote.ts";

/** Model-written prose, cleaned before validation and storage. Keep ids, URLs, executable
 * files and source transcriptions on their own string schemas. */
export const prose = z.string().overwrite((s) => cleanText(s).replaceAll("\f", "\n"));

export interface OutputShape<S extends z.ZodObject = z.ZodObject> {
  /** The tool's name, which the model calls to give its answer (letters, digits, underscores). */
  name: string;
  /** What the tool is for, as the model reads it. */
  description: string;
  schema: S;
  /** Rules beyond the schema; returns one plain sentence per problem, none when the output passes. */
  extraChecks?: (value: z.infer<S>) => string[];
  /** Rules that take time to check (a figure is compiled); they run once the schema and `extraChecks` have passed. */
  laterChecks?: (value: z.infer<S>) => Promise<string[]>;
  /** Told the problems each time an answer is refused, by the schema or by `extraChecks`, so a caller can keep them for its log. */
  onRefused?: (problems: string[]) => void;
}

export function defineShape<S extends z.ZodObject>(shape: OutputShape<S>): OutputShape<S> {
  return shape;
}

/**
 * What a check found. A refused answer carries `parsed` when it has the schema's shape and only an
 * extra check refused it, so a caller that can repair such an answer (the course planner) has it.
 */
export type ShapeCheck<S extends z.ZodObject> = { ok: true; value: z.infer<S> } | { ok: false; problems: string[]; parsed?: z.infer<S> };

/** Checks one tool input against the shape; every problem is listed so a rewrite can fix them all. */
export function checkOutput<S extends z.ZodObject>(shape: OutputShape<S>, input: unknown): ShapeCheck<S> {
  const parsed = shape.schema.safeParse(input);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => (i.path.length === 0 ? i.message : `${i.path.join(".")}: ${i.message}`));
    shape.onRefused?.(problems);
    return { ok: false, problems };
  }
  const problems = shape.extraChecks?.(parsed.data) ?? [];
  if (problems.length > 0) shape.onRefused?.(problems);
  return problems.length === 0 ? { ok: true, value: parsed.data } : { ok: false, problems, parsed: parsed.data };
}

/** The whole check of an answer inside a call: the schema and `extraChecks`, then the shape's `laterChecks`. */
export async function checkAnswer<S extends z.ZodObject>(shape: OutputShape<S>, input: unknown): Promise<ShapeCheck<S>> {
  const checked = checkOutput(shape, input);
  if (!checked.ok || shape.laterChecks === undefined) return checked;
  const problems = await shape.laterChecks(checked.value);
  if (problems.length === 0) return checked;
  shape.onRefused?.(problems);
  return { ok: false, problems, parsed: checked.value };
}

/**
 * The fields the model sees. Each carries the real field's JSON description (type,
 * limits, text) but accepts any value: the tool server would otherwise turn away an
 * input that breaks the schema before our code sees it, and that call would go uncounted
 * and unlogged. Our own check (checkOutput) must be the only gate. Each field is optional
 * to the tool server, so a field the schema requires says "Required." in its description.
 */
export function modelFacingFields(schema: z.ZodObject): z.ZodRawShape {
  const fields = Object.entries(schema.shape).map(([name, field]) => {
    const { $schema: _ignored, ...json } = z.toJSONSchema(field as z.ZodType, { unrepresentable: "any" });
    // Every field is optional here, so a required one says so in its text.
    const needed = (field as z.ZodType).isOptional() ? "" : " Required.";
    const description = `${json.description ?? ""}${needed}`.trim();
    return [name, z.unknown().optional().meta(description === "" ? json : { ...json, description })] as const;
  });
  return Object.fromEntries(fields);
}
