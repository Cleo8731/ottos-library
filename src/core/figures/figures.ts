// The figures of the Library's notes: which wait to be drawn, the drawing of them in the background, and what the note's
// reader shows of each. A note's writer asks for a figure (librarian/writer.ts); the note is saved with the request, and this
// service draws the figure afterwards, so a note can be read while its figure is missing.
//
// A figure waits when its note's figures file names it and no drawing is beside the note. Drawing needs Docker running and the
// drawing tools in it (tools.ts): while either is missing, figures wait and the view says what they wait on. The app starts a
// stopped Docker Desktop for a figure only once it has seen the drawing tools in Docker; before that, the user's yes to the
// tools starts it. Eight figures are drawn at a time. Drawing is background work: the usage stop holds it, and an outage of the provider holds it until the
// provider's own time or ten minutes. A drawing that fails in a passing way (a dropped connection) is started once more; any
// other failure is kept with its reason, and the reader offers Draw again.
//
// A drawn figure can be drawn again at the learner's ask, with their words on what should change. It then waits like a figure
// that has no drawing, and the drawing in view stays until the new one is saved. A course's own words for all its figures are
// kept here too; the figure writer reads them with each request of that course's notes.
import type { CallDeps } from "../calls/call.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { resolveSetting } from "../calls/settings.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { DockerCli } from "../containers/docker.ts";
import type { Progress } from "../containers/downloads.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import type { NoteStore } from "../notes/store.ts";
import { figureMarks, type FigureView, type FiguresNeed, type FiguresView, type NoteFigure, type ToolsProgress } from "../../shared/figures.ts";
import type { FigureCompiler } from "./compile.ts";
import { FIGURE_JOB, drawFigure } from "./draw.ts";
import { TOOLS_STARTING, toolsProgress, type ToolsResult } from "./tools.ts";

/**
 * Figures drawn at the same time (the user, 2026-12-13). A figure takes longer than the note that asks for it, so with fewer the
 * figures of a course trail its notes by hours. The count is the figures' own: the note writer's runs beside it.
 */
const AT_ONCE = 8;
/** A figure is started at most twice by itself: the first time, and once more after a passing failure. */
const AUTOMATIC_STARTS = 2;
/** How long drawing waits after the provider was out of reach, when the provider named no time: the Librarian's own wait. */
const OUTAGE_WAIT_MS = 10 * 60_000;

/** Docker as it stands: its program when the engine runs. */
export interface DockerLook {
  kind: "missing" | "stopped" | "running";
  cli: DockerCli | null;
}

export interface FiguresDeps {
  db: StudyDb;
  notes: NoteStore;
  /** The call layer's dependencies (a test passes a fake model); `db` and `usage` are taken from these deps. */
  call?: Omit<CallDeps, "db" | "usage">;
  usage?: PlanUsage;
  clock?: Clock;
  compiler: FigureCompiler;
  docker: {
    /** Docker as it stands now; starts nothing. */
    look: () => Promise<DockerLook>;
    /** The same, after starting Docker Desktop when it is installed and not running (the app's way before it runs code). `byUser`: the user pressed a button, so a start that failed a moment ago is tried again. */
    start: (byUser: boolean) => Promise<DockerLook>;
  };
  /** The drawing tools' name in Docker's store, remembered once they are seen there. */
  toolsReference: string;
  toolsPresent: (cli: DockerCli) => Promise<boolean>;
  /** Downloads and puts together the drawing tools; called only after the user's yes. */
  getTools: (cli: DockerCli, onProgress: (p: Progress) => void) => Promise<ToolsResult>;
  /** How far an addition to the tools has come that a figure asked for (MoreTools.getting); null when none is under way. */
  moreGetting?: () => ToolsProgress | null;
  onChange?: (view: FiguresView) => void;
  /** Called after a figure's drawing was saved beside its note. */
  onFigureSaved?: (noteId: string) => void;
  /** Runs a function later; tests replace it. */
  schedule?: (run: () => void, ms: number) => { cancel(): void };
}

