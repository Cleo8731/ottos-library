// The text of the scanned pages already read from a PDF, kept in the study folder under
// the file's hash (a fingerprint of its bytes). Reading a long scan takes many calls and
// can stop part way (the subscription's usage limit, a lost connection); the finished
// batches are saved as they come, so dropping the same file again continues from the first
// page not yet read instead of paying for the same pages twice. The cache is kept after a
// file is taken, so the same file dropped for another subject reads the same text.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface CacheFile {
  /** The text of each page read, by page number counted from 1 (a blank page is an empty string). */
  pages: Record<string, string>;
}

export class ScanCache {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  /** The key of a file: the SHA-256 fingerprint of its bytes. */
  static keyOf(bytes: Uint8Array): string {
    return createHash("sha256").update(bytes).digest("hex");
  }

  /** The pages read so far for a file; empty when there are none or the saved file cannot be read. */
  load(key: string): Map<number, string> {
    const path = join(this.dir, `${key}.json`);
    if (!existsSync(path)) return new Map();
    try {
      const file = JSON.parse(readFileSync(path, "utf8")) as CacheFile;
      return new Map(Object.entries(file.pages).flatMap(([n, text]) => (Number.isInteger(Number(n)) && typeof text === "string" ? [[Number(n), text] as const] : [])));
    } catch {
      // A damaged cache only costs the pages being read again.
      return new Map();
    }
  }

  /** Saves the pages read so far; the file is replaced whole, so a stop in the middle never leaves half of it. */
  save(key: string, pages: ReadonlyMap<number, string>): void {
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, `${key}.json`);
    const file: CacheFile = { pages: Object.fromEntries([...pages].sort((a, b) => a[0] - b[0]).map(([n, text]) => [String(n), text])) };
    writeFileSync(`${path}.tmp`, JSON.stringify(file), "utf8");
    renameSync(`${path}.tmp`, path);
  }
}
