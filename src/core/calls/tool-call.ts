// One call to a provider that is reached through a command-line tool: Codex (codex-call.ts) or Gemini (gemini-call.ts). The two
// tools differ in how a turn is started and how its events read; everything else is the same and is here. It keeps the call
// layer's behaviour the same as Claude's (claude-call.ts):
//
// - The app's own tools (save_page, search_sources, read_source and the rest) are served to the tool as a local MCP server
//   that lives for the call (codex-tools.ts).
// - The answer is the model's final message: one JSON object that matches the output shape's schema (codex-schema.ts). Code
//   checks it before anything uses it (R23). A bad answer goes back once: a second turn gets the request, the refused answer
//   and the problems, and gives the answer again. A second bad answer is a refusal.
// - A usage limit, a sign-in problem or a lost connection is read from the tool's error text and reported as the same
//   outages Claude's are (outage.ts), naming the provider.
// - The tool is not installed or not signed in: the call ends at once with one plain sentence.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as z from "zod/v4";
import { renderPages } from "../sources/render-pages.ts";
import { codexSchema } from "./codex-schema.ts";
import { startToolServer, type ToolServer } from "./codex-tools.ts";
import { systemClock } from "../clock.ts";
import { DEFAULT_TIMEOUT_MS, MAX_TRIES, MCP_SERVER, type AnswerTry, type CallDeps, type CallOutcome, type CallRequest, type Ran, type ToolUses } from "./call-types.ts";
import { checkAnswer } from "./output-shape.ts";
import type { Outage } from "./outage.ts";
import type { ResolvedSetting } from "./settings.ts";
import type { ToolStatus } from "./tool-process.ts";
import { ZERO_USAGE, type Usage } from "./usage.ts";
import { pictureIndex, type Attached } from "./attachment-names.ts";

/** What one turn of a tool gave. */
export interface ToolTurn {
  /** The text of the model's last message, which is the answer. */
  answer?: string;
  /** Plain text the model wrote along the way, for the log. */
  texts: string[];
  usage: Usage;
  /** Why the turn failed, in the tool's words; none when it completed. */
  error?: string;
  /** The tool's program is not on this computer. */
  missing?: boolean;
}

/** What a turn is started with. */
export interface ToolTurnInput {
  model: string;
  effort: string;
  /** The whole request: instructions, then the turn. */
  prompt: string;
  /** The JSON Schema the final answer must match (OpenAI's strict form, which is plain JSON Schema). */
  schema: object;
  /** Files of pictures for the model to read with the request, in the call's working folder. */
  images: readonly string[];
  /** True when the app's tools write their replies' pictures into the call's working folder, for the model to open (`ToolDriver.toolPictures`). */
  toolPictureFiles: boolean;
  /** Where the app's own tools are served (a local MCP server), when the request has any. */
  mcpUrl?: string;
  /** Lets the model search the web. */
  webSearch: boolean;
  /** The call's own working folder. */
  cwd: string;
  /** Stops the turn. */
  signal: AbortSignal;
}

/** One provider's tool, as the shared call needs it. */
export interface ToolDriver {
  provider: "codex" | "gemini";
  /** How a sentence names the tool's model: "Codex", "Gemini". */
  name: string;
  /** Whether the tool is installed and signed in. */
  status(): Promise<ToolStatus>;
  /** One sentence added to the standing instructions on what this tool may use, after "Use only the tools you were given". */
  rules(req: CallRequest<z.ZodObject>): string;
  /** How a picture in a reply of one of the app's tools reaches the model: as a part of the reply, or as a file in the call's folder that the reply names. */
  toolPictures: "parts" | "files";
  /** Runs one turn to its end, counting the tools the model used into `toolUses`. Never rejects: a failure is the turn's `error`. */
  turn(input: ToolTurnInput, toolUses: ToolUses): Promise<ToolTurn>;
}

const addUsage = (a: Usage, b: Usage): Usage => ({ input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite });

