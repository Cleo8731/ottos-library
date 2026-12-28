// The saved sources (M39): each one is a folder `<study folder>/sources/<source id>/`
// holding a JSON record (its short name for citing, kind, address, title, when it was
// taken and its subjects), the saved text that claims quote from, and the original file as
// it was given. The same text saved twice is one source. A file that shows pictures has them
// in `pictures/`, each under its number (pictures.ts). A PDF's pages that a reader is shown as
// printed are listed in the record and drawn from the original file when read (tools.ts).
//
// Source ids are `web-01`, `web-02`, ... for saved pages and `yours-01`, `yours-02`, ... for
// the user's own files, each kind counting on its own. The backup copies this folder.
//
// Every file the user gives is kept here, whatever it is for: course material, a problem set, an answer key. What each
// course may do with a file is kept apart, in the study record (materials/uses.ts).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { FileValues } from "../file-values.ts";
import { join } from "node:path";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { sourcePath, sourcesDirPath } from "../notes/paths.ts";
import type { SourceKind } from "../../shared/notes.ts";
import type { ImageFile } from "../calls/call-types.ts";
import type { SourcePicture } from "./pictures.ts";
import { cleanText } from "../../shared/locate-quote.ts";
import { normaliseSpace } from "./quote.ts";

export interface SourceRecord {
  id: string;
  /** What claims cite, for example "Khan Academy". */
  short: string;
  kind: SourceKind;
  /** The page's address; empty for a file the user gave. */
  url: string;
  /** The name the user's file had when it was given; only for a "yours" source. */
  fileName?: string;
  /**
   * Where the file was inside the zip or folder it came from, with that zip's or folder's name at the top ("Biology/Part 4/Week 2/lecture.pdf");
   * absent for a file given alone, and for every source saved before this field existed.
   */
  path?: string;
  title: string;
  /** When the page was taken, ISO 8601 in UTC. */
  takenAt: string;
  /** The codes of the subjects the source serves, for example ["ab"]. */
  subjects: string[];
  /** A fingerprint of the saved text with its whitespace normalised; the same text has the same one. */
  textHash: string;
  textLength: number;
  contentType: string;
  /** A fingerprint of the file as it was given, byte for byte, so the same file given again is known before it is read. Absent for a source saved before this field existed. */
  originalHash?: string;
  /** True for a file the app keeps as it is and does not read (a recording, a data set in a format of its own): its saved text is empty. */
  unread?: boolean;
  /** The id the file had in Practice's own folder, for a file that was kept there before every file moved into this one store (materials/move-practice-files.ts). */
  practiceId?: string;
  /** The pictures the file shows, kept with it, by the number its saved text marks each with (pictures.ts). Absent for a source with none. */
  pictures?: KeptPicture[];
  /**
   * The pages of a PDF, counting from 1, that a reader is shown as printed beside their text: a scan's pages that hold what a
   * written-out copy can get wrong, and the other pages that show a figure or maths (files.ts). Absent for a source with none,
   * and for a PDF saved before pages were shown.
   */
  shownPages?: number[];
}

/** One picture kept with a source: its number in the saved text's marks, its file in the source's `pictures/` folder, and its size in pixels. */
export interface KeptPicture {
  number: number;
  file: string;
  width: number;
  height: number;
}

export interface NewSource {
  /** A saved web page (the default) or a file the user gave. */
  kind?: SourceKind;
  /** The converted text. */
  text: string;
  /** The file as it was downloaded or given, and the extension to keep it under (html, txt, md, pdf). */
  original: Uint8Array;
  originalExtension: string;
  url: string;
  /** The user's file name; only for a "yours" source. */
  fileName?: string;
  /** The file's path inside the zip or folder it came from; absent for a file given alone. */
  path?: string;
  title: string;
  short: string;
  subject: string;
  contentType: string;
  /** True for a file kept as it is, with no text read from it. */
  unread?: boolean;
  /** The pictures the file shows, which the text marks by number. */
  pictures?: readonly SourcePicture[];
  /** The pages of a PDF that a reader is shown as printed. */
  shownPages?: readonly number[];
}

export interface AddedSource {
  record: SourceRecord;
  /** True when the same text was already saved: no new source was made. */
  duplicate: boolean;
  /** True when the subject already had this source before it was given now; false for a new source, and for one that only another subject had. */
  had: boolean;
}

