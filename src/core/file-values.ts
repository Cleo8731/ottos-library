import { statSync } from "node:fs";

/** Keep only the latest derived value for a file. Check the file itself on every lookup, including
 * changes from other stores and replacements under the same name. Callers own the lifetime of the map. */
export class FileValues<T> {
  private readonly values = new Map<string, { ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint; value: T }>();

  get(path: string, read: () => T): T {
    const { ino, size, mtimeNs, ctimeNs } = statSync(path, { bigint: true });
    const saved = this.values.get(path);
    if (saved && saved.ino === ino && saved.size === size && saved.mtimeNs === mtimeNs && saved.ctimeNs === ctimeNs) return saved.value;
    const value = read();
    this.values.set(path, { ino, size, mtimeNs, ctimeNs, value });
    return value;
  }

  forget(path: string): void {
    this.values.delete(path);
  }
}
