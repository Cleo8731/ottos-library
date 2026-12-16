// The model-call layer: one call to a model, by the provider the job's setting names.
//
// - The model and effort for a call come from the job's choice in Settings, else from the
//   job table (R12); the model's id says whether Claude (claude-call.ts, the Agent SDK on
//   the user's subscription, R10), Codex (codex-call.ts, the Codex command-line tool on
//   the user's ChatGPT sign-in) or Gemini (gemini-call.ts, Google's Antigravity command-line
//   tool on the user's Google sign-in) runs it.
// - Every provider runs in the app's own clean setup (R11), gives its answer in one fixed
//   shape that code checks before anything uses it (R23), take one rewrite after a bad
//   shape, and report a usage limit or a sign-in problem the same way.
// - Every call is saved to the model_calls table, whatever its outcome and provider (R43), with each answer the
//   model gave (its time, and what the checks found in it) and each tool call whose reply told the model no.
import type * as z from "zod/v4";
import type { StudyDb } from "../db.ts";
import { systemClock, timestamp } from "../clock.ts";
import { studyDayOf } from "../study-day.ts";
import { logEvent } from "../events.ts";
import { authorTag } from "./author.ts";
import { runClaude } from "./claude-call.ts";
import type { AppTool } from "./app-tools.ts";
import type { AnswerTry, CallDeps, CallOutcome, CallRequest, CallResult, ToolProblem } from "./call-types.ts";
import { describeDeclined } from "./declined.ts";
import { runCodex } from "./codex-call.ts";
import { runGemini } from "./gemini-call.ts";
import { callsHang, callsSwitchedOff, NO_CALLS_MESSAGE } from "./no-calls.ts";
import { resolveSetting } from "./settings.ts";
import type { Outage } from "./outage.ts";
import { ZERO_USAGE, type Usage } from "./usage.ts";

export * from "./call-types.ts";

export async function runModelCall<S extends z.ZodObject>(deps: CallDeps, req: CallRequest<S>): Promise<CallResult<z.infer<S>>> {
  const clock = deps.clock ?? systemClock;
  const setting = resolveSetting(deps.db, req.job);
  const startedAt = clock();
  // OTTO_NO_CALLS=1, or a job OTTO_CALLS_ONLY leaves out: the call fails at once as an outage, before the plan-usage reading, the SDK or
  // Codex is touched.
  if (callsSwitchedOff(process.env, req.job)) {
    // OTTO_NO_CALLS=hang: the call is never answered, so the screen that waits for it stays in its loading state (for screenshots).
    if (callsHang()) await new Promise<never>(() => {});
    const outage: Outage = { why: "unreachable", detail: NO_CALLS_MESSAGE, provider: setting.provider, switchedOff: true };
    const callId = saveCall(deps.db, {
      job: req.job,
      model: setting.model,
      effort: setting.effort,
      provider: setting.provider,
      startedAt,
      endedAt: clock(),
      input: JSON.stringify({ system: req.system, prompt: req.prompt }),
      output: null,
      usage: ZERO_USAGE,
      models: [],
      attempts: 0,
      answers: [],
      toolProblems: [],
      outcome: "unreachable",
      error: NO_CALLS_MESSAGE,
    });
    return { ok: false, outcome: "unreachable", reason: NO_CALLS_MESSAGE, outage, callId, toolUses: {} };
  }
  // A Claude call has its plan-usage reading taken at its start and its end (plan-usage.ts), for what a call costs; the other plans' costs are not measured.
  const mark = setting.provider === "claude" ? deps.usage?.callStarted() : undefined;
  const toolProblems: ToolProblem[] = [];
  const watched: CallRequest<S> = req.tools === undefined ? req : { ...req, tools: req.tools.map((t) => watchedTool(t, toolProblems, clock)) };
  let ran: Awaited<ReturnType<typeof runClaude<S>>>;
  try {
    ran = setting.provider === "codex" ? await runCodex(deps, watched, setting) : setting.provider === "gemini" ? await runGemini(deps, watched, setting) : await runClaude(deps, watched, setting);
  } catch (e) {
    if (mark !== undefined) await deps.usage?.callEnded(mark, null, req.job);
    throw e;
  }
  const endedAt = clock();

  const output = ran.lastInput !== undefined ? JSON.stringify(ran.lastInput) : ran.texts.length > 0 ? ran.texts.join("\n") : null;
  const callId = saveCall(deps.db, {
    job: req.job,
    model: setting.model,
    effort: setting.effort,
    provider: setting.provider,
    startedAt,
    endedAt,
    input: JSON.stringify({ system: ran.system, prompt: req.prompt, ...(req.attachments === undefined ? {} : { attachments: req.attachments.map((a) => a.label) }) }),
    output,
    usage: ran.usage,
    models: ran.models,
    attempts: ran.tries,
    answers: ran.answers,
    toolProblems,
    outcome: ran.outcome,
    error: ran.outcome === "ok" ? null : ran.reason,
  });

  // Only a call whose model wrote something took usage; one that failed at once (a sign-in problem) has nothing to measure.
  if (mark !== undefined) await deps.usage?.callEnded(mark, ran.usage.output > 0 ? callId : null, req.job);

  if (ran.outcome === "ok" && ran.accepted !== undefined) {
    // An answer another model gave after Claude's safety check stopped the job's model is tagged with the model that wrote it.
    if (ran.fallback !== undefined) logEvent(deps.db, "model_refusal_fallback", { job: req.job, callId, ...ran.fallback }, clock);
    const writer = ran.fallback === undefined ? setting : { ...setting, model: ran.fallback.to };
    return { ok: true, value: ran.accepted.value, author: authorTag(writer, () => endedAt), callId, toolUses: ran.toolUses };
  }
  const kept = ran.outcome === "refused_shape" ? ran.refused : undefined;
  return {
    ok: false,
    outcome: ran.outcome as Exclude<CallOutcome, "ok">,
    reason: ran.declined === undefined ? ran.reason : describeDeclined(ran.declined, setting.model, req.job),
    ...(ran.outage === undefined ? {} : { outage: ran.outage }),
    callId,
    toolUses: ran.toolUses,
    ...(kept === undefined ? {} : { refused: kept }),
    ...(ran.declined === undefined ? {} : { declined: ran.declined }),
  };
}

