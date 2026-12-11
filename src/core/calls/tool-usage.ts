// Reads the usage of the user's ChatGPT plan (through Codex) and of their Google plan (through Antigravity) without sending any
// prompt to a model, into the same windows the app keeps for Claude (usage-windows.ts), so the usage stop holds new work on
// those plans too.
//
// - Codex: its app server answers `account/rateLimits/read` over standard input and output, with each window's percent used,
//   length in minutes and reset time. Measured 2026-12-10 on the user's sign-in: 1,366 ms from start to answer. The app
//   server's protocol is marked experimental by OpenAI, so anything it does not give is read as "no reading".
// - Antigravity: `agy usage --json` prints each window's remaining fraction and reset time. Measured 2026-12-10: 2,726 ms.
import { spawn } from "node:child_process";
import { codexProgram } from "./codex-backend.ts";
import { realGeminiBackend, type GeminiBackend } from "./gemini-backend.ts";
import { callsSwitchedOff, NO_CALLS_MESSAGE } from "./no-calls.ts";
import { envWithout, killTree } from "./tool-process.ts";
import type { UsageWindow, WindowKind } from "./usage-windows.ts";

/** Reads one tool's usage windows, each stamped with `at`; rejects with why it could not. */
export type ToolUsageReader = (at: string) => Promise<UsageWindow[]>;

/**
 * A Codex read still waiting after this long is given up: the work goes on without a reading and the app server is ended.
 * The largest real read took 1,634 ms (2026-12-11), so this is about 12 times that.
 */
export const CODEX_READ_TIMEOUT_MS = 20_000;

const record = (v: unknown): Record<string, unknown> | undefined => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : undefined);
const isPercent = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** A window that is no longer than a day is judged by the user's 5-hour percent, and a longer one by the weekly percent. */
const DAY_MINUTES = 24 * 60;

/** How a sentence names a window of this many minutes: "5-hour window", "weekly window", "30-day window". */
function labelOfMinutes(minutes: number | null, kind: WindowKind): string {
  if (minutes === null) return kind === "five_hour" ? "short window" : "weekly window";
  if (minutes === 7 * DAY_MINUTES) return "weekly window";
  if (minutes < DAY_MINUTES) return `${Math.round(minutes / 60)}-hour window`;
  return `${Math.round(minutes / DAY_MINUTES)}-day window`;
}

/** The windows in Codex's answer to `account/rateLimits/read`; an empty list when it holds none. */
export function windowsFromCodex(result: unknown, at: string): UsageWindow[] {
  const limits = record(record(result)?.["rateLimits"]);
  const out: UsageWindow[] = [];
  for (const slot of ["primary", "secondary"] as const) {
    const w = record(limits?.[slot]);
    if (w === undefined || !isPercent(w["usedPercent"])) continue;
    const minutes = typeof w["windowDurationMins"] === "number" && Number.isFinite(w["windowDurationMins"]) ? w["windowDurationMins"] : null;
    // With no length given, the first window is the short one and the second the long one, as Codex orders them.
    const kind: WindowKind = minutes === null ? (slot === "primary" ? "five_hour" : "weekly") : minutes <= DAY_MINUTES ? "five_hour" : "weekly";
    const resets = w["resetsAt"];
    out.push({
      id: `codex:${kind}`,
      label: labelOfMinutes(minutes, kind),
      kind,
      family: null,
      provider: "codex",
      percent: w["usedPercent"],
      resetsAt: typeof resets === "number" && Number.isFinite(resets) ? new Date(resets * 1000).toISOString() : null,
      at,
    });
  }
  return out;
}

/**
 * The windows `agy usage --json` printed; an empty list when it holds none. Only the group of Gemini's own models is read:
 * the app reaches other makers' models through their own tools.
 */
