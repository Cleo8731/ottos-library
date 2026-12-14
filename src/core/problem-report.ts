// What went wrong, read from a study record, for finding out later why something failed: the model calls that did not
// end well, the answers the checks refused (also when a rewrite then passed) with their reasons and times, the tool
// calls a model was told no to, each feature's own failure, and the errors no feature handles (events.ts, logError).
// It only reads. The script scripts/problems.ts prints it.
import type { DatabaseSync } from "node:sqlite";

export interface Problem {
  /** When it happened: real time, ISO 8601 in UTC. */
  at: string;
  /** One line that says what it is. */
  head: string;
  /** More lines under it: the reasons, the message, the stack. */
  lines: string[];
}

interface CallRow {
  id: number;
  job: string;
  model: string;
  effort: string;
  started_at: string;
  ended_at: string;
  attempts: number;
  outcome: string;
  error: string | null;
  tries: string | null;
  tool_problems: string | null;
}

interface Try {
  at: string;
  chars: number;
  problems: string[];
}

interface ToolTrouble {
  at: string;
  tool: string;
  input: unknown;
  message: string;
}

/** An event is a problem when its kind says so: "lesson_failed", "updater_error", "study_record_import_refused", "app_error". */
const PROBLEM_KIND = /(^|_)(failed|failure|error|errors|refused|repeats)(_|$)/;

const minutes = (from: string, to: string): string => `${((Date.parse(to) - Date.parse(from)) / 60_000).toFixed(1)} min`;

/**
 * Every problem in the record from `since` on (an ISO date or time; all of them when left out), oldest first. A record
 * made by an older version of the app has no times or reasons for a call's separate answers; its calls are still listed.
 */
export function problemsIn(db: DatabaseSync, since = ""): Problem[] {
  const out: Problem[] = [];
  const columns = new Set((db.prepare("PRAGMA table_info(model_calls)").all() as { name: string }[]).map((c) => c.name));
  const extra = columns.has("tries") ? "tries, tool_problems" : "NULL AS tries, NULL AS tool_problems";
  const calls = db.prepare(`SELECT id, job, model, effort, started_at, ended_at, attempts, outcome, error, ${extra} FROM model_calls WHERE started_at >= ? ORDER BY id`).all(since) as unknown as CallRow[];
  for (const c of calls) {
    const who = `model call ${c.id} (${c.job}, ${c.model} ${c.effort})`;
    const tries = c.tries === null ? [] : (JSON.parse(c.tries) as Try[]);
    tries.forEach((t, i) => {
      if (t.problems.length === 0) return;
      const next = tries[i + 1];
      const after = next === undefined ? "no further answer came" : `the next answer came ${minutes(t.at, next.at)} later${next.problems.length === 0 ? " and was accepted" : ""}`;
      out.push({
        at: t.at,
        head: `${who}: answer ${i + 1} was refused, ${minutes(c.started_at, t.at)} into the call (${t.chars} characters); ${after}`,
        lines: t.problems,
      });
    });
    if (c.tries === null && c.attempts > 1 && c.outcome === "ok") {
      out.push({ at: c.ended_at, head: `${who}: the first answer was refused and a rewrite was accepted; the call took ${minutes(c.started_at, c.ended_at)}`, lines: ["This call was saved by an older version of the app, which kept neither the reasons nor each answer's time."] });
    }
    for (const p of c.tool_problems === null ? [] : (JSON.parse(c.tool_problems) as ToolTrouble[])) {
      out.push({ at: p.at, head: `${who}: the tool ${p.tool} told the model no`, lines: [p.message, `input: ${JSON.stringify(p.input)}`] });
    }
    if (c.outcome !== "ok") {
      out.push({ at: c.ended_at, head: `${who}: ended as "${c.outcome}" after ${minutes(c.started_at, c.ended_at)} and ${c.attempts} ${c.attempts === 1 ? "answer" : "answers"}`, lines: c.error === null ? [] : [c.error] });
    }
  }
  const events = db.prepare("SELECT at, kind, data FROM events WHERE at >= ? ORDER BY id").all(since) as { at: string; kind: string; data: string }[];
  for (const e of events) {
    if (!PROBLEM_KIND.test(e.kind)) continue;
    const data = JSON.parse(e.data) as Record<string, unknown>;
    if (e.kind === "app_error") {
      const detail = typeof data["detail"] === "string" ? data["detail"].split("\n") : [];
      out.push({ at: e.at, head: `error in ${String(data["place"])}: ${String(data["message"])}`, lines: detail });
    } else {
      out.push({ at: e.at, head: e.kind, lines: Object.entries(data).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`) });
    }
  }
  // Calls and events are each in order; a stable sort by time puts them in one line of time.
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** The problems as text, one block each. */
export function problemsText(problems: readonly Problem[]): string {
  if (problems.length === 0) return "Nothing went wrong in this time.";
  return problems.map((p) => [`${p.at}  ${p.head}`, ...p.lines.map((l) => `    ${l}`)].join("\n")).join("\n\n");
}
