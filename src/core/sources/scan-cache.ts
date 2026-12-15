// The text of the scanned pages already read from a PDF, kept in the study folder under
// the file's hash (a fingerprint of its bytes). Reading a long scan takes many calls and
// can stop part way (the subscription's usage limit, a lost connection); the finished
// batches are saved as they come, so dropping the same file again continues from the first
// page not yet read instead of paying for the same pages twice. The cache is kept after a
// file is taken, so the same file dropped for another subject reads the same text.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReadPage } from "./page-reader.ts";

interface CacheFile {
  /** The text of each page read, by page number counted from 1 (a blank page is an empty string). */
  pages: Record<string, string>;
  /**
   * The pages read that are shown as printed (page-reader.ts). A file saved before pages were shown has none, and every page
   * of it is shown: what it holds was never asked.
   */
  shown?: number[];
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
  load(key: string): Map<number, ReadPage> {
    const path = join(this.dir, `${key}.json`);
    if (!existsSync(path)) return new Map();
    try {
      const file = JSON.parse(readFileSync(path, "utf8")) as CacheFile;
      const shown = Array.isArray(file.shown) ? new Set(file.shown) : null;
      return new Map(
        Object.entries(file.pages).flatMap(([n, text]) => (Number.isInteger(Number(n)) && typeof text === "string" ? [[Number(n), { text, shown: shown === null || shown.has(Number(n)) }] as const] : [])),
      );
    } catch {
      // A damaged cache only costs the pages being read again.
      return new Map();
    }
  }

  /** Saves the pages read so far; the file is replaced whole, so a stop in the middle never leaves half of it. */
  save(key: string, pages: ReadonlyMap<number, ReadPage>): void {
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, `${key}.json`);
    const sorted = [...pages].sort((a, b) => a[0] - b[0]);
    const file: CacheFile = { pages: Object.fromEntries(sorted.map(([n, page]) => [String(n), page.text])), shown: sorted.filter(([, page]) => page.shown).map(([n]) => n) };
    writeFileSync(`${path}.tmp`, JSON.stringify(file), "utf8");
    renameSync(`${path}.tmp`, path);
  }
}
