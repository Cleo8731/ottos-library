// How the app reaches Gemini: Google's Antigravity command-line tool (`agy`), signed in with the user's Google plan. This file
// holds the real thing, behind a small interface so the call layer (gemini-call.ts) and its tests never start a process.
//
// Google allows this use: its FAQ says running the unmodified tool in headless mode from another program is permitted, and
// that reading its sign-in tokens or calling its servers directly is not. The app only ever starts the tool.
//
// A Gemini call is kept apart from the user's own Antigravity setup as far as the tool lets it be (it has no switch that
// ignores the user's own rules files or plugins, as Codex has):
// - it runs in a working folder of its own, which holds the call's tool server (`.agents/mcp_config.json`, read for that
//   folder only) and nothing else;
// - its settings are given for the one run (`--settings`, never saved): shell commands, file writes, downloads and the
//   browser are refused, files may be read only when the request hands pictures over, and web pages only when the request
//   may search the web (the tool's web search has no rule of its own, so a request that may not search is told so in words);
// - slash commands and skills are off, and shell commands would run in the tool's sandbox if one were ever allowed;
// - the conversation the tool saves is deleted when the turn ends.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MCP_SERVER } from "./call-types.ts";
import { agySlug, isEffort, parseAgyModels, type ModelChoice } from "./models.ts";
import { envWithout, quick, runLines, ToolMissing, type ToolStatus } from "./tool-process.ts";
import type { ToolTurnInput } from "./tool-call.ts";

/** One line of the tool's `stream-json` output, parsed; the call layer reads the few kinds it needs. */
export type GeminiEvent = Record<string, unknown>;

export interface GeminiBackend {
  /** Whether the tool is installed and signed in. */
  status(): Promise<ToolStatus>;
  /** The models this sign-in offers, or an empty list when the tool does not say. */
  models(): Promise<ModelChoice[]>;
  /** The account's quota as the tool prints it (`agy usage --json`); no prompt is sent. Rejects when the tool is missing or does not answer. */
  usage(): Promise<string>;
  /** Runs one turn and gives its events as they arrive. Throws ToolMissing when the program is not there, and Error with the tool's own words when it ends badly with no event to say why. */
  run(inv: ToolTurnInput): AsyncIterable<GeminiEvent>;
  /** Deletes the conversation the tool saved for a turn. Never rejects. */
  forget(conversationId: string): Promise<void>;
}

/** The Antigravity program: `agy` on the PATH, or the one named in OTTO_AGY_PATH. */
export const agyProgram = (env: Readonly<Record<string, string | undefined>> = process.env): string => {
  const named = env["OTTO_AGY_PATH"];
  return named !== undefined && named.trim() !== "" ? named : "agy";
};

/**
 * How long the tool's short commands may take before they are stopped. The slowest measured: `agy usage --json` 4.2 seconds
 * (2026-12-11) and `agy models` 2.3 seconds (2026-12-10). When it is hit the command counts as not answered: the usage reading fails with
 * a sentence, and the model list falls back to the app's own.
 */
const SHORT_COMMAND_MS = 30_000;

/**
 * The settings of one run: what the model may do without anyone to ask. Deny beats allow, and what is in neither list is
 * refused in a run with nobody to ask. Reading a file: any file in a call that starts with pictures; only the call's own
 * folder in a call whose tools write their replies' pictures there (a folder's rule covers every file in it, and the tool
 * compares a Windows path without its drive letter and with forward slashes); no file in any other call.
 */
export function agySettings(inv: Pick<ToolTurnInput, "images" | "toolPictureFiles" | "mcpUrl" | "webSearch" | "cwd">): object {
  const allow: string[] = [];
  const deny = ["command(*)", "write_file(*)", "download_url(*)", "execute_url(*)"];
  if (inv.mcpUrl !== undefined) allow.push(`mcp(${MCP_SERVER}/*)`);
  if (inv.images.length > 0) allow.push("read_file(*)");
  else if (inv.toolPictureFiles) allow.push(`read_file(${inv.cwd.replace(/\\/g, "/")})`);
  else deny.push("read_file(*)");
  (inv.webSearch ? allow : deny).push("read_url(*)");
  return { permissions: { allow, deny }, trustedWorkspaces: [inv.cwd] };
}

