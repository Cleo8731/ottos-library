// Writing and reading a zip file with the tar.exe that Windows 10 and 11 ship (bsdtar, which reads and writes zip). The app
// is Windows-only for now, so there is no zip package to install; a port to another system would use that system's own tar
// or a package here. The System32 copy is used by its full path, because the first `tar` on the PATH may be Git's, which does
// not write zip.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The path of Windows' own tar.exe. */
export function windowsTarPath(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return join(env["SystemRoot"] ?? env["windir"] ?? "C:\Windows", "System32", "tar.exe");
}

/** tar's own words for a failure: the first line it wrote to its error output, or the error's message. */
function tarMessage(e: unknown): string {
  const err = e as { stderr?: string; message?: string };
  const line = (err.stderr ?? "").trim().split(/\r?\n/)[0] ?? "";
  return line !== "" ? line : (err.message ?? String(e));
}

/**
 * Writes a zip of the named entries (files and folders) of `fromDir`. Each entry is named on its own, so the zip's names are
 * plain ("study.db", "notes/a.md") with no "./" in front; a folder's empty subfolders are kept, which a git repository needs.
 */
export async function createZip(zipPath: string, fromDir: string, entries: readonly string[], tar: string = windowsTarPath()): Promise<void> {
  try {
    // "--" ends tar's options, so an entry's name is never read as one.
    await run(tar, ["--format", "zip", "-c", "-f", zipPath, "-C", fromDir, "--", ...entries], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  } catch (e) {
    throw new Error(`the zip could not be written (${tarMessage(e)})`);
  }
}

/**
 * Unpacks a zip into an existing, empty folder. tar refuses names that climb out of the folder ("..") and strips a leading
 * "/" or drive letter, so a zip cannot write outside it.
 */
export async function extractZip(zipPath: string, toDir: string, tar: string = windowsTarPath()): Promise<void> {
  try {
    await run(tar, ["-x", "-f", zipPath, "-C", toDir], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  } catch (e) {
    throw new Error(`the file could not be unpacked as a zip (${tarMessage(e)})`);
  }
}