/** The outage a failed turn shows, from the tool's own error text; undefined for any other failure. */
export function outageFromText(provider: "codex" | "gemini", error: string, missing = false): Outage | undefined {
  const base = { detail: error, provider } as const;
  if (missing) return { why: "signed_out", notInstalled: true, ...base };
  if (/\b401\b|unauthorized|authentication required|not logged in|log ?in again|sign(ed)? in|token (is )?(expired|invalid|revoked)|refresh token/i.test(error)) return { why: "signed_out", ...base };
  if (/usage limit|rate limit|quota|too many requests|\b429\b|hit your .{0,40}limit|resource.?exhausted/i.test(error)) {
    const at = /try again (?:at|after|on) ([^.]+?)\.?$/im.exec(error)?.[1];
    const when = at === undefined ? NaN : Date.parse(at.replace(/(\d)(st|nd|rd|th)\b/g, "$1"));
    return { why: "usage_limit", ...(Number.isNaN(when) || when < Date.now() ? {} : { resetsAt: new Date(when).toISOString() }), ...base };
  }
  if (/account.{0,30}(suspend|hold|disabled|deactivated)|billing|verification required/i.test(error)) return { why: "account_problem", ...base };
  if (/could not connect|connection (refused|reset|closed|error)|network|dns|timed? ?out|econn|enotfound|\b50[234]\b|service unavailable|stream disconnected|unexpected eof/i.test(error)) return { why: "unreachable", ...base };
  return undefined;
}

/** The standing instructions as a tool's model gets them: the job's own, then how this app's call works for it. */
function systemFor(req: CallRequest<z.ZodObject>, driver: ToolDriver): string {
  const search = req.webSearch === true ? " Search the web with your own web search where the instructions say to search." : "";
  return `${req.system}

How this call works (the instructions above were written for several models, so read them with this in mind): you are called by an app, and nobody can answer a question you ask. Wherever the instructions say to give your answer by calling a tool (the output tool, or a tool named ${req.shape.name}), give it instead as your final message: one JSON object that matches the required output schema, and nothing else. Use only the tools you were given${req.webSearch === true ? " and your web search" : ""}; ${driver.rules(req)}${search}
The answer's purpose: ${req.shape.description}`;
}

/** The request for the first turn, and for the rewrite after a refused answer. */
function turnPrompt(system: string, prompt: string, refused?: { answer: string; problems: string[] }): string {
  const base = `${system}\n\n---\n\n${prompt}`;
  if (refused === undefined) return base;
  const list = refused.problems.map((p) => `- ${p}`).join("\n");
  return `${base}\n\n---\n\nYou already answered this request once, and the app refused the answer.\nThe problems:\n${list}\n\nYour refused answer:\n${refused.answer}\n\nGive the whole answer again as one JSON object that fixes every problem. Do not repeat the problems in the answer.`;
}

/** The JSON of an answer, which may come inside a code fence; undefined when it is not JSON. */
function parseAnswer(text: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  try {
    return { ok: true, value: JSON.parse(fenced?.[1] ?? trimmed) };
  } catch {
    return { ok: false };
  }
}

const EXT = { "image/png": "png", "image/jpeg": "jpg" } as const;