/** The command line for one turn; the two paths are where the answer's schema and the run's settings were written. The prompt comes through standard input. */
export function agyArgs(inv: Pick<ToolTurnInput, "model" | "effort">, schemaPath: string, settingsPath: string): string[] {
  return [
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--json-schema",
    schemaPath,
    "--model",
    isEffort(inv.effort) ? agySlug(inv.model, inv.effort) : inv.model,
    "--settings",
    settingsPath,
    "--disable-slash-commands",
    "--sandbox",
  ];
}

/** The one line the tool reads as the user's message. */
export const agyInput = (prompt: string): string => `${JSON.stringify({ event: "user", message: { content: prompt } })}\n`;

/** The real backend: starts the Antigravity command-line tool. */
export function realGeminiBackend(sourceEnv: Readonly<Record<string, string | undefined>> = process.env): GeminiBackend {
  const program = agyProgram(sourceEnv);
  // Without an API key, so the user's Google plan sign-in is the one used.
  const env = envWithout(sourceEnv, /^(GEMINI_API_KEY|GOOGLE_API_KEY)$/i);
  // A sign-in that checked out stays good for a minute, so notes written side by side do not each start a check.
  let signedInAt = 0;
  let offered: ModelChoice[] = [];

  // The tool has no command that only says whether it is signed in; listing the models needs the sign-in and sends no prompt.
  const look = async (): Promise<ToolStatus> => {
    try {
      const r = await quick("Antigravity", program, ["models"], env, SHORT_COMMAND_MS);
      const models = parseAgyModels(r.out);
      if (r.code === 0 && models.length > 0) {
        signedInAt = Date.now();
        offered = models;
        return { ok: true };
      }
      return { ok: false, notInstalled: false, detail: r.text.trim().split("\n").at(-1) ?? "not signed in" };
    } catch (e) {
      return { ok: false, notInstalled: e instanceof ToolMissing, detail: e instanceof Error ? e.message : String(e) };
    }
  };

  return {
    async status() {
      if (Date.now() - signedInAt < 60_000) return { ok: true };
      return look();
    },

    async models() {
      if (Date.now() - signedInAt >= 60_000) await look();
      return offered;
    },

    async usage() {
      const r = await quick("Antigravity", program, ["usage", "--json"], env, SHORT_COMMAND_MS);
      if (r.code !== 0) throw new Error(r.text.trim().split("\n").at(-1) ?? "the tool gave no usage");
      return r.out;
    },

    run(inv) {
      const schemaPath = join(inv.cwd, "answer-schema.json");
      const settingsPath = join(inv.cwd, "run-settings.json");
      writeFileSync(schemaPath, JSON.stringify(inv.schema));
      writeFileSync(settingsPath, JSON.stringify(agySettings(inv)));
      if (inv.mcpUrl !== undefined) {
        // The tool reads a folder's own tool servers from this file, so the app's tools reach this run and no other.
        mkdirSync(join(inv.cwd, ".agents"), { recursive: true });
        writeFileSync(join(inv.cwd, ".agents", "mcp_config.json"), JSON.stringify({ mcpServers: { [MCP_SERVER]: { serverUrl: inv.mcpUrl, timeoutSeconds: 180 } } }));
      }
      return runLines({ name: "Gemini", program, args: agyArgs(inv, schemaPath, settingsPath), env, cwd: inv.cwd, stdin: agyInput(inv.prompt), signal: inv.signal });
    },

    async forget(conversationId) {
      if (!/^[A-Za-z0-9-]{8,64}$/.test(conversationId)) return;
      await quick("Antigravity", program, ["conversations", "clean", conversationId, "--yes"], env, SHORT_COMMAND_MS).catch(() => undefined);
    },
  };
}
