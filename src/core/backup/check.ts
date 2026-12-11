// The checks a backup copy must pass before it counts as good, and before a restore uses it.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { git } from "./git.ts";

/** Runs SQLite's integrity check on a database file; returns "ok" or a description of the damage. */
export function checkDatabaseFile(path: string): string {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    const rows = db.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[];
    if (rows.length === 1 && rows[0]?.integrity_check === "ok") return "ok";
    return rows.slice(0, 5).map((r) => r.integrity_check).join("; ");
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    db?.close();
  }
}

/**
 * Checks a git bundle with `git bundle verify`; throws if it is damaged. The command
 * only runs inside a repository, so it runs in a new empty one, which is enough because
 * a bundle of all refs holds the whole history and needs nothing from outside.
 */
export async function verifyBundle(bundlePath: string): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), "otto-verify-"));
  try {
    await git(["init", "-q"], scratch);
    await git(["bundle", "verify", bundlePath], scratch);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