interface WorkRow {
  note_id: string;
  figure_id: string;
  starts: number;
  problem: string | null;
  /** The learner's words when a drawn figure is to be drawn again ("" when they gave none); null for a figure with no drawing. */
  redo: string | null;
}

interface Waiting {
  noteId: string;
  figure: NoteFigure;
  /** Set for a drawn figure that is to be drawn again: the learner's words. */
  redo: string | null;
}

/** The course a note is of, by the code its id starts with ("ab" of "ab-07"). */
const subjectOf = (noteId: string): string => noteId.slice(0, noteId.indexOf("-"));

export class Figures {
  private readonly deps: FiguresDeps;
  private readonly clock: Clock;
  private need: FiguresNeed = null;
  private getting: ToolsProgress | null = null;
  /** How many figures wait, counted when something changes them, so the view reads no file. */
  private waitingCount = 0;
  private toolsProblem: string | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  /** The user pressed Start Docker Desktop, and the next run has not yet acted on it. */
  private byUser = false;
  private stopped = false;
  private wake: { cancel(): void } | null = null;
  /** Figures being drawn now, as `note/figure`. */
  private readonly drawing = new Set<string>();

  constructor(deps: FiguresDeps) {
    this.deps = deps;
    this.clock = deps.clock ?? systemClock;
  }

  // ---- What the window reads -------------------------------------------------------------

  view(): FiguresView {
    const more = this.getting === null ? (this.deps.moreGetting?.() ?? null) : null;
    return { waiting: this.waitingCount, need: this.need, getting: this.getting ?? more, more: more !== null, toolsProblem: this.toolsProblem };
  }

  /** Tells the window that the view changed; an addition to the tools calls it as its download moves. */
  viewChanged(): void {
    this.changed();
  }

  /** A note's figures as its reader shows them, in the file's order. */
  noteFigures(noteId: string): FigureView[] {
    const file = this.deps.notes.figuresOf(noteId);
    if (file === null) return [];
    return file.figures.map((figure) => {
      const svg = this.deps.notes.figureSvg(noteId, figure.id);
      const work = this.work(noteId, figure.id);
      if (svg !== null) {
        const drawn: FigureView = { id: figure.id, shows: figure.shows, state: "drawn", svg };
        if (work === null || work.redo === null) return drawn;
        return { ...drawn, again: work.problem === null ? { state: "drawing" } : { state: "failed", problem: work.problem, words: work.redo } };
      }
      const problem = work?.problem ?? null;
      return problem === null ? { id: figure.id, shows: figure.shows, state: "waiting" } : { id: figure.id, shows: figure.shows, state: "failed", problem };
    });
  }

  // ---- What the user can do --------------------------------------------------------------

  /** Starts a failed figure over (the reader's Draw again). */
  drawAgain(noteId: string, figureId: string): void {
    this.deps.db.prepare("DELETE FROM figure_work WHERE note_id = ? AND figure_id = ?").run(noteId, figureId);
    this.count();
    this.changed();
    this.kick();
  }

  /** Has a drawn figure drawn again (the reader's box on a figure). `words` say what should change; they may be empty. */
  redraw(noteId: string, figureId: string, words: string): void {
    if (this.deps.notes.figureSvg(noteId, figureId) === null) return this.drawAgain(noteId, figureId);
    this.deps.db
      .prepare("INSERT INTO figure_work (note_id, figure_id, starts, problem, redo, updated_at) VALUES (?, ?, 0, NULL, ?, ?) ON CONFLICT (note_id, figure_id) DO UPDATE SET starts = 0, problem = NULL, redo = excluded.redo, updated_at = excluded.updated_at")
      .run(noteId, figureId, words.trim(), timestamp(this.clock()));
    this.count();
    this.changed();
    this.kick();
  }

  /** Keeps the drawing in view after a new drawing of it failed: the failure is forgotten. A redraw that still waits is left alone. */
  keep(noteId: string, figureId: string): void {
    this.deps.db.prepare("DELETE FROM figure_work WHERE note_id = ? AND figure_id = ? AND redo IS NOT NULL AND problem IS NOT NULL").run(noteId, figureId);
    this.changed();
  }

