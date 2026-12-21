// The notes store: the notes as Markdown files in `<study folder>/notes/`, a git
// repository (R47). Git is the history and the undo. Every write is one commit whose
// message says what changed, why, and who made the change.
//
// The file format is described at the top of format.ts. Only this store writes note
// files; the keyword search index is updated from here.
//
// A note's file records the name its course had when the note was written. Renaming a
// course leaves that file and its fingerprint alone. A note read from here names its
// course as the course is called now (`nameNow`).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, type Stats } from "node:fs";
import { join } from "node:path";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import {
  NOTE_ID_PATTERN,
  deriveGraph,
  type Note,
  type NoteAuthor,
  type NoteDraft,
  type NoteGraph,
  type NoteRevision,
} from "../../shared/notes.ts";
import { claimHashes, claimsIn, readClaims } from "../teach/claims-io.ts";
import { indexWaiting, noteEdited } from "../teach/waiting-work.ts";
import { parseNote, serializeNote } from "./format.ts";
import type { ClaimsFile } from "../../shared/claims.ts";
import { FIGURE_ID, type FigureDrawing, type FiguresFile } from "../../shared/figures.ts";
import { ensureRepo, git } from "./git.ts";
import { claimsPath, figureSvgPath, figuresPath, notePath, notesDirPath, sourcesDirPath } from "./paths.ts";
import { indexNote, rebuildIndex } from "./search.ts";

/** Who makes a change: the user, or a model with the effort it ran at (R14). */
export type Writer = { by: "user" } | { by: "model"; model: string; effort: string };

export const USER_WRITER: Writer = { by: "user" };

/** The writer for a model's text, from the call layer's tag (`authorTag(job)`). */
export function modelWriter(tag: { model: string; effort: string }): Writer {
  return { by: "model", model: tag.model, effort: tag.effort };
}

export interface WriteRequest {
  /** The note as the writer wants it. For a changed note this is the whole note, not a patch. */
  draft: NoteDraft;
  by: Writer;
  /** What changed, in one line, for the commit's first line: "Add the note on osmosis". */
  what: string;
  /** Why it changed, in a sentence. */
  why: string;
  /** For a changed note: whether the change alters what the note means (R14). Ignored for a new note. */
  meaningChanged?: boolean;
  /** The note's claims and their checks, saved beside it in the same commit (the Librarian build fills these). */
  claims?: unknown;
  /** The figures the note's writer asked for, saved beside it in the same commit; each is drawn afterwards (`saveFigure`). */
  figures?: FiguresFile;
}

export interface WriteResult {
  note: Note;
  /** True when the note did not exist before. */
  created: boolean;
  /** The commit's short id; null when the note was already exactly like this, so nothing was written. */
  commit: string | null;
}

export interface HistoryEntry {
  commit: string;
  at: string;
  /** The git author: the model and its effort, or "the user". */
  by: string;
  /** The commit's first line. */
  what: string;
}

/** The result of reading the notes folder: the notes that parsed, and the files that did not. */
export interface Scan {
  notes: Note[];
  unreadable: { file: string; reason: string }[];
}

/** The file that remembers the highest number given for each subject code, so a number is never reused (R49). */
const COUNTER_FILE = ".ids.json";
const SUBJECT_CODE_PATTERN = /^[a-z]{2,4}$/;

/** A replacement can keep both the size and the modification time of the original. */
function sameFile(a: Stats, b: Stats): boolean {
  return a.mtimeMs === b.mtimeMs && a.size === b.size && a.ctimeMs === b.ctimeMs && a.ino === b.ino;
}

export class NoteStore {
  private readonly dir: string;
  private readonly studyDir: string;
  private readonly db: StudyDb | undefined;
  private readonly clock: Clock;
  /** Parsed Markdown by file name, with the course name as written on disk. */
  private readonly cache = new Map<string, { stat: Stats; note: Note }>();
  /** The Practice queue writes replacements in the background after a correction. */
  onPracticeWithdrawn?: (entryIds: readonly number[]) => void;
  /** Writes run one after another: two git commits at once would fight over the index. */
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(studyDir: string, db: StudyDb | undefined, clock: Clock) {
    this.studyDir = studyDir;
    this.db = db;
    this.clock = clock;
    this.dir = notesDirPath(studyDir);
  }

  /**
   * Opens the notes of a study folder: makes the notes repository and the sources folder
   * on first use, and rebuilds the search index from the files when a database is given.
   */
  static async open(studyDir: string, db?: StudyDb, clock: Clock = systemClock): Promise<NoteStore> {
    const store = new NoteStore(studyDir, db, clock);
    await ensureRepo(store.dir);
    mkdirSync(sourcesDirPath(studyDir), { recursive: true });
    if (db !== undefined) {
      rebuildIndex(db, store.list());
      indexWaiting(db, studyDir);
    }
    return store;
  }