export function windowsFromAgy(text: string, at: string): UsageWindow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(Math.max(0, text.indexOf("{"))));
  } catch {
    return [];
  }
  const groups = record(record(record(parsed)?.["command"])?.["data"])?.["groups"];
  if (!Array.isArray(groups)) return [];
  const named = (groups as unknown[]).map(record).filter((g): g is Record<string, unknown> => g !== undefined);
  const group = named.find((g) => /gemini/i.test(String(g["name"] ?? ""))) ?? (named.length === 1 ? named[0] : undefined);
  const buckets = group?.["buckets"];
  if (!Array.isArray(buckets)) return [];
  const out: UsageWindow[] = [];
  for (const b of (buckets as unknown[]).map(record)) {
    const left = b?.["remaining_fraction"];
    if (b === undefined || typeof left !== "number" || !Number.isFinite(left)) continue;
    const kind: WindowKind = b["window"] === "weekly" ? "weekly" : "five_hour";
    const reset = typeof b["reset_time"] === "string" ? Date.parse(b["reset_time"]) : NaN;
    out.push({
      id: `gemini:${kind}`,
      label: kind === "weekly" ? "weekly window" : b["window"] === "5h" ? "5-hour window" : "short window",
      kind,
      family: null,
      provider: "gemini",
      percent: Math.round(Math.min(1, Math.max(0, 1 - left)) * 1000) / 10,
      resetsAt: Number.isNaN(reset) ? null : new Date(reset).toISOString(),
      at,
    });
  }
  return out;
}

/** The reader that starts Codex's app server, asks for the rate limits and ends it. */
export function codexUsageReader(sourceEnv: Readonly<Record<string, string | undefined>> = process.env, timeoutMs = CODEX_READ_TIMEOUT_MS): ToolUsageReader {
  return (at) =>
    new Promise<UsageWindow[]>((resolve, reject) => {
      // OTTO_NO_CALLS=1: no tool is started, so nothing reaches the user's account; the app then behaves as with no reading.
      if (callsSwitchedOff()) {
        reject(new Error(NO_CALLS_MESSAGE));
        return;
      }
      const child = spawn(codexProgram(sourceEnv), ["app-server"], { env: envWithout(sourceEnv, /^(OPENAI_API_KEY|CODEX_API_KEY)$/i), windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
      let settled = false;
      const end = (give: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        killTree(child.pid);
        give();
      };
      const timer = setTimeout(() => end(() => reject(new Error(`the usage reading took longer than ${timeoutMs} ms`))), timeoutMs);
      const send = (message: object): void => void child.stdin.write(`${JSON.stringify(message)}\n`);
      child.on("error", (e) => end(() => reject((e as NodeJS.ErrnoException).code === "ENOENT" ? new Error("Codex is not installed") : e)));
      child.on("close", () => end(() => reject(new Error("Codex ended before it gave its usage"))));
      child.stdin.on("error", () => undefined);
      let buffer = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buffer += chunk;
        for (let nl = buffer.indexOf("\n"); nl >= 0; nl = buffer.indexOf("\n")) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line.startsWith("{")) continue;
          let message: Record<string, unknown>;
          try {
            message = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }
          const failed = record(message["error"]);
          if ((message["id"] === 1 || message["id"] === 2) && failed !== undefined) {
            end(() => reject(new Error(typeof failed["message"] === "string" ? failed["message"] : "Codex refused the usage request")));
          } else if (message["id"] === 1) {
            // The server is ready: say so, then ask.
            send({ method: "initialized" });
            send({ method: "account/rateLimits/read", id: 2 });
          } else if (message["id"] === 2) {
            const windows = windowsFromCodex(message["result"], at);
            end(() => (windows.length > 0 ? resolve(windows) : reject(new Error("Codex gave no usage windows for this sign-in (a plan's usage limits do not apply to an API key)."))));
          }
        }
      });
      send({ method: "initialize", id: 1, params: { clientInfo: { name: "ottos-library", title: "Otto's Library", version: "1" } } });
    });
}

/** The reader that asks Antigravity for the account's quota. */
export function geminiUsageReader(backend: GeminiBackend = realGeminiBackend()): ToolUsageReader {
  return async (at) => {
    if (callsSwitchedOff()) throw new Error(NO_CALLS_MESSAGE);
    const windows = windowsFromAgy(await backend.usage(), at);
    if (windows.length === 0) throw new Error("Antigravity gave no usage windows for this sign-in.");
    return windows;
  };
}