const RECORD_FILE = "record.json";
const TEXT_FILE = "text.txt";
const PICTURES_FOLDER = "pictures";

const hashOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export class SourceStore {
  private readonly records = new FileValues<SourceRecord>();
  private readonly dir: string;
  private readonly clock: Clock;
  private readonly studyDir: string;

  /** `dir` is where the sources' folders go; the default is the study folder's `sources/`. */
  constructor(studyDir: string, clock: Clock = systemClock, dir: string = sourcesDirPath(studyDir)) {
    this.studyDir = studyDir;
    this.dir = dir;
    this.clock = clock;
    mkdirSync(this.dir, { recursive: true });
  }

  /** The folder of a source: its id is checked first (an id that could point outside the folder throws). */
  private folderOf(id: string): string {
    sourcePath(this.studyDir, id);
    return join(this.dir, id);
  }

  /** Every saved source's record, ordered by id; only the user's own files when asked for those (their ids start with "yours-"). */
  list(only?: "yours"): SourceRecord[] {
    const records: SourceRecord[] = [];
    for (const name of readdirSync(this.dir).sort()) {
      if (only !== undefined && !name.startsWith(`${only}-`)) continue;
      const record = this.record(name);
      if (record !== null) records.push(record);
    }
    return records;
  }

  /** One read of the records for a view that asks about several courses or many passages. Every web page the notes cite is a record too, so a view of the user's own files alone says so. */
  index(only?: "yours"): Pick<SourceStore, "record" | "forSubject"> {
    const records = this.list(only);
    const byId = new Map(records.map((r) => [r.id, r]));
    return {
      forSubject: (subject) => records.filter((r) => r.subjects.includes(subject)),
      record: (id, subject) => {
        const r = byId.get(id);
        return r && (subject === undefined || r.subjects.includes(subject)) ? r : null;
      },
    };
  }

  /** The records of the sources that serve one subject. */
  forSubject(subject: string): SourceRecord[] {
    return this.list().filter((r) => r.subjects.includes(subject));
  }

  /** When a course is specified, return the source only if that course holds it. */
  record(id: string, subject?: string): SourceRecord | null {
    try {
      const path = join(this.folderOf(id), RECORD_FILE);
      const record = this.records.get(path, () => JSON.parse(readFileSync(path, "utf8")) as SourceRecord);
      if (subject !== undefined && !record.subjects.includes(subject)) return null;
      const copy = structuredClone(record);
      copy.title = cleanText(copy.title);
      copy.short = cleanText(copy.short);
      return copy;
    } catch {
      return null;
    }
  }

  textPath(id: string): string {
    return join(this.folderOf(id), TEXT_FILE);
  }

  /** The saved text of a source; null when there is no such source. */
  text(id: string): string | null {
    if (this.record(id) === null) return null;
    return readFileSync(this.textPath(id), "utf8");
  }

  /** Where the file of a source is kept as it was given; null when there is no such source. */
  originalPath(id: string): string | null {
    if (this.record(id) === null) return null;
    const folder = this.folderOf(id);
    const name = readdirSync(folder).find((f) => f.startsWith("original."));
    return name === undefined ? null : join(folder, name);
  }

  /** The file of a source as it was given (a PDF's bytes, for example); null when there is no such source. */
  original(id: string): Uint8Array | null {
    const path = this.originalPath(id);
    return path === null ? null : new Uint8Array(readFileSync(path));
  }

  /** One of a source's pictures, by its number; null when the source has no such picture. */
  picture(id: string, number: number): ImageFile | null {
    const kept = this.record(id)?.pictures?.find((p) => p.number === number);
    if (kept === undefined) return null;
    const path = join(this.folderOf(id), PICTURES_FOLDER, kept.file);
    if (!existsSync(path)) return null;
    return { data: new Uint8Array(readFileSync(path)), mediaType: kept.file.endsWith(".png") ? "image/png" : "image/jpeg" };
  }

  /** The saved source that holds exactly these bytes, if one does: the same file, given again. */
  sameBytes(bytes: Uint8Array): SourceRecord | null {
    const hash = hashOf(bytes);
    return this.list().find((r) => r.originalHash === hash) ?? null;
  }

  /**
   * Gives a saved source one more subject. A source first given alone also learns where it sits when the same file comes again
   * inside a zip or folder.
   */
  join(existing: SourceRecord, subject: string, path?: string): AddedSource {
    const place = existing.path === undefined && path !== undefined ? { path } : {};
    const joins = !existing.subjects.includes(subject);
    if (!joins && !("path" in place)) return { record: existing, duplicate: true, had: true };
    const record = { ...existing, ...place, subjects: joins ? [...existing.subjects, subject].sort() : existing.subjects };
    this.writeRecord(record);
    return { record, duplicate: true, had: !joins };
  }

  /** Saves a page's text, or finds the source that already holds the same text and adds the subject to it. */
  add(source: NewSource): AddedSource {
    const originalHash = hashOf(source.original);
    // A file with no text is told from another by its bytes: two recordings are never one source.
    const textHash = source.unread === true ? `bytes:${originalHash}` : createHash("sha256").update(normaliseSpace(source.text)).digest("hex");
    const existing = this.list().find((r) => r.textHash === textHash);
    if (existing !== undefined) return this.join(existing, source.subject, source.path);
    const kind = source.kind ?? "web";
    const id = this.nextId(kind);
    const pictures = (source.pictures ?? []).map((p) => ({ number: p.number, file: `${p.number}.${p.image.mediaType === "image/png" ? "png" : "jpg"}`, width: p.width, height: p.height }));
    const record: SourceRecord = {
      id,
      short: cleanText(source.short),
      kind,
      url: source.url,
      ...(source.fileName === undefined ? {} : { fileName: source.fileName }),
      ...(source.path === undefined ? {} : { path: source.path }),
      title: cleanText(source.title),
      takenAt: timestamp(this.clock()),
      subjects: [source.subject],
      textHash,
      textLength: source.text.length,
      contentType: source.contentType,
      originalHash,
      ...(source.unread === true ? { unread: true } : {}),
      ...(pictures.length === 0 ? {} : { pictures }),
      ...((source.shownPages ?? []).length === 0 ? {} : { shownPages: [...(source.shownPages ?? [])] }),
    };
    const folder = this.folderOf(id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, TEXT_FILE), source.text, "utf8");
    writeFileSync(join(folder, `original.${source.originalExtension}`), source.original);
    if (pictures.length > 0) mkdirSync(join(folder, PICTURES_FOLDER));
    for (const [i, p] of (source.pictures ?? []).entries()) writeFileSync(join(folder, PICTURES_FOLDER, (pictures[i] as KeptPicture).file), p.image.data);
    this.writeRecord(record);
    return { record, duplicate: false, had: false };
  }

  /** Saves a changed record of a source that is here already (its subjects, its place in a zip). */
  update(record: SourceRecord): void {
    if (this.record(record.id) === null) throw new Error(`there is no saved source ${record.id}`);
    this.writeRecord(record);
  }

  /**
   * Takes in a source's whole folder from another place, as it is, under a new id of this store. The folder is moved, not copied,
   * so the text and the original file are never held twice. `change` gives the record what else it should say.
   */
  adopt(folder: string, record: SourceRecord, change: Partial<SourceRecord> = {}): SourceRecord {
    const id = this.nextId(record.kind);
    renameSync(folder, this.folderOf(id));
    const adopted: SourceRecord = { ...record, ...change, id };
    this.writeRecord(adopted);
    return adopted;
  }

  /** Takes a subject off a source; when no subject is left, the source's whole folder is deleted. */
  release(id: string, subject: string): void {
    const record = this.record(id);
    if (record === null) return;
    const subjects = record.subjects.filter((s) => s !== subject);
    if (subjects.length === 0) {
      this.records.forget(join(this.folderOf(id), RECORD_FILE));
      rmSync(this.folderOf(id), { recursive: true, force: true });
    } else this.writeRecord({ ...record, subjects });
  }

  private writeRecord(record: SourceRecord): void {
    const path = join(this.folderOf(record.id), RECORD_FILE);
    this.records.forget(path);
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  }

  private nextId(kind: SourceKind): string {
    const own = new RegExp(`^${kind}-(\\d+)$`);
    let highest = 0;
    for (const name of readdirSync(this.dir)) {
      const m = own.exec(name);
      if (m !== null) highest = Math.max(highest, Number(m[1]));
    }
    return `${kind}-${String(highest + 1).padStart(2, "0")}`;
  }
}