  /** Checks every note file. A file that cannot be read is reported without hiding the others. */
  scan(): Scan {
    const result: Scan = { notes: [], unreadable: [] };
    const names = this.courseNames();
    const files = new Set(readdirSync(this.dir).filter((file) => file.endsWith(".md")).sort());
    for (const file of this.cache.keys()) if (!files.has(file)) this.cache.delete(file);
    for (const file of files) {
      try {
        const note = this.parsed(file, statSync(join(this.dir, file)));
        if (`${note.id}.md` !== file) throw new Error(`the id ${note.id} does not match the file name`);
        result.notes.push(this.copyNote(note, names));
      } catch (e) {
        this.cache.delete(file);
        result.unreadable.push({ file, reason: e instanceof Error ? e.message : String(e) });
      }
    }
    return result;
  }

  /** The ids of the notes that have a file, read from the file names alone (cheap enough for every keystroke of a search). */
  ids(): Set<string> {
    return new Set(readdirSync(this.dir).flatMap((file) => (file.endsWith(".md") && NOTE_ID_PATTERN.test(file.slice(0, -3)) ? [file.slice(0, -3)] : [])));
  }

  /** Every readable note, ordered by id. */
  list(): Note[] {
    return this.scan().notes;
  }

  /** One note, or null when there is none with this id. */
  read(id: string): Note | null {
    if (!NOTE_ID_PATTERN.test(id)) return null;
    const file = `${id}.md`;
    const stat = statSync(notePath(this.studyDir, id), { throwIfNoEntry: false });
    if (!stat) {
      this.cache.delete(file);
      return null;
    }
    return this.copyNote(this.parsed(file, stat), this.courseNames());
  }

  /** Fills the search index again from the files. For after a course is renamed: the index holds each note's course by name. */
  reindex(): void {
    if (this.db !== undefined) rebuildIndex(this.db, this.list());
  }

  /** A note's claims file, or null when it has none (a note with none is not ready to study). */
  claimsOf(id: string): ClaimsFile | null {
    return NOTE_ID_PATTERN.test(id) ? readClaims(this.studyDir, id) : null;
  }

  /** A note's figures file, or null when its writer asked for no figure. */
  figuresOf(id: string): FiguresFile | null {
    if (!NOTE_ID_PATTERN.test(id)) return null;
    const path = figuresPath(this.studyDir, id);
    if (!existsSync(path)) return null;
    try {
      const file = JSON.parse(readFileSync(path, "utf8")) as FiguresFile;
      return Array.isArray(file.figures) ? file : null;
    } catch {
      return null;
    }
  }

  /** The ids of the notes that have a figures file, read from the file names alone. */
  idsWithFigures(): string[] {
    return readdirSync(this.dir)
      .filter((f) => f.endsWith(".figures.json"))
      .map((f) => f.slice(0, -".figures.json".length))
      .filter((id) => NOTE_ID_PATTERN.test(id))
      .sort();
  }

  /** A drawn figure's SVG document, or null when the figure is not drawn. */
  figureSvg(id: string, figureId: string): string | null {
    if (!NOTE_ID_PATTERN.test(id) || !FIGURE_ID.test(figureId)) return null;
    const path = figureSvgPath(this.studyDir, id, figureId);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  }