export async function runToolCall<S extends z.ZodObject>(deps: CallDeps, req: CallRequest<S>, setting: ResolvedSetting, driver: ToolDriver): Promise<Ran<z.infer<S>>> {
  type T = z.infer<S>;
  const system = systemFor(req, driver);
  const clock = deps.clock ?? systemClock;
  const toolUses: ToolUses = {};
  const texts: string[] = [];
  const failed = (outcome: Exclude<CallOutcome, "ok">, reason: string, outage?: Outage, extra: Partial<Ran<T>> = {}): Ran<T> => ({
    system,
    tries: 0,
    answers: [],
    texts,
    toolUses,
    usage: ZERO_USAGE,
    models: [],
    outcome,
    reason,
    ...(outage === undefined ? {} : { outage }),
    ...extra,
  });

  // A tool that is missing or signed out is reported at once, not after its own retries.
  const status = await driver.status();
  if (!status.ok) {
    const outage: Outage = { why: "signed_out", detail: status.detail, provider: driver.provider, ...(status.notInstalled ? { notInstalled: true } : {}) };
    return failed("signed_out", status.detail, outage);
  }

  const root = deps.tempRoot ?? join(tmpdir(), "ottos-library-calls");
  mkdirSync(root, { recursive: true });
  const cwd = mkdtempSync(join(root, `${req.job}-${driver.provider}-`));
  const abort = new AbortController();
  const timeoutMs = deps.timeoutMs ?? setting.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, timeoutMs);
  let tools: ToolServer | undefined;

  let usage = ZERO_USAGE;
  let tries = 0;
  const answers: AnswerTry[] = [];
  let accepted: { value: T } | undefined;
  let lastInput: unknown;
  /** The last answer, when an extra check refused it although it has the schema's shape. */
  let lastParsed: T | undefined;
  let problems: string[] = [];
  let error: string | undefined;
  let missing = false;
  try {
    // These tools read pictures, not PDF files, so a PDF goes as a picture of each of its pages (a page that cannot be drawn fails the call).
    const images: string[] = [];
    const named: Attached[] = [];
    let n = 0;
    for (const a of req.attachments ?? []) {
      const pictures = a.kind === "images" ? a.images : a.kind === "pdf" ? await renderPages(a.data, "all") : [];
      if (a.kind !== "text") named.push({ kind: a.kind, label: a.label, pictures: pictures.length });
      for (const image of pictures) {
        const file = join(cwd, `page-${++n}.${EXT[image.mediaType]}`);
        writeFileSync(file, image.data);
        images.push(file);
      }
    }
    // The pictures come apart from the text, so the request starts with their names in order (attachment-names.ts); a file given as text
    // goes before the request, as Claude gets it (claude-call.ts).
    const files = (req.attachments ?? []).flatMap((a) => (a.kind === "text" ? [a.text] : []));
    const index = pictureIndex(named);
    const head = [index, ...files].filter((t) => t !== "");
    const prompt = head.length === 0 ? req.prompt : `${head.join("\n\n")}\n\n---\n\n${req.prompt}`;
    const toolPictureFiles = driver.toolPictures === "files" && (req.tools ?? []).some((t) => t.givesPictures === true);
    if ((req.tools ?? []).length > 0) tools = await startToolServer(req.tools ?? [], MCP_SERVER, toolPictureFiles ? cwd : undefined);
    const schema = codexSchema(req.shape.schema);

    let refused: { answer: string; problems: string[] } | undefined;
    while (accepted === undefined && tries < MAX_TRIES && !timedOut) {
      const turn = await driver.turn(
        {
          model: setting.model,
          effort: setting.effort,
          prompt: turnPrompt(system, prompt, refused),
          schema: schema.json,
          images,
          toolPictureFiles,
          ...(tools === undefined ? {} : { mcpUrl: tools.url }),
          webSearch: req.webSearch === true,
          cwd,
          signal: abort.signal,
        },
        toolUses,
      );
      usage = addUsage(usage, turn.usage);
      texts.push(...turn.texts);
      missing = turn.missing === true;
      if (turn.answer === undefined || turn.error !== undefined) {
        error = turn.error ?? `${driver.name} ended without giving an answer`;
        break;
      }
      tries += 1;
      const at = clock();
      const parsed = parseAnswer(turn.answer);
      lastInput = parsed.ok ? parsed.value : turn.answer;
      const checked = parsed.ok ? await checkAnswer(req.shape, schema.restore(parsed.value)) : { ok: false as const, problems: ["The answer was not one JSON object that matches the output schema."], parsed: undefined };
      if (!parsed.ok && !checked.ok) req.shape.onRefused?.(checked.problems);
      answers.push({ at, answer: turn.answer, problems: checked.ok ? [] : checked.problems });
      if (checked.ok) {
        accepted = { value: checked.value };
      } else {
        problems = checked.problems;
        lastParsed = checked.parsed;
        refused = { answer: turn.answer, problems };
      }
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  } finally {
    clearTimeout(timer);
    await tools?.close().catch(() => undefined);
    try {
      rmSync(cwd, { recursive: true, force: true });
    } catch {
      // A process may still hold the folder for a moment; it is under the system temp folder.
    }
  }

  const done: Partial<Ran<T>> = {
    tries,
    answers,
    usage,
    models: [setting.model],
    ...(lastInput === undefined ? {} : { lastInput }),
    ...(accepted !== undefined || lastParsed === undefined ? {} : { refused: { value: lastParsed, problems } }),
  };
  if (accepted !== undefined) return { ...failed("error", ""), ...done, outcome: "ok", accepted };
  if (timedOut) return failed("timeout", `the call took longer than ${timeoutMs} ms and was stopped`, undefined, done);
  if (error !== undefined) {
    const outage = outageFromText(driver.provider, error, missing);
    return outage === undefined ? failed("error", error, undefined, done) : failed(outage.why, outage.detail, outage, done);
  }
  return failed("refused_shape", `the output was refused twice: ${problems.join("; ")}`, undefined, done);
}
