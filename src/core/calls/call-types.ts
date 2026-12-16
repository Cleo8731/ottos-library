// The types and limits the model-call layer shares between its providers: Claude (claude-call.ts),
// Codex (codex-call.ts) and Gemini (gemini-call.ts). call.ts picks the provider from the job's model.
import type { Options, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type * as z from "zod/v4";
import type { Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { AuthorTag } from "./author.ts";
import type { AppTool } from "./app-tools.ts";
import type { CodeChecking } from "../containers/code-tool.ts";
import type { CodexBackend } from "./codex-backend.ts";
import type { GeminiBackend } from "./gemini-backend.ts";
import type { JobName } from "./jobs.ts";
import type { OutputShape } from "./output-shape.ts";
import type { Outage } from "./outage.ts";
import type { PlanUsage } from "./plan-usage.ts";
import type { Usage } from "./usage.ts";

/** What the call layer needs of the SDK's query: the messages, and a way to stop. A test passes a fake. */
export type QueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>; options: Options }) => AsyncIterable<SDKMessage> & { close(): void };

/** The tool server's name inside a call; Claude sees tools as `mcp__ottos__<name>` and Codex as the `ottos` server's tools. */
export const MCP_SERVER = "ottos";

/**
 * Tries at the output's shape inside one call: the first, and one rewrite after a refusal. The
 * rewrite is the same call asking again, not a new start. The last answer the model gave, a
 * refused one included, is kept in the model_calls table (its `output`), so it is not lost when
 * both tries are refused; when it has the output's shape, the failed result carries it too
 * (`refused`). There is no measured case of a third try helping.
 */
export const MAX_TRIES = 2;

/**
 * A call still running after this long is stopped, unless its job sets its own limit (jobs.ts).
 * No real case measured yet: the jobs that use it (the teacher, the smoke test) have no timed run
 * recorded. When it is hit the call fails as "timeout" and its last answer stays in model_calls.
 */
export const DEFAULT_TIMEOUT_MS = 600_000;

/** Claude Code's own web search tool, the only built-in tool a Claude call may use. */
export const WEB_SEARCH_TOOL = "WebSearch";

export interface CallDeps {
  db: StudyDb;
  clock?: Clock;
  /** Runs a Claude call; by default the Agent SDK's `query`. */
  query?: QueryFn;
  /** Runs a Codex call and checks the Codex sign-in; by default the Codex command-line tool. */
  codex?: CodexBackend;
  /** Runs a Gemini call and checks the Google sign-in; by default the Antigravity command-line tool. */
  gemini?: GeminiBackend;
  /** The Claude process's environment; by default this computer's without its Claude variables. */
  env?: Record<string, string>;
  /** The folder under which each call gets its own working folder; by default under the system temp folder. */
  tempRoot?: string;
  /** Overrides the job's time limit; tests use it. */
  timeoutMs?: number;
  /** The user's plan usage: a Claude call tells it the rate-limit messages it receives and the readings at its start and end. Without it, a call does neither. */
  usage?: PlanUsage;
  /** Not used by the call layer itself: the writers that may offer the `run_code` tool (the question writer, the re-teach) ask it once before a call starts. Without it they offer none (RD-60). */
  codeChecking?: CodeChecking;
}

/** A picture the model reads with the request. */
export interface ImageFile {
  data: Uint8Array;
  mediaType: "image/png" | "image/jpeg";
}

/** A file handed to the model beside the request's text. The log keeps its label, not its bytes. */
export type CallAttachment =
  /** The pages of a PDF, which Claude reads (text and images). A Codex or Gemini call sends a picture of each page instead (tool-call.ts). */
  | { kind: "pdf"; data: Uint8Array; /** What the call log says instead of the bytes, for example "scan.pdf, pages 1 to 4". */ label: string }
  /** Pictures of pages, which both providers read. */
  | { kind: "images"; images: readonly ImageFile[]; label: string }
  /** A file read as text (a workbook's sheets, a deck's slides), sent before the request under a heading of its own. */
  | { kind: "text"; text: string; label: string };

export interface CallRequest<S extends z.ZodObject> {
  job: JobName;
  /** The standing instructions for the job. */
  system: string;
  /** The turn's request, built by the app. */
  prompt: string;
  shape: OutputShape<S>;
  /** Lets the model search the web (Claude Code's WebSearch tool, or Codex's own web search). */
  webSearch?: boolean;
  /** The app's own tools the model may call before it gives its answer. */
  tools?: readonly AppTool[];
  /** Files the model reads with the request. */
  attachments?: readonly CallAttachment[];
  /**
   * Passes on one text field of the output as the model writes it: `onText` gets the field's text so far each time it
   * grows (and again from the start if a refused answer is written over). Only a Claude call streams; a Codex call
   * answers once, so `onText` is never called for it and the finished answer carries the text. The text is a preview:
   * the answer is the one the checks accepted.
   */
  stream?: { field: string; onText: (soFar: string) => void };
}

/**
 * "declined": the model would not do the job, by its own choice or because its provider's safety check stopped the answer
 * (`Declined`). Unlike "error", it is never started again by itself: the same request to the same model is declined again.
 */