  /**
   * Keeps a drawn figure: its SVG document beside the note and its TikZ in the note's figures file, as one commit. `asks`,
   * when given, is everything the learner has asked of the figure, which the file then keeps.
   */
  saveFigure(id: string, figureId: string, drawing: FigureDrawing, svg: string, asks?: readonly string[]): Promise<void> {
    const run = this.queue.then(async () => {
      const file = this.figuresOf(id);
      const figure = file?.figures.find((f) => f.id === figureId);
      if (file === null || figure === undefined) throw new Error(`the note ${id} has no figure ${figureId}`);
      figure.drawn = drawing;
      if (asks !== undefined && asks.length > 0) figure.asks = [...asks];
      const names = [`${id}.figures.json`, `${id}.${figureId}.svg`];
      writeFileSync(join(this.dir, names[0] as string), `${JSON.stringify(file, null, 2)}\n`, "utf8");
      writeFileSync(join(this.dir, names[1] as string), svg, "utf8");
      await git(this.dir, ["add", "--", ...names]);
      await git(this.dir, ["commit", "--quiet", `--author=${authorLine({ by: "model", model: drawing.by, effort: drawing.effort })}`, "-m", `Draw the figure ${figureId} of ${id}\n\nNote: ${id}\nShows: ${figure.shows.replace(/\s+/g, " ").trim()}\nBy: ${drawing.by}, ${drawing.effort} effort`]);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Every note with its links (M34). */
  graph(): NoteGraph {
    return deriveGraph(this.list());
  }

  /**
   * The next free note id for a subject code, such as "ab": "ab-08" after
   * "ab-07". A number is never reused, even after its note is gone (R49).
   */
  nextId(subjectCode: string): string {
    if (!SUBJECT_CODE_PATTERN.test(subjectCode)) throw new Error(`a subject code is two to four lowercase letters, not "${subjectCode}"`);
    return `${subjectCode}-${String(this.highestNumber(subjectCode) + 1).padStart(2, "0")}`;
  }

  /** The commits that touched a note, newest first. */
  async history(id: string): Promise<HistoryEntry[]> {
    if (!NOTE_ID_PATTERN.test(id)) return [];
    const out = await git(this.dir, ["log", "--format=%h%x1f%aI%x1f%an%x1f%s", "--", `${id}.md`]).catch(() => "");
    return out
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const [commit = "", at = "", by = "", what = ""] = line.split("\x1f");
        return { commit, at, by, what };
      });
  }

  /** Writes a new or changed note as one commit. */
  write(request: WriteRequest): Promise<WriteResult> {
    const run = this.queue.then(() => this.writeNow(request));
    this.queue = run.catch(() => undefined);
    return run;
  }

  // ---- Internals ----

  private parsed(file: string, stat: Stats): Note {
    const cached = this.cache.get(file);
    if (cached && sameFile(cached.stat, stat)) return cached.note;
    this.cache.delete(file);
    const note = parseNote(readFileSync(join(this.dir, file), "utf8"));
    this.cache.set(file, { stat, note });
    return note;
  }

  /** Give callers their own mutable fields and today's course name. The Markdown string can be shared. */
  private copyNote(note: Note, names: ReadonlyMap<string, string>): Note {
    return {
      ...note,
      subject: this.nameNow(note.id, note.subject, names),
      terms: [...note.terms],
      prerequisites: [...note.prerequisites],
      followsFrom: note.followsFrom.map((a) => ({ ...a, premises: [...a.premises] })),
      sources: note.sources.map((s) => ({ ...s })),
      author: { ...note.author },
      revised: note.revised.map((r) => ({ ...r })),
    };
  }

  /** The name each course has now, by its code. Empty when the store has no database. */
  private courseNames(): Map<string, string> {
    if (this.db === undefined) return new Map();
    return new Map((this.db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[]).map((s) => [s.code, s.name]));
  }

  /**
   * The name of a note's course as the course is called now; `written` is the name in the note's file. A course's own note
   * has the course's code at the start of its id. A general note (`lib-`) has none: it keeps the name in its file while a
   * course still has that name, and after that takes the name of the first course that holds it. A note of a course the
   * database does not know keeps the name in its file.
   */
  private nameNow(id: string, written: string, names: ReadonlyMap<string, string>): string {
    const own = names.get(id.slice(0, id.indexOf("-")));
    if (own !== undefined) return own;
    if (this.db === undefined || [...names.values()].includes(written)) return written;
    const holder = this.db
      .prepare("SELECT s.name FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code WHERE pc.note_id = ? AND pc.status <> 'dropped' ORDER BY pc.position, s.position LIMIT 1")
      .get(id) as { name: string } | undefined;
    return holder?.name ?? written;
  }

  private highestNumber(code: string): number {
    let highest = 0;
    const counter = this.readCounter();
    highest = Math.max(highest, counter[code] ?? 0);
    for (const file of readdirSync(this.dir)) {
      const match = new RegExp(`^${code}-(\\d+)\\.md$`).exec(file);
      if (match !== null) highest = Math.max(highest, Number(match[1]));
    }
    return highest;
  }

  private readCounter(): Record<string, number> {
    const path = join(this.dir, COUNTER_FILE);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, number>) : {};
  }

