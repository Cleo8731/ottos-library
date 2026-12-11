// The answer's shape, as Codex takes it. Codex's `--output-schema` wants OpenAI's strict
// form of JSON Schema: every object lists all of its fields as required and allows no
// others, a field the shape leaves out is spelled "may be null", a choice between shapes
// is `anyOf`, and limits such as a longest text are not understood. This turns the output
// shape's Zod schema into that form, and turns the answer back: a null for a field the
// shape leaves out is dropped, so code checks the answer against the real schema (R23) and
// sees what Claude's tool call would have given.
import * as z from "zod/v4";

type Json = Record<string, unknown>;

const isJson = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** The limits a model cannot be told through the schema; they go into the field's description instead, and code still checks them. */
const LIMIT_WORDS: Record<string, (v: number) => string> = {
  minLength: (v) => `at least ${v} characters`,
  maxLength: (v) => `at most ${v} characters`,
  minItems: (v) => `at least ${v} items`,
  maxItems: (v) => `at most ${v} items`,
  minimum: (v) => `at least ${v}`,
  maximum: (v) => `at most ${v}`,
};

/** Keywords strict mode does not accept; they are dropped. */
const DROPPED = ["minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "pattern", "format", "uniqueItems", "default", "examples", "title", "$schema", "propertyNames", "minProperties", "maxProperties"];

function strictify(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictify);
  if (!isJson(node)) return node;
  const out: Json = {};
  const hints: string[] = [];
  for (const [key, value] of Object.entries(node)) {
    const hint = LIMIT_WORDS[key];
    if (hint !== undefined && typeof value === "number") hints.push(hint(value));
    if (DROPPED.includes(key)) continue;
    if (key === "oneOf") out["anyOf"] = strictify(value);
    else if (key === "const") out["enum"] = [value];
    else if (key === "properties" && isJson(value)) out[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, strictify(child)]));
    else if (key === "$defs" && isJson(value)) out[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, strictify(child)]));
    else out[key] = strictify(value);
  }
  if (hints.length > 0) {
    const text = typeof out["description"] === "string" ? `${out["description"]} ` : "";
    out["description"] = `${text}(${hints.join(", ")}.)`;
  }
  if (isJson(out["properties"])) {
    const properties = out["properties"];
    const required = new Set(Array.isArray(out["required"]) ? (out["required"] as string[]) : []);
    for (const name of Object.keys(properties)) {
      if (!required.has(name)) properties[name] = { anyOf: [properties[name], { type: "null" }] };
    }
    out["required"] = Object.keys(properties);
    out["additionalProperties"] = false;
  }
  return out;
}

/** Whether a (non-strict) schema node lets the value be null. */
function allowsNull(node: unknown): boolean {
  if (!isJson(node)) return false;
  if (node["type"] === "null") return true;
  if (Array.isArray(node["type"]) && node["type"].includes("null")) return true;
  const choices = node["anyOf"] ?? node["oneOf"];
  return Array.isArray(choices) && choices.some(allowsNull);
}

/** Follows a local reference ("#/$defs/name") in the root schema. */
function deref(node: Json, root: Json): Json {
  const ref = node["$ref"];
  if (typeof ref !== "string" || !ref.startsWith("#/")) return node;
  let at: unknown = root;
  for (const part of ref.slice(2).split("/")) at = isJson(at) ? at[part] : undefined;
  return isJson(at) ? at : node;
}

/** Whether an object value is of the shape a branch of a choice describes (its fixed fields match and its required fields are there). */
function branchFits(branch: Json, value: Json): boolean {
  const properties = isJson(branch["properties"]) ? branch["properties"] : {};
  const required = Array.isArray(branch["required"]) ? (branch["required"] as string[]) : [];
  if (!required.every((name) => name in value)) return false;
  return Object.entries(properties).every(([name, child]) => !(isJson(child) && "const" in child) || value[name] === child["const"]);
}

/** Drops the nulls that stand for fields the shape leaves out, wherever the shape allows a field to be left out. */
function restore(schema: unknown, value: unknown, root: Json): unknown {
  if (!isJson(schema)) return value;
  const node = deref(schema, root);
  const choices = node["anyOf"] ?? node["oneOf"];
  if (Array.isArray(choices)) {
    // Pick the branch the value is of; a value that fits none is left as it is, and the shape check says what is wrong.
    const branches = choices.filter(isJson).map((c) => deref(c, root));
    const fitting = isJson(value) ? branches.find((b) => b["type"] === "object" && branchFits(b, value)) : Array.isArray(value) ? branches.find((b) => b["type"] === "array") : undefined;
    return fitting === undefined ? value : restore(fitting, value, root);
  }
  if (Array.isArray(value) && isJson(node["items"])) return value.map((item) => restore(node["items"], item, root));
  if (isJson(value) && isJson(node["properties"])) {
    const required = new Set(Array.isArray(node["required"]) ? (node["required"] as string[]) : []);
    const out: Json = {};
    for (const [name, child] of Object.entries(value)) {
      const spec = node["properties"][name];
      if (child === null && !required.has(name) && !allowsNull(spec)) continue;
      out[name] = restore(spec, child, root);
    }
    return out;
  }
  return value;
}

export interface CodexSchema {
  /** The schema for `--output-schema`. */
  json: object;
  /** Turns the model's parsed answer into the form the shape's own schema checks. */
  restore(answer: unknown): unknown;
}

export function codexSchema(schema: z.ZodObject): CodexSchema {
  const raw = z.toJSONSchema(schema, { unrepresentable: "any" }) as Json;
  delete raw["$schema"];
  return { json: strictify(raw) as object, restore: (answer) => restore(raw, answer, raw) };
}