/**
 * The same tool, with every reply that tells the model no kept for the call log: a reply the tool marks as an error (it
 * refused the input, or what it was asked for is not there), and a failure inside the tool, which the provider's tool
 * server turns into such a reply.
 */
function watchedTool(tool: AppTool, problems: ToolProblem[], clock: () => Date): AppTool {
  return {
    ...tool,
    run: async (input) => {
      try {
        const reply = await tool.run(input);
        if (reply.isError === true) problems.push({ at: clock(), tool: tool.name, input, message: reply.text });
        return reply;
      } catch (e) {
        problems.push({ at: clock(), tool: tool.name, input, message: `the tool failed: ${e instanceof Error ? e.message : String(e)}` });
        throw e;
      }
    },
  };
}

/**
 * The answers of a call as the log keeps them: each with its time, its length and its problems. A refused answer's own
 * text is kept too, unless it is the call's last answer, which `output` already holds.
 */
function triesJson(answers: readonly AnswerTry[]): string {
  return JSON.stringify(
    answers.map((a, i) => ({
      at: timestamp(a.at),
      chars: a.answer.length,
      problems: a.problems,
      ...(a.problems.length > 0 && i < answers.length - 1 ? { answer: a.answer } : {}),
    })),
  );
}

interface CallRow {
  job: string;
  model: string;
  effort: string;
  provider: string;
  startedAt: Date;
  endedAt: Date;
  input: string;
  output: string | null;
  usage: Usage;
  models: string[];
  attempts: number;
  answers: readonly AnswerTry[];
  toolProblems: readonly ToolProblem[];
  outcome: CallOutcome;
  error: string | null;
}

/** Saves one model_calls row and returns its id. */
function saveCall(db: StudyDb, r: CallRow): number {
  const saved = db
    .prepare(
      `INSERT INTO model_calls
         (job, model, effort, provider, started_at, ended_at, study_day, input, output,
          input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
          models_used, attempts, outcome, error, tries, tool_problems)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      r.job,
      r.model,
      r.effort,
      r.provider,
      timestamp(r.startedAt),
      timestamp(r.endedAt),
      studyDayOf(r.startedAt),
      r.input,
      r.output,
      r.usage.input,
      r.usage.output,
      r.usage.cacheRead,
      r.usage.cacheWrite,
      r.models.join(","),
      r.attempts,
      r.outcome,
      r.error,
      triesJson(r.answers),
      JSON.stringify(r.toolProblems.map((p) => ({ at: timestamp(p.at), tool: p.tool, input: p.input, message: p.message }))),
    );
  return Number(saved.lastInsertRowid);
}