  private async writeNow(request: WriteRequest): Promise<WriteResult> {
    const { by } = request;
    // A draft made before its course was renamed still carries the old name: the file gets the name the course has now.
    const draft: NoteDraft = { ...request.draft, subject: this.nameNow(request.draft.id, request.draft.subject, this.courseNames()) };
    const before = this.read(draft.id);
    const at = timestamp(this.clock());
    const signature: NoteAuthor = by.by === "user" ? { by: "the user", at } : { by: by.model, effort: by.effort, at };

    let note: Note;
    if (before === null) {
      note = { ...draft, author: signature, revised: [] };
    } else {
      // A retry may change only a claim's evidence or status. Give that change a revision too.
      const unchanged: Note = { ...draft, author: before.author, revised: before.revised };
      const previous = this.claimsOf(draft.id);
      const next = request.claims === undefined ? previous : claimsIn(request.claims);
      if (serializeNote(unchanged) === serializeNote(before) && JSON.stringify(previous) === JSON.stringify(next)) return { note: before, created: false, commit: null };
      const old = claimHashes(before.body, previous);
      const fresh = claimHashes(draft.body, next);
      const changed = Object.keys({ ...old.claims, ...fresh.claims }).some((id) => old.claims[id] !== fresh.claims[id]);
      // The formula pass and split trim know the nature of their edit. For a writer retry
      // compare the claims themselves. A note with none relies on its own words.
      const meaningChanged = request.meaningChanged ?? (changed || ((by.by === "user" || !previous?.claims.length) && old.prose !== fresh.prose));
      const revision: NoteRevision = { ...signature, meaningChanged };
      note = { ...unchanged, revised: [...before.revised, revision] };
      if (this.db !== undefined) indexWaiting(this.db, this.studyDir);
    }
    const text = serializeNote(note);
    parseNote(text); // the file must read back as a valid note, or nothing is written

    const file = `${note.id}.md`;
    const writes = new Map<string, string>([[file, text]]);
    if (request.claims !== undefined) {
      writes.set(`${note.id}.claims.json`, `${JSON.stringify(request.claims, null, 2)}\n`);
    }
    // An empty list is written too: a trimmed note whose figures were all taken out has none left to draw or offer. A figure's
    // drawing goes with its request: the drawing of a figure that is gone, or whose request is new and so not drawn, is removed,
    // or the page would show it and the drawing service would take it as drawn.
    const removes: string[] = [];
    const hadFigures = this.figuresOf(note.id);
    if (request.figures !== undefined && (request.figures.figures.length > 0 || hadFigures !== null)) {
      writes.set(`${note.id}.figures.json`, `${JSON.stringify(request.figures, null, 2)}\n`);
      for (const old of hadFigures?.figures ?? []) {
        const now = request.figures.figures.find((f) => f.id === old.id);
        const svg = `${note.id}.${old.id}.svg`;
        if (now?.drawn === undefined && existsSync(join(this.dir, svg))) removes.push(svg);
      }
    }
    const counter = this.readCounter();
    const match = /^([a-z]+)-(\d+)$/.exec(note.id);
    if (match !== null && Number(match[2]) > (counter[match[1] as string] ?? 0)) {
      counter[match[1] as string] = Number(match[2]);
      writes.set(COUNTER_FILE, `${JSON.stringify(counter, null, 2)}\n`);
    }

    // Remember what was there, so a failed commit leaves the folder as it was.
    const previous = new Map<string, string | null>();
    for (const name of [...writes.keys(), ...removes]) {
      const path = join(this.dir, name);
      previous.set(name, existsSync(path) ? readFileSync(path, "utf8") : null);
    }
    try {
      this.cache.delete(file);
      for (const [name, content] of writes) writeFileSync(join(this.dir, name), content, "utf8");
      const names = [...writes.keys()];
      await git(this.dir, ["add", "--", ...names]);
      if (removes.length > 0) {
        await git(this.dir, ["rm", "--quiet", "--ignore-unmatch", "--", ...removes]);
        for (const name of removes) rmSync(join(this.dir, name), { force: true });
      }
      await git(this.dir, ["commit", "--quiet", `--author=${authorLine(by)}`, "-m", commitMessage(request, note, before !== null)]);
    } catch (e) {
      // A read while git runs can cache the draft that the restore replaces.
      this.cache.delete(file);
      for (const [name, content] of previous) {
        const path = join(this.dir, name);
        if (content === null) rmSync(path, { force: true });
        else writeFileSync(path, content, "utf8");
      }
      await git(this.dir, ["reset", "--quiet", "--", ...writes.keys(), ...removes]).catch(() => undefined);
      throw e;
    }
    const commit = (await git(this.dir, ["rev-parse", "--short", "HEAD"])).trim();
    if (this.db !== undefined) {
      indexNote(this.db, note);
      if (before !== null) {
        const withdrawn = noteEdited(this.db, this.studyDir, note);
        if (withdrawn.length > 0) this.onPracticeWithdrawn?.(withdrawn);
      }
    }
    return { note, created: before === null, commit };
  }
}

/** The git author line: the model and its effort, or the user. */
function authorLine(by: Writer): string {
  return by.by === "user" ? "the user <user@otto.local>" : `${by.model} (${by.effort} effort) <model@otto.local>`;
}

/** The commit message: what changed, then why, who and (for a change) whether the meaning changed. */
function commitMessage(request: WriteRequest, note: Note, isChange: boolean): string {
  const one = (text: string): string => text.replace(/\s+/g, " ").trim();
  const who = request.by.by === "user" ? "the user" : `${request.by.model}, ${request.by.effort} effort`;
  const lines = [one(request.what), "", `Note: ${note.id} ${one(note.title)}`, `Why: ${one(request.why)}`, `By: ${who}`];
  if (isChange) lines.push(`Meaning changed: ${note.revised.at(-1)?.meaningChanged ? "yes" : "no"}`);
  return lines.join("\n");
}