  /** The learner's words for every figure of a course; "" when there are none. */
  courseWords(subject: string): string {
    return (this.deps.db.prepare("SELECT words FROM figure_words WHERE subject = ?").get(subject) as { words: string } | undefined)?.words ?? "";
  }

  /** Sets a course's words for its figures. They hold for figures drawn from now on; a drawn figure stays as it is. */
  setCourseWords(subject: string, words: string): void {
    const text = words.trim();
    if (text === "") this.deps.db.prepare("DELETE FROM figure_words WHERE subject = ?").run(subject);
    else this.deps.db.prepare("INSERT INTO figure_words (subject, words, updated_at) VALUES (?, ?, ?) ON CONFLICT (subject) DO UPDATE SET words = excluded.words, updated_at = excluded.updated_at").run(subject, text, timestamp(this.clock()));
  }

  /** The user's press on Start Docker Desktop: starts it, then draws what waits. */
  startDocker(): void {
    this.byUser = true;
    this.kick();
  }

  /** The user's yes to the drawing tools: downloads them and puts them together, then draws what waits. */
  async getTools(): Promise<FiguresView> {
    if (this.getting !== null) return this.view();
    this.getting = TOOLS_STARTING;
    this.toolsProblem = null;
    this.changed();
    try {
      const docker = await this.deps.docker.start(true);
      if (docker.cli === null) {
        this.toolsProblem = docker.kind === "missing" ? "Docker Desktop is not installed." : "Docker Desktop did not start. Open it from the Start menu, then press Download.";
      } else {
        const result = await this.deps.getTools(docker.cli, (p) => {
          const now = toolsProgress(this.getting ?? TOOLS_STARTING, p.line);
          if (now === this.getting) return;
          this.getting = now;
          this.changed();
        });
        if (!result.ok) this.toolsProblem = result.reason;
        else this.rememberTools(true);
        logEvent(this.deps.db, "figure_tools", result.ok ? { ok: true, alreadyThere: result.alreadyThere } : { ok: false, reason: result.reason }, this.clock);
      }
    } finally {
      this.getting = null;
      this.changed();
    }
    this.kick();
    return this.view();
  }

  // ---- Running ---------------------------------------------------------------------------

  /** Draws what waits, if it can and is not already at it. Called at the app's start, after a note is saved, and after anything that could let drawing go on. */
  kick(): void {
    if (this.stopped) return;
    if (this.running !== null) {
      this.again = true;
      return;
    }
    this.running = this.run().finally(() => {
      this.running = null;
    });
  }

  /** Resolves when nothing more can be drawn now (tests wait on this). */
  async idle(): Promise<void> {
    while (this.running !== null) await this.running;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wake?.cancel();
    this.wake = null;
    await this.idle();
  }

  private changed(): void {
    if (!this.stopped) this.deps.onChange?.(this.view());
  }

  private work(noteId: string, figureId: string): WorkRow | null {
    return (this.deps.db.prepare("SELECT note_id, figure_id, starts, problem, redo FROM figure_work WHERE note_id = ? AND figure_id = ?").get(noteId, figureId) as WorkRow | undefined) ?? null;
  }

  private setWork(noteId: string, figureId: string, starts: number, problem: string | null): void {
    this.deps.db
      .prepare("INSERT INTO figure_work (note_id, figure_id, starts, problem, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (note_id, figure_id) DO UPDATE SET starts = excluded.starts, problem = excluded.problem, updated_at = excluded.updated_at")
      .run(noteId, figureId, starts, problem, timestamp(this.clock()));
  }

