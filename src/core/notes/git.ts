// The git command line, called for the notes folder. Git is the notes' history and undo.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { gitProgram } from "../git-program.ts";

const execFileAsync = promisify(execFile);

/** Settings passed to every git call, so the notes folder works with no git setup on the computer. */
const BASE_CONFIG = [
  "-c", "user.name=Otto's Library",
  "-c", "user.email=otto@localhost",
  "-c", "core.autocrlf=false", // the notes are written with \n; git must not rewrite them
  "-c", "commit.gpgsign=false",
];

/** Runs `git <args>` in `cwd` and returns its output. Rejects with git's own message on failure. */
export async function git(cwd: string, args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(gitProgram(), [...BASE_CONFIG, ...args], {
      cwd,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return stdout;
  } catch (e) {
    const detail = e as { stderr?: string; message?: string };
    throw new Error(`git ${args[0] ?? ""} failed: ${(detail.stderr ?? "").trim() || detail.message || String(e)}`);
  }
}

/** Makes the folder and turns it into a git repository on first use. */
export async function ensureRepo(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, ".git"))) await git(dir, ["init", "--quiet", "--initial-branch=main"]);
}
