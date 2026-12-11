// File-copying helpers for backups and restores.
import { copyFile, link, mkdir, readdir, stat, utimes } from "node:fs/promises";
import { join } from "node:path";

export interface TreeStats {
  files: number;
  bytes: number;
}

/** The number of files under a folder and their total size. */
export async function treeStats(dir: string): Promise<TreeStats> {
  const total: TreeStats = { files: 0, bytes: 0 };
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const inner = await treeStats(path);
      total.files += inner.files;
      total.bytes += inner.bytes;
    } else if (entry.isFile()) {
      total.files += 1;
      total.bytes += (await stat(path)).size;
    }
  }
  return total;
}

/**
 * Copies a folder with everything in it. When `previous` (the same folder in an earlier
 * backup) holds a file of the same size and modification time, the new copy is a hard
 * link to it instead, so a library of saved sources that rarely changes does not cost
 * its full size again in every backup. Deleting one backup never harms another: a hard
 * link keeps the file's bytes until the last name for them is gone.
 */
export async function copyTree(from: string, to: string, previous?: string): Promise<TreeStats> {
  await mkdir(to, { recursive: true });
  const total: TreeStats = { files: 0, bytes: 0 };
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    const earlier = previous === undefined ? undefined : join(previous, entry.name);
    if (entry.isDirectory()) {
      const inner = await copyTree(source, target, earlier);
      total.files += inner.files;
      total.bytes += inner.bytes;
    } else if (entry.isFile()) {
      const info = await stat(source);
      if (!(await tryLink(earlier, target, info.size, info.mtimeMs))) {
        await copyFile(source, target);
        // Keep the modification time so the next backup can tell the file is unchanged.
        await utimes(target, info.atime, info.mtime);
      }
      total.files += 1;
      total.bytes += info.size;
    }
  }
  return total;
}

/** Links `target` to `earlier` when `earlier` exists with the same size and time; true if it did. */
async function tryLink(earlier: string | undefined, target: string, size: number, mtimeMs: number): Promise<boolean> {
  if (earlier === undefined) return false;
  try {
    const info = await stat(earlier);
    if (!info.isFile() || info.size !== size || Math.abs(info.mtimeMs - mtimeMs) > 2) return false;
    await link(earlier, target);
    return true;
  } catch {
    return false;
  }
}
