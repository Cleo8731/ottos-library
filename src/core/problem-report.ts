// What went wrong, read from a study record, for finding out later why something failed: the model calls that did not
// end well, the answers the checks refused (also when a rewrite then passed) with their reasons and times, the tool
// calls a model was told no to, each feature's own failure, and the errors no feature handles (events.ts, logError).
// It only reads. Settings > Log shows it, and the script scripts/problems.ts prints it.
import type { DatabaseSync } from "node:sqlite";
import type { Problem } from "../shared/problems.ts";
import { JOB_INFO, type SettingsJob } from "./calls/jobs.ts";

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

/** The part of the app an event's kind belongs to, by the kind's first word. */
const PLACE_OF: Record<string, string> = {
  claude: "Models",
  model: "Models",
  dictation: "Microphone",
  docker: "Checking code",
  tool: "Checking code",
  figure: "Figures",
  goal: "Goals",
  lesson: "Learn",
  librarian: "Library",
  library: "Library",
  materials: "Materials",
  practice: "Practice",
  schedule: "Practice",
  probe: "Review",
  reteach: "Review",
  review: "Review",
  study: "Study record",
  timetable: "Timetable",
  update: "Updates",
  updater: "Updates",
};

/** How a call that did not end well is said. */
const ENDED: Record<string, string> = {
  refused_shape: "The model gave no answer the app could use",
  declined: "The model declined to do it",
  signed_out: "The model call failed: not signed in",
  account_problem: "The model call failed: a problem with the account",
  usage_limit: "The model call failed: the plan's usage limit was reached",
  unreachable: "The model could not be reached",
  timeout: "The model call took too long and was stopped",
  error: "The model call failed",
};

/** "Answer 2" in words, for the two answers a call may give. */
const nth = (i: number): string => (i === 0 ? "first" : i === 1 ? "second" : `${i + 1}th`);

const minutes = (from: string, to: string): string => `${((Date.parse(to) - Date.parse(from)) / 60_000).toFixed(1)} min`;

/** A message without the full stop at its end, as every row's words are written. */
const plain = (message: string): string => message.replace(/\.$/, "");

/** "practice_item_failed" as "Practice item failed". */
function inWords(kind: string): string {
  const words = kind.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The app error's place as the name of a part of the app; the place itself stays in the detail. */
function placeOfError(place: string): string {
  if (place.startsWith("backup")) return "Backups";
  if (place.startsWith("page")) return "A page";
  if (place.startsWith("Practice")) return "Practice";
  if (place.startsWith("updates")) return "Updates";
  return "The app";
}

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
    const where = JOB_INFO[c.job as SettingsJob]?.label ?? inWords(c.job);
    const call = `Model call ${c.id}: ${c.model}, ${c.effort} effort`;
    const tries = c.tries === null ? [] : (JSON.parse(c.tries) as Try[]);
    tries.forEach((t, i) => {
      if (t.problems.length === 0) return;
      const next = tries[i + 1];
      const after = next === undefined ? "No further answer came." : `The next answer came ${minutes(t.at, next.at)} later${next.problems.length === 0 ? " and was accepted" : ""}.`;
      out.push({
        at: t.at,
        where,
        what: `The model's ${nth(i)} answer was refused`,
        lines: [...t.problems, `It came ${minutes(c.started_at, t.at)} into the call and was ${t.chars} characters long. ${after}`, `${call}.`],
      });
    });
    if (c.tries === null && c.attempts > 1 && c.outcome === "ok") {
      out.push({
        at: c.ended_at,
        where,
        what: "The model's first answer was refused",
        lines: [`A rewrite was accepted. The call took ${minutes(c.started_at, c.ended_at)}.`, "An older version of the app saved this call, and it kept neither the reasons nor each answer's time.", `${call}.`],
      });
    }
    for (const p of c.tool_problems === null ? [] : (JSON.parse(c.tool_problems) as ToolTrouble[])) {
      out.push({ at: p.at, where, what: `The tool ${p.tool} told the model no`, lines: [p.message, `What the model sent: ${JSON.stringify(p.input)}`, `${call}.`] });
    }
    // A call refused twice is already told by its answers' own rows.
    const toldByAnswers = c.outcome === "refused_shape" && tries.some((t) => t.problems.length > 0);
    if (c.outcome !== "ok" && !toldByAnswers) {
      out.push({ at: c.ended_at, where, what: ENDED[c.outcome] ?? `The model call ended as "${c.outcome}"`, lines: [...(c.error === null ? [] : [c.error]), `The call ended after ${minutes(c.started_at, c.ended_at)}.`, `${call}.`] });
    }
  }
  const events = db.prepare("SELECT at, kind, data FROM events WHERE at >= ? ORDER BY id").all(since) as { at: string; kind: string; data: string }[];
  for (const e of events) {
    if (!PROBLEM_KIND.test(e.kind)) continue;
    const data = JSON.parse(e.data) as Record<string, unknown>;
    if (e.kind === "app_error_repeats") {
      for (const r of data["repeats"] as { place: string; message: string; times: number }[]) {
        out.push({ at: e.at, where: placeOfError(r.place), what: `${plain(r.message)} (${r.times} times)`, lines: ["The first of them is in the log with its details; the rest were counted until the app was closed.", `Where: ${r.place}`] });
      }
    } else if (e.kind === "app_error") {
      const place = String(data["place"]);
      const detail = typeof data["detail"] === "string" ? data["detail"].split("\n") : [];
      out.push({ at: e.at, where: placeOfError(place), what: plain(String(data["message"])), lines: [...(place === "page" ? [] : [`Where: ${place}`]), ...detail] });
    } else {
      const where = PLACE_OF[e.kind.split("_")[0] ?? ""] ?? "The app";
      out.push({ at: e.at, where, what: inWords(e.kind), lines: Object.entries(data).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`) });
    }
  }
  // Calls and events are each in order; a stable sort by time puts them in one line of time.
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** The problems as text, one block each. */
export function problemsText(problems: readonly Problem[]): string {
  if (problems.length === 0) return "Nothing went wrong in this time.";
  return problems.map((p) => [`${p.at}  ${p.where}: ${p.what}.`, ...p.lines.map((l) => `    ${l}`)].join("\n")).join("\n\n");
}
