// How the app reaches Codex: the Codex command-line tool (`codex exec`), signed in with the
// user's ChatGPT plan. This file holds the real thing, behind a small interface so the call
// layer (codex-call.ts) and its tests never start a process.
//
// A Codex call is kept apart from the user's own Codex setup, as R11 does for Claude: no
// config file, no plugins, connectors or memories, no saved session files, no rules, a
// read-only sandbox, and a working folder of its own. The sign-in still comes from the
// normal Codex home, which is where the user's `codex login` put it.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { MCP_SERVER } from "./call-types.ts";
import { parseCodexCatalog, type ModelChoice } from "./models.ts";
import { envWithout, quick, runLines, ToolMissing, type ToolStatus } from "./tool-process.ts";

/** What Codex needs for one turn. */
export interface CodexInvocation {
  model: string;
  /** The reasoning effort level, as Codex names it. */
  effort: string;
  /** The whole request: instructions, then the turn. */
  prompt: string;
  /** The JSON Schema the final answer must match (OpenAI's strict form). */
  schema: object;
  /** Files of pictures for Codex to read with the request. */
  images: readonly string[];
  /** Where the app's own tools are served (a local MCP server), when the request has any. */
  mcpUrl?: string;
  /** Lets Codex search the web. */
  webSearch: boolean;
  /** The call's own working folder; the schema file is written into it. */
  cwd: string;
  /** Stops the turn. */
  signal: AbortSignal;
}

/** One line of Codex's `--json` output, parsed; the call layer reads the few kinds it needs. */
export type CodexEvent = Record<string, unknown>;

export type CodexStatus = ToolStatus;

export interface CodexBackend {
  /** Whether Codex is installed and signed in. */
  status(): Promise<CodexStatus>;
  /** Runs one turn and gives its events as they arrive. Throws CodexMissing when the program is not there, and Error with Codex's own words when it ends badly with no event to say why. */
  run(inv: CodexInvocation): AsyncIterable<CodexEvent>;
  /** The models this sign-in offers, or an empty list when Codex does not say. */
  models(): Promise<ModelChoice[]>;
}

/** The Codex command-line tool is not on this computer. */
export { ToolMissing as CodexMissing };

/** The Codex program: `codex` on the PATH, or the one named in OTTO_CODEX_PATH. */
export const codexProgram = (env: Readonly<Record<string, string | undefined>> = process.env): string => {
  const named = env["OTTO_CODEX_PATH"];
  return named !== undefined && named.trim() !== "" ? named : "codex";
};

/** The features of Codex a call has no use for, switched off: its plugins and connectors, memories, hooks, other agents and its own browsers. */
const DISABLED_FEATURES = ["plugins", "apps", "memories", "hooks", "multi_agent", "multi_agent_v2", "computer_use", "browser_use", "browser_use_external", "in_app_browser", "image_generation", "goals", "tool_suggest"] as const;

/** A TOML string, for a `-c key=value` option. */
const toml = (value: string): string => JSON.stringify(value);

/** The command line for one turn; `schemaPath` is where the answer's schema was written. */
export function codexArgs(inv: CodexInvocation, schemaPath: string): string[] {
  const args = [
    "exec",
    "--json",
    // Isolation from the user's own Codex setup (see the top of this file).
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--skip-git-repo-check",
    "-s",
    "read-only",
    "-C",
    inv.cwd,
  ];
  for (const f of DISABLED_FEATURES) args.push("--disable", f);
  args.push("-c", 'approval_policy="never"', "-c", "skills.include_instructions=false", "-c", "include_apps_instructions=false");
  args.push("-c", `web_search=${toml(inv.webSearch ? "live" : "disabled")}`, "-c", `model_reasoning_effort=${toml(inv.effort)}`);
  if (inv.mcpUrl !== undefined) {
    // The app's tools are the call's own, so Codex may use them without asking.
    args.push("-c", `mcp_servers.${MCP_SERVER}.url=${toml(inv.mcpUrl)}`, "-c", `mcp_servers.${MCP_SERVER}.default_tools_approval_mode="approve"`, "-c", `mcp_servers.${MCP_SERVER}.tool_timeout_sec=180`);
  }
  args.push("--output-schema", schemaPath, "-m", inv.model);
  // Each picture is followed by another option, so the option's list of files cannot take the prompt's "-".
  for (const image of inv.images) args.push("-i", image);
  // The prompt itself comes through standard input.
  args.push("-");
  return args;
}

/** The environment Codex runs in: this computer's, without any API key, so the ChatGPT sign-in is the one used. */
const codexEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string> => envWithout(env, /^(OPENAI_API_KEY|CODEX_API_KEY)$/i);

/** The real backend: starts the Codex command-line tool. */
export function realCodexBackend(sourceEnv: Readonly<Record<string, string | undefined>> = process.env): CodexBackend {
  const program = codexProgram(sourceEnv);
  const env = codexEnv(sourceEnv);
  // A sign-in that checked out stays good for a minute, so notes written side by side do not each start a check.
  let signedInAt = 0;
  return {
    async status() {
      if (Date.now() - signedInAt < 60_000) return { ok: true };
      try {
        const r = await quick("Codex", program, ["login", "status"], env, 30_000);
        if (r.code === 0 && /logged in/i.test(r.text)) {
          signedInAt = Date.now();
          return { ok: true };
        }
        return { ok: false, notInstalled: false, detail: r.text.trim().split("\n").at(-1) ?? "not signed in" };
      } catch (e) {
        return { ok: false, notInstalled: e instanceof ToolMissing, detail: e instanceof Error ? e.message : String(e) };
      }
    },

    async models() {
      try {
        const r = await quick("Codex", program, ["debug", "models"], env, 20_000);
        const start = r.text.indexOf("{");
        return r.code === 0 && start >= 0 ? parseCodexCatalog(r.text.slice(start)) : [];
      } catch {
        return [];
      }
    },

    run(inv) {
      const schemaPath = join(inv.cwd, "answer-schema.json");
      writeFileSync(schemaPath, JSON.stringify(inv.schema));
      return runLines({ name: "Codex", program, args: codexArgs(inv, schemaPath), env, cwd: inv.cwd, stdin: inv.prompt, signal: inv.signal });
    },
  };
}
