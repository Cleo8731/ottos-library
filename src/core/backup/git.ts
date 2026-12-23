// Runs the git command-line program. Backups use git only for the notes repository.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gitProgram } from "../git-program.ts";

const run = promisify(execFile);

/**
 * Runs `git <args>` in `cwd` and returns its output; rejects with git's own message if it fails. The computer's own git may be set to
 * rewrite line ends; here it must not, so that a restored note is the same, byte for byte, as the one backed up.
 */
export async function git(args: readonly string[], cwd?: string): Promise<string> {
  try {
    const { stdout } = await run(gitProgram(), ["-c", "core.autocrlf=false", ...args], {
      ...(cwd === undefined ? {} : { cwd }),
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout;
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    const detail = (err.stderr ?? "").trim() || err.message;
    throw new Error(`git ${args[0] ?? ""} failed: ${detail}`);
  }
}
