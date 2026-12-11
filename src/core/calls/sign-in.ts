// The sign-in check: `claude auth status` must say the app's Claude Code is signed in
// through claude.ai (the subscription). It runs the copy of Claude Code that the Agent SDK
// carries, so it checks the same login the app's calls use.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { cleanEnv } from "./env.ts";

/** Runs a command and resolves with what it printed; a nonzero exit still counts if it printed something. */
export type CommandRunner = (command: string, args: readonly string[], env: Record<string, string>) => Promise<{ stdout: string }>;

export const runCommand: CommandRunner = (command, args, env) =>
  new Promise((resolve, reject) => {
    execFile(command, [...args], { env, encoding: "utf8", windowsHide: true, timeout: 30_000 }, (err, stdout) => {
      if (err !== null && stdout.trim() === "") reject(err);
      else resolve({ stdout });
    });
  });

/**
 * Where a file inside the installed app's packed archive (app.asar) really is. Programs cannot run from inside the
 * archive, so electron-builder keeps Claude Code beside it, in app.asar.unpacked (electron-builder.yml, asarUnpack).
 * A path outside an archive comes back unchanged.
 */
export function unpackedPath(path: string): string {
  return path.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`);
}

/** The Claude Code program inside the SDK's platform package, or "claude" on the PATH if it is not found. */
export function claudeProgram(): string {
  try {
    const require = createRequire(import.meta.url);
    const sdkDir = dirname(dirname(require.resolve("@anthropic-ai/claude-agent-sdk")));
    const exe = process.platform === "win32" ? "claude.exe" : "claude";
    const bundled = unpackedPath(join(sdkDir, `claude-agent-sdk-${process.platform}-${process.arch}`, exe));
    if (existsSync(bundled)) return bundled;
  } catch {
    // Not resolvable here (for example inside a bundle); the PATH is the fallback.
  }
  return "claude";
}

/**
 * The Claude Code program to name to the Agent SDK in the installed app, where the SDK's own search would point inside
 * the archive. Run from the project, undefined: the SDK finds its copy itself.
 */
export function packedClaudeExecutable(): string | undefined {
  const program = claudeProgram();
  return program.includes("app.asar.unpacked") ? program : undefined;
}

export type SignInStatus = { signedIn: true } | { signedIn: false; reason: string };

export async function checkSignIn(run: CommandRunner = runCommand, program: string = claudeProgram()): Promise<SignInStatus> {
  let stdout: string;
  try {
    ({ stdout } = await run(program, ["auth", "status"], cleanEnv(process.env)));
  } catch {
    return { signedIn: false, reason: "The app could not ask Claude whether it is signed in." };
  }
  let status: Record<string, unknown>;
  try {
    status = JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    return { signedIn: false, reason: "Claude gave an answer the app could not read, so the sign-in is unknown." };
  }
  if (status["loggedIn"] !== true) return { signedIn: false, reason: "Claude isn't signed in." };
  if (status["authMethod"] !== "claude.ai") {
    return { signedIn: false, reason: "Claude is signed in, but not with a claude.ai subscription. Sign in with your claude.ai account." };
  }
  return { signedIn: true };
}

/** The Agent SDK option that names Claude Code in the installed app, or nothing when run from the project. */
export function withPackedClaude(): { pathToClaudeCodeExecutable?: string } {
  const program = packedClaudeExecutable();
  return program === undefined ? {} : { pathToClaudeCodeExecutable: program };
}