export type CallOutcome = "ok" | "refused_shape" | "declined" | "signed_out" | "account_problem" | "usage_limit" | "unreachable" | "timeout" | "error";

/**
 * A model that would not do the job (outcome "declined"). Only a Claude call reports one: the Agent SDK names a safety check's
 * stop, and the model can call the decline tool. Codex and Gemini are held to the answer's JSON schema (`--output-schema`,
 * `--json-schema`), so their model cannot say it declines, and what their refusals look like has not been seen.
 */
export interface Declined {
  /** "check": the provider's safety check stopped the answer; "model": the model declined through the decline tool. */
  by: "check" | "model";
  /** The model's own sentence, or the safety check's explanation; null when none was given. */
  why: string | null;
  /** The safety check's category ("bio", "cyber" and so on), when it named one. */
  category: string | null;
}

/** A call whose model was stopped by Claude's safety check and that Claude Code then answered with another model (the SDK's model_refusal_fallback). */
export interface Fallback {
  from: string;
  to: string;
  category: string | null;
}

/** The tool a Claude call offers beside its output tool, for a model that will not do the job (claude-call.ts). */
export const DECLINE_TOOL = "decline";

/** The reason of a "refused_shape" call whose model gave no answer at all, as opposed to answers the checks refused. */
export const NO_ANSWER = "the model gave no answer";

/**
 * For a "refused_shape" call whose model gave no answer at all: a sentence for the screen, with what the model wrote instead
 * (often why it would not answer). Null for a call whose answers the checks refused.
 */
export function noAnswerWords(result: { outcome: string; reason: string }): string | null {
  if (result.outcome !== "refused_shape" || !result.reason.startsWith(NO_ANSWER)) return null;
  const wrote = /wrote instead: "([\s\S]*)"$/.exec(result.reason)?.[1];
  return wrote === undefined ? "The model gave no answer." : `The model gave no answer and wrote instead: "${wrote}"`;
}

/** How many times the model called each tool, by tool name, for the main thread. */
export type ToolUses = Record<string, number>;

/** The last answer of a call whose answer was refused: it has the output's shape, and the checks found `problems` in it. */
export interface RefusedAnswer<T> {
  value: T;
  problems: string[];
}

export type CallResult<T> =
  | { ok: true; value: T; /** The tag to store with any text the model wrote in this value. */ author: AuthorTag; callId: number; toolUses: ToolUses }
  | {
      ok: false;
      outcome: Exclude<CallOutcome, "ok">;
      reason: string;
      outage?: Outage;
      callId: number;
      toolUses: ToolUses;
      /** Only for outcome "refused_shape": the last answer, when it has the output's shape. A caller may repair it; notes and lessons ignore it. */
      refused?: RefusedAnswer<T>;
      /** Only for outcome "declined"; `reason` is then a sentence for the screen that names the model, its reason and the user's choices. */
      declined?: Declined;
    };

/** The same result with its answer (the accepted one, or the refused one) turned into another form. */
export function mapAnswer<T, U>(result: CallResult<T>, f: (value: T) => U): CallResult<U> {
  if (result.ok) return { ...result, value: f(result.value) };
  const { refused, ...rest } = result;
  return refused === undefined ? rest : { ...rest, refused: { value: f(refused.value), problems: refused.problems } };
}

/**
 * One answer the model gave in a call, for the call log: when it came, how long it is, and what the checks found in it
 * (nothing when it was accepted). The log needs each try's own time and reasons to say what a rewrite cost and why it was
 * asked for.
 */
export interface AnswerTry {
  /** When the answer reached the checks. */
  at: Date;
  /** The answer as the model gave it, as JSON text (or its plain text when it was not JSON). */
  answer: string;
  /** One sentence for each problem; empty when the answer was accepted. */
  problems: string[];
}

/** One call of an app tool whose reply told the model no: the tool refused the input, or failed. For the call log. */
export interface ToolProblem {
  at: Date;
  tool: string;
  input: unknown;
  /** What the model was told. */
  message: string;
}

/** What one provider's run of a call came to; call.ts logs it and turns it into a CallResult. */
export interface Ran<T> {
  /** The standing instructions as the provider was given them, for the call log. */
  system: string;
  /** How many answers the model gave through the shape (1, or 2 after a rewrite). */
  tries: number;
  /** Each of those answers, in order. */
  answers: AnswerTry[];
  accepted?: { value: T };
  /** The last answer the model gave, accepted or not. */
  lastInput?: unknown;
  /** The last answer, when an extra check refused it although it has the output's shape. */
  refused?: RefusedAnswer<T>;
  /** Any plain text the model wrote, for the log when it gave no answer. */
  texts: string[];
  toolUses: ToolUses;
  usage: Usage;
  models: string[];
  outcome: CallOutcome;
  /** Why the call did not come to "ok"; empty for "ok". */
  reason: string;
  outage?: Outage;
  /** Only for outcome "declined". */
  declined?: Declined;
  /** Set when the answer came from another model after Claude's safety check stopped the one the job is set to. */
  fallback?: Fallback;
}