  /**
   * The figures to draw, in the notes' order: those asked for and not drawn, and those the learner asked to have drawn again.
   * None that failed (those wait for Draw again), and none whose line a later change took out of its note's text.
   */
  private waiting(): Waiting[] {
    const rows = this.deps.db.prepare("SELECT note_id, figure_id, problem, redo FROM figure_work WHERE problem IS NOT NULL OR redo IS NOT NULL").all() as Pick<WorkRow, "note_id" | "figure_id" | "problem" | "redo">[];
    const failed = new Set(rows.filter((r) => r.problem !== null).map((r) => `${r.note_id}/${r.figure_id}`));
    const redo = new Map(rows.filter((r) => r.problem === null && r.redo !== null).map((r) => [`${r.note_id}/${r.figure_id}`, r.redo as string]));
    const out: Waiting[] = [];
    for (const noteId of this.deps.notes.idsWithFigures()) {
      const note = this.deps.notes.read(noteId);
      if (note === null) continue;
      const marked = new Set(figureMarks(note.body).map((m) => m.id));
      for (const figure of this.deps.notes.figuresOf(noteId)?.figures ?? []) {
        const key = `${noteId}/${figure.id}`;
        if (!marked.has(figure.id) || failed.has(key)) continue;
        const again = redo.get(key);
        if (again === undefined && this.deps.notes.figureSvg(noteId, figure.id) !== null) continue;
        out.push({ noteId, figure, redo: again ?? null });
      }
    }
    return out;
  }

  /** Whether the app has seen the drawing tools in Docker, kept across restarts: only then is a stopped Docker started for a figure. */
  private toolsKnown(): boolean {
    const row = this.deps.db.prepare("SELECT value FROM app_options WHERE name = 'figure_tools'").get() as { value: string } | undefined;
    return row?.value === this.deps.toolsReference;
  }

  private rememberTools(there: boolean): void {
    if (there) this.deps.db.prepare("INSERT INTO app_options (name, value) VALUES ('figure_tools', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(this.deps.toolsReference);
    else this.deps.db.prepare("DELETE FROM app_options WHERE name = 'figure_tools'").run();
  }

  private count(): Waiting[] {
    const waiting = this.waiting();
    this.waitingCount = waiting.length;
    return waiting;
  }

  private setNeed(need: FiguresNeed): void {
    if (this.need === need) return;
    this.need = need;
    this.changed();
  }


  private async run(): Promise<void> {
    do {
      this.again = false;
      await this.runOnce();
    } while (this.again && !this.stopped);
  }

  private async runOnce(): Promise<void> {
    const before = this.waitingCount;
    if (this.count().length === 0) {
      if (this.need === null && before !== 0) this.changed();
      this.setNeed(null);
      return;
    }
    // While the tools are being fetched, drawing waits for them.
    if (this.getting !== null) return;
    const known = this.toolsKnown();
    const byUser = this.byUser;
    this.byUser = false;
    const docker = known || byUser ? await this.deps.docker.start(byUser) : await this.deps.docker.look();
    if (docker.cli === null) {
      // Docker stopped and the tools never seen: the tools are what is asked for, and the yes to them starts Docker.
      this.setNeed(docker.kind === "missing" ? "docker-missing" : known ? "docker-stopped" : "tools");
      return;
    }
    if (!(await this.deps.toolsPresent(docker.cli))) {
      this.rememberTools(false);
      this.setNeed("tools");
      return;
    }
    if (!known) this.rememberTools(true);
    this.setNeed(null);
    this.changed();
    /** Set when drawing must wait: until when, or null when something else brings it back (the tools, Docker). */
    let hold: { until: number | null } | null = null;
    const next = (): Waiting | undefined => (hold !== null || this.stopped ? undefined : this.waiting().find((w) => !this.drawing.has(`${w.noteId}/${w.figure.id}`)));
    const worker = async (): Promise<void> => {
      for (let job = next(); job !== undefined; job = next()) {
        const key = `${job.noteId}/${job.figure.id}`;
        this.drawing.add(key);
        try {
          const held = await this.drawOne(job);
          if (held !== null) hold = held;
        } catch (e) {
          // A bug or a full disk: the figure is kept as failed with the reason, and drawing goes on.
          const reason = e instanceof Error ? e.message : String(e);
          this.setWork(job.noteId, job.figure.id, this.work(job.noteId, job.figure.id)?.starts ?? 1, `Drawing stopped by a program error: ${reason}`);
          logEvent(this.deps.db, "figure_error", { note: job.noteId, figure: job.figure.id, reason }, this.clock);
        } finally {
          this.drawing.delete(key);
          this.count();
          this.changed();
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, () => worker()));
    this.armWake(hold);
  }

  private armWake(hold: { until: number | null } | null): void {
    this.wake?.cancel();
    this.wake = null;
    if (hold === null || hold.until === null || this.stopped) return;
    const run = (): void => this.kick();
    const ms = Math.max(1000, hold.until - this.clock().getTime());
    this.wake =
      this.deps.schedule?.(run, ms) ??
      ((): { cancel(): void } => {
        const timer = setTimeout(run, ms);
        timer.unref();
        return { cancel: () => clearTimeout(timer) };
      })();
  }

  /** Draws one figure and keeps the result. Returns a hold when drawing must wait, null when it may go on. */
  private async drawOne(job: Waiting): Promise<{ until: number | null } | null> {
    const { db, notes, usage } = this.deps;
    const { noteId, figure } = job;
    if (usage !== undefined) {
      const stop = await usage.stopFor(resolveSetting(db, FIGURE_JOB).model);
      if (stop !== null) return { until: Date.parse(stop.until) };
    }
    const note = notes.read(noteId);
    if (note === null) return null;
    const starts = (this.work(noteId, figure.id)?.starts ?? 0) + 1;
    // A figure drawn again starts from the drawing in view. Without that drawing it is drawn as a new one.
    const inView = job.redo === null || figure.drawn === undefined ? null : notes.figureSvg(noteId, figure.id);
    const again = inView === null || figure.drawn === undefined ? null : { tikz: figure.drawn.tikz, svg: inView, words: job.redo ?? "" };
    const asks = figure.asks ?? [];
    const result = await drawFigure(
      { call: { ...this.deps.call, db, clock: this.clock, ...(usage === undefined ? {} : { usage }) }, compiler: this.deps.compiler },
      { title: note.title, text: note.body, claims: notes.claimsOf(noteId)?.claims ?? [] },
      figure,
      { courseWords: this.courseWords(subjectOf(noteId)), asks, ...(again === null ? {} : { again }) },
    );
    if (result.ok) {
      const newAsk = again?.words.trim() ?? "";
      await notes.saveFigure(noteId, figure.id, { tikz: result.tikz, by: result.author.model, effort: result.author.effort, at: result.author.at }, result.svg, newAsk === "" ? asks : [...asks, newAsk]);
      db.prepare("DELETE FROM figure_work WHERE note_id = ? AND figure_id = ?").run(noteId, figure.id);
      logEvent(db, "figure_drawn", { note: noteId, figure: figure.id, mended: result.mended, ...(again === null ? {} : { again: true }) }, this.clock);
      this.deps.onFigureSaved?.(noteId);
      return null;
    }
    // The tools went away under the drawing: the next run says what is needed.
    if (result.kind === "unavailable") {
      this.again = true;
      return { until: null };
    }
    if (result.kind === "outage") {
      const resets = result.outage?.resetsAt === undefined ? Number.NaN : Date.parse(result.outage.resetsAt);
      const now = this.clock().getTime();
      // A copy of the app with its model calls switched off draws nothing and does not come back to try.
      return { until: result.outage?.switchedOff === true ? null : Number.isNaN(resets) || resets <= now ? now + OUTAGE_WAIT_MS : resets };
    }
    if (result.kind === "passing" && starts < AUTOMATIC_STARTS) {
      this.setWork(noteId, figure.id, starts, null);
      return null;
    }
    this.setWork(noteId, figure.id, starts, result.text);
    logEvent(db, "figure_failed", { note: noteId, figure: figure.id, reason: result.text }, this.clock);
    return null;
  }
}
