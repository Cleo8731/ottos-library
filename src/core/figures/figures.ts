// The figures of the app's texts: which wait to be drawn, the drawing of them in the background, and what a page shows of
// each. A note's writer asks for a figure (librarian/writer.ts); the note is saved with the request, and this service draws
// the figure afterwards, so a note can be read while its figure is missing. A lesson's figures are drawn the same way, after
// the lesson is kept. A Review question and a Practice problem cannot be done without their figures, so theirs are drawn
// before the text is kept (`drawNow`), and their writers ask for one only while a figure can be drawn (`ready`).
//
// A text is named by its key (shared/figures.ts): a note's id, or "lesson:12", "question:40", "item:7". A note's figures are
// files beside the note; the others are rows (kept.ts).
//
// A figure waits when its text names it and it has no drawing. Drawing needs Docker running and the
// drawing tools in it (tools.ts): while either is missing, figures wait and the view says what they wait on. The app starts a
// stopped Docker Desktop for a figure only once it has seen the drawing tools in Docker; before that, the user's yes to the
// tools starts it. Eight figures are drawn at a time. Drawing is background work: the usage stop holds it, and an outage of the provider holds it until the
// provider's own time or ten minutes. A drawing that fails in a passing way (a dropped connection) is started once more; any
// other failure is kept with its reason, and the reader offers Draw again.
//
// A drawn figure can be drawn again at the learner's ask, with their words on what should change. It then waits like a figure
// that has no drawing, and the drawing in view stays until the new one is saved. A course's own words for all its figures are
// kept here too; the figure writer reads them with each request of that course's texts.
import type { NotationPicture } from "../notations/draw.ts";
import type { NotationName } from "../../shared/notations.ts";
import type { CallDeps } from "../calls/call.ts";
import { programErrorText } from "../calls/failure.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { resolveSetting } from "../calls/settings.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { DockerCli } from "../containers/docker.ts";
import type { Progress } from "../containers/downloads.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { lensesOf } from "../librarian/lenses.ts";
import type { NoteStore } from "../notes/store.ts";
import { figureMarks, noteFigureName, noteFigureOf, type FigureAsk, type FigureDrawing, type FigureView, type FiguresNeed, type FiguresView, type NoteFigure, type NoteFigureOffer, type ToolsProgress } from "../../shared/figures.ts";
import { NOTE_ID_PATTERN } from "../../shared/notes.ts";
import type { PartSet } from "../../shared/part-sets.ts";
import { growPartSet, makePartSet, type GrowResult, type MakeResult } from "../parts/make.ts";
import { keepGrowth, keepPartSet, keptPartSet, nameKey, partSetNamed, partSetSource, type PartSetRequest } from "../parts/store.ts";
import type { FigureCompiler } from "./compile.ts";
import { FIGURE_JOB, drawFigure, type DrawResult, type EarlierFigure, type FigureContext } from "./draw.ts";
import { keepText, keptFigures, keptOwnersToDraw, keptSvg, keptText, saveKeptDrawing, type KeptText, type NewKeptFigure } from "./kept.ts";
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
  /** What draws a typed notation in the same drawing tools (core/notations/draw.ts); without it nothing typed is drawn. */
  notations?: { draw(kind: NotationName, text: string): Promise<NotationPicture> };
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
  owner: string;
  figure_id: string;
  starts: number;
  problem: string | null;
  /** The learner's words when a drawn figure is to be drawn again ("" when they gave none); null for a figure with no drawing. */
  redo: string | null;
}

interface Waiting {
  /** The key of the text the figure is of. */
  owner: string;
  figure: NoteFigure;
  /** Set for a drawn figure that is to be drawn again: the learner's words. */
  redo: string | null;
}

/** A note's id keeps its first course's prefix even after another course adopts it. Only a sole holder
 * directs a note's figures. General Library notes stay general even when only one plan holds them. */
function noteCourse(db: StudyDb, noteId: string): string {
  if (noteId.startsWith("lib-")) return "";
  const lenses = lensesOf(db, noteId);
  if (lenses.length > 1) return "";
  return lenses[0]?.subject ?? noteId.slice(0, noteId.indexOf("-"));
}

/** How the log names the text a figure is of: a note by its id, as before; any other text by its key. */
const named = (owner: string): { note: string } | { of: string } => (NOTE_ID_PATTERN.test(owner) ? { note: owner } : { of: owner });

/** A note's figures are files beside the note; any other text's are rows. */
const isNote = (owner: string): boolean => NOTE_ID_PATTERN.test(owner);

/**
 * What the writers of lessons, questions and problems need of the figures: whether one can be drawn, which drawn figures of
 * the notes they may show unchanged, and the keeping and drawing of what they ask for. `Figures` is the one made for the app.
 */
export interface TextFigures {
  /** Whether a figure can be drawn now: Docker runs and the drawing tools are in it. */
  ready(): Promise<boolean>;
  /** The drawn figures of these notes, which a writer may show unchanged. */
  offers(noteIds: readonly string[]): NoteFigureOffer[];
  /** A writer's asks as figures to keep, in the order of their marks: a note's figure shown unchanged comes with its drawing. */
  resolve(asks: readonly FigureAsk[], marks: readonly { id: string; shows: string }[]): NewKeptFigure[];
  /** Draws the figures that have no drawing, now, for a text that is not kept yet. Null when one could not be drawn. */
  drawNow(text: KeptText, figures: readonly NewKeptFigure[]): Promise<NewKeptFigure[] | null>;
  /** Keeps a text's figures under its key; those without a drawing are drawn in the background. */
  keep(owner: string, text: KeptText, figures: readonly NewKeptFigure[]): void;
  /**
   * The set of parts for a kind of drawing (core/parts): the kept set of that name and kind, else one made now. `wanted` names parts a problem
   * needs: a kept set that lacks some grows by them first. Null when there is no set and none can be made now.
   */
  partSet?(request: PartSetRequest, wanted?: readonly string[]): Promise<PartSet | null>;
  /** A drawing typed in a notation, drawn in the drawing tools (core/notations/draw.ts). */
  drawNotation?(kind: NotationName, text: string): Promise<NotationPicture>;
}

export class Figures implements TextFigures {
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
  /** Figures a worker has taken, as `note/figure`, so that no other takes them. */
  private readonly drawing = new Set<string>();
  /** Of those, the ones whose drawing has begun: a worker may take a figure and find that the usage stop holds it. */
  private readonly begun = new Set<string>();
  /** Failed drawings the user asked for. Only those drawings may pass the usage stop. */
  private readonly retries = new Set<string>();
  /** Sets of parts being made now, by the key of their kind, so two problems that name one kind wait for one making. */
  private readonly makingParts = new Map<string, Promise<PartSet | null>>();
  /** Sets of parts growing now, by their id: one growth at a time for a set, so two never add a part of the same id. */
  private readonly growingParts = new Map<string, Promise<PartSet>>();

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

  /** A text's figures as its page shows them, in the order of their marks. */
  figuresOf(owner: string): FigureView[] {
    return this.figuresIn(owner).map((figure) => {
      const svg = this.svgOf(owner, figure.id);
      const work = this.work(owner, figure.id);
      if (svg !== null) {
        const drawn: FigureView = { id: figure.id, shows: figure.shows, state: "drawn", svg };
        if (work === null || work.redo === null) return drawn;
        return { ...drawn, again: work.problem === null ? { state: "drawing" } : { state: "failed", problem: work.problem, words: work.redo } };
      }
      const problem = work?.problem ?? null;
      if (problem !== null) return { id: figure.id, shows: figure.shows, state: "failed", problem };
      return { id: figure.id, shows: figure.shows, state: this.begun.has(`${owner}/${figure.id}`) ? "drawing" : "waiting" };
    });
  }

  // ---- What the user can do --------------------------------------------------------------

  /** Starts a failed figure over (the reader's Draw again). */
  drawAgain(owner: string, figureId: string): void {
    this.retryFigures(owner, [figureId]);
  }

  drawFailed(owner: string): void {
    this.retryFigures(owner, this.figuresOf(owner).filter((f) => f.state === "failed").map((f) => f.id));
  }

  private retryFigures(owner: string, ids: string[]): void {
    if (!ids.length) return;
    const clear = this.deps.db.prepare("DELETE FROM figure_work WHERE owner = ? AND figure_id = ?");
    for (const id of ids) {
      clear.run(owner, id);
      this.retries.add(`${owner}/${id}`);
    }
    this.count();
    this.changed();
    this.kick();
  }

  /** Has a drawn figure drawn again (the reader's box on a figure). `words` say what should change; they may be empty. */
  redraw(owner: string, figureId: string, words: string): void {
    if (this.svgOf(owner, figureId) === null) return this.drawAgain(owner, figureId);
    this.deps.db
      .prepare("INSERT INTO figure_work (owner, figure_id, starts, problem, redo, updated_at) VALUES (?, ?, 0, NULL, ?, ?) ON CONFLICT (owner, figure_id) DO UPDATE SET starts = 0, problem = NULL, redo = excluded.redo, updated_at = excluded.updated_at")
      .run(owner, figureId, words.trim(), timestamp(this.clock()));
    this.count();
    this.changed();
    this.kick();
  }

  /** Keeps the drawing in view after a new drawing of it failed: the failure is forgotten. A redraw that still waits is left alone. */
  keepInView(owner: string, figureId: string): void {
    this.deps.db.prepare("DELETE FROM figure_work WHERE owner = ? AND figure_id = ? AND redo IS NOT NULL AND problem IS NOT NULL").run(owner, figureId);
    this.changed();
  }

  /** The learner's words for every figure of a course; "" when there are none. */
  courseWords(subject: string): string {
    if (subject === "" || subject === "lib") return "";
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
        this.toolsProblem = docker.kind === "missing" ? "Docker Desktop is not installed." : "Docker Desktop did not start. Open it from the Start menu, then try again.";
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

  private work(owner: string, figureId: string): WorkRow | null {
    return (this.deps.db.prepare("SELECT owner, figure_id, starts, problem, redo FROM figure_work WHERE owner = ? AND figure_id = ?").get(owner, figureId) as WorkRow | undefined) ?? null;
  }

  private setWork(owner: string, figureId: string, starts: number, problem: string | null): void {
    this.deps.db
      .prepare("INSERT INTO figure_work (owner, figure_id, starts, problem, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (owner, figure_id) DO UPDATE SET starts = excluded.starts, problem = excluded.problem, updated_at = excluded.updated_at")
      .run(owner, figureId, starts, problem, timestamp(this.clock()));
  }

  // ---- Where a text's figures are kept ---------------------------------------------------

  private figuresIn(owner: string): NoteFigure[] {
    return isNote(owner) ? (this.deps.notes.figuresOf(owner)?.figures ?? []) : keptFigures(this.deps.db, owner);
  }

  private svgOf(owner: string, figureId: string): string | null {
    return isNote(owner) ? this.deps.notes.figureSvg(owner, figureId) : keptSvg(this.deps.db, owner, figureId);
  }

  /** The text a figure belongs to as the figure writer reads it, with its course's code; null when the text is gone. */
  private textOf(owner: string): { ctx: FigureContext; subject: string } | null {
    if (isNote(owner)) {
      const note = this.deps.notes.read(owner);
      return note === null ? null : { ctx: { title: note.title, text: note.body, claims: this.deps.notes.claimsOf(owner)?.claims ?? [] }, subject: noteCourse(this.deps.db, owner) };
    }
    const kept = keptText(this.deps.db, owner);
    return kept === null ? null : { ctx: { title: kept.title, text: kept.text, claims: [], about: kept.about }, subject: kept.subject };
  }

  private async saveDrawing(owner: string, figureId: string, drawing: FigureDrawing, svg: string, asks: readonly string[]): Promise<void> {
    if (isNote(owner)) {
      await this.deps.notes.saveFigure(owner, figureId, drawing, svg, asks);
      this.deps.onFigureSaved?.(owner);
    } else saveKeptDrawing(this.deps.db, owner, figureId, drawing, svg, asks);
  }

  // ---- Figures of lessons, questions and problems -----------------------------------------

  /**
   * Whether a figure can be drawn now. As before a figure is drawn in the background, a stopped Docker Desktop is started
   * only once the app has seen the drawing tools in Docker.
   */
  async ready(): Promise<boolean> {
    if (this.getting !== null || this.stopped) return false;
    const docker = this.toolsKnown() ? await this.deps.docker.start(false) : await this.deps.docker.look();
    return docker.cli !== null && (await this.deps.toolsPresent(docker.cli));
  }

  offers(noteIds: readonly string[]): NoteFigureOffer[] {
    return noteIds.flatMap((note) =>
      (this.deps.notes.figuresOf(note)?.figures ?? []).flatMap((f) =>
        f.drawn === undefined || this.deps.notes.figureSvg(note, f.id) === null ? [] : [{ name: noteFigureName(note, f.id), shows: f.shows, notice: f.notice, tikz: f.drawn.tikz }],
      ),
    );
  }

  resolve(asks: readonly FigureAsk[], marks: readonly { id: string; shows: string }[]): NewKeptFigure[] {
    return marks.flatMap((mark): NewKeptFigure[] => {
      const from = noteFigureOf(mark.id);
      if (from !== null) {
        const theirs = this.deps.notes.figuresOf(from.note)?.figures.find((f) => f.id === from.figure);
        if (theirs === undefined) return [];
        const svg = theirs.drawn === undefined ? null : this.deps.notes.figureSvg(from.note, from.figure);
        // The note's figure, unchanged: its words, its request and its drawing. Without the drawing it is drawn as this text's own.
        const figure: NoteFigure = { id: mark.id, shows: theirs.shows, notice: theirs.notice, claims: [], details: theirs.details, ...(svg === null || theirs.drawn === undefined ? {} : { drawn: theirs.drawn }) };
        return [svg === null ? { figure } : { figure, svg }];
      }
      const ask = asks.find((a) => a.id === mark.id);
      if (ask === undefined) return [];
      const hidden = ask.hidden.trim();
      return [{ figure: { id: mark.id, shows: mark.shows, notice: ask.notice, claims: [], details: ask.details, ...(hidden === "" ? {} : { hidden }) } }];
    });
  }

  async drawNow(text: KeptText, figures: readonly NewKeptFigure[]): Promise<NewKeptFigure[] | null> {
    const { db, usage } = this.deps;
    const ctx: FigureContext = { title: text.title, text: text.text, claims: [], about: text.about };
    const call = { ...this.deps.call, db, clock: this.clock, ...(usage === undefined ? {} : { usage }) };
    const one = async (f: NewKeptFigure, earlier: readonly EarlierFigure[]): Promise<NewKeptFigure | null> => {
      if (f.svg !== undefined) return f;
      let result: DrawResult | undefined;
      // The same count of starts as a figure drawn in the background: once more after a failure that may pass.
      for (let starts = 1; starts <= AUTOMATIC_STARTS; starts++) {
        result = await drawFigure({ call, compiler: this.deps.compiler }, ctx, f.figure, { courseWords: this.courseWords(text.subject), earlier });
        if (result.ok || result.kind !== "passing") break;
      }
      if (result === undefined || !result.ok) {
        logEvent(db, "figure_failed", { of: text.title, figure: f.figure.id, reason: result?.text ?? "It was not started." }, this.clock);
        return null;
      }
      logEvent(db, "figure_drawn", { of: text.title, figure: f.figure.id, mended: result.mended }, this.clock);
      return { figure: { ...f.figure, drawn: { tikz: result.tikz, by: result.author.model, effort: result.author.effort, at: result.author.at } }, svg: result.svg };
    };
    // One after another, in the text's order: each figure is drawn with those before it in view, so that a problem's figure and
    // its solution's show the same thing the same way.
    const drawn: NewKeptFigure[] = [];
    for (const f of figures) {
      const next = await one(f, drawn.flatMap((d) => (d.figure.drawn === undefined ? [] : [{ shows: d.figure.shows, tikz: d.figure.drawn.tikz }])));
      if (next === null) return null;
      drawn.push(next);
    }
    return drawn;
  }

  drawNotation(kind: NotationName, text: string): Promise<NotationPicture> {
    return this.deps.notations?.draw(kind, text) ?? Promise.resolve({ ok: false, problems: ["This copy of the app does not draw typed notations."], unavailable: true });
  }

  partSet(request: PartSetRequest, wanted: readonly string[] = []): Promise<PartSet | null> {
    const kept = partSetNamed(this.deps.db, request);
    if (kept !== null) {
      const growing = this.growingParts.get(kept.id);
      // A set growing now is waited for, and what this problem lacks is asked of the set as it is after.
      if (growing !== undefined) return growing.then(() => this.partSet(request, wanted));
      const lacking = this.lacking(kept, wanted);
      if (lacking.length === 0) return Promise.resolve(kept);
      const growth = this.growParts(kept, request.kind, lacking).finally(() => this.growingParts.delete(kept.id));
      this.growingParts.set(kept.id, growth);
      return growth;
    }
    const key = JSON.stringify([nameKey(request.name), nameKey(request.kind)]);
    const going = this.makingParts.get(key);
    if (going !== undefined) return going.then((made) => (made === null ? null : this.partSet(request, wanted)));
    const making = this.makeParts(request, key, wanted).finally(() => this.makingParts.delete(key));
    this.makingParts.set(key, making);
    return making;
  }

  /**
   * The parts a problem wants that a set has under no name and that were never asked of it before. A part asked for once is not asked
   * again: the maker either added it, said the set holds it under another name, or could not add it, and asking again would only spend
   * the same long call on the same answer.
   */
  private lacking(set: PartSet, wanted: readonly string[]): string[] {
    const has = new Set(set.parts.map((p) => nameKey(p.name)));
    const rows = this.deps.db.prepare("SELECT data FROM events WHERE kind IN ('parts_made', 'parts_grown', 'parts_grow_failed') AND json_extract(data, '$.set') = ?").all(set.id) as { data: string }[];
    for (const row of rows) for (const name of (JSON.parse(row.data) as { asked?: string[] }).asked ?? []) has.add(name);
    const out = new Map<string, string>();
    for (const name of wanted) {
      const key = nameKey(name);
      if (key !== "" && !has.has(key) && !out.has(key)) out.set(key, name.trim());
    }
    return [...out.values()];
  }

  /**
   * Adds parts to a kept set and returns the set as it is after. When they cannot be added the set is returned as it was: the problem is
   * kept with it, and the learner draws what is missing with the pad's own tools. As with making, an addition that failed is not tried
   * again by itself, and tools not ready or a provider out of reach leave the parts to a later problem.
   */
  private async growParts(set: PartSet, kind: string, lacking: readonly string[]): Promise<PartSet> {
    const { db, usage } = this.deps;
    if (!(await this.ready())) return set;
    const call = { ...this.deps.call, db, clock: this.clock, ...(usage === undefined ? {} : { usage }) };
    const asked = lacking.map(nameKey);
    let result: GrowResult | undefined;
    for (let starts = 1; starts <= AUTOMATIC_STARTS; starts++) {
      result = await growPartSet({ call, compiler: this.deps.compiler }, { ...set, kind }, partSetSource(db, set.id), lacking);
      if (result.ok || result.kind !== "passing") break;
    }
    if (result === undefined || !result.ok) {
      if (result?.kind === "failed") logEvent(db, "parts_grow_failed", { set: set.id, asked, reason: result.text }, this.clock);
      else logEvent(db, "parts_grow_waiting", { set: set.id, asked, reason: result?.text ?? "It was not started." }, this.clock);
      return keptPartSet(db, set.id) ?? set;
    }
    const grown = keepGrowth(db, set.id, result.added, result.order, result.source);
    if (grown === null) {
      logEvent(db, "parts_grow_failed", { set: set.id, asked, reason: "The set changed while the parts were being added." }, this.clock);
      return keptPartSet(db, set.id) ?? set;
    }
    logEvent(db, "parts_grown", { set: set.id, asked, added: result.added.map((p) => p.id), parts: grown.parts.length, mended: result.mended }, this.clock);
    return grown;
  }

  /**
   * Makes and keeps a set of parts. A kind whose making failed is not made again by itself: making one is a long call, and the problems
   * that name it are kept without parts. Drawing tools that are not ready, or a provider out of reach, are no failure of the kind, so a
   * later problem tries again.
   */
  private async makeParts(request: PartSetRequest, key: string, wanted: readonly string[]): Promise<PartSet | null> {
    const { db, usage } = this.deps;
    const { kind } = request;
    const failedBefore = db.prepare("SELECT 1 FROM events WHERE kind = 'parts_failed' AND json_extract(data, '$.key') = ? LIMIT 1").get(key) !== undefined;
    if (failedBefore || !(await this.ready())) return null;
    const call = { ...this.deps.call, db, clock: this.clock, ...(usage === undefined ? {} : { usage }) };
    let result: MakeResult | undefined;
    // The same count of starts as a figure: once more after a failure that may pass.
    for (let starts = 1; starts <= AUTOMATIC_STARTS; starts++) {
      result = await makePartSet({ call, compiler: this.deps.compiler }, request, wanted);
      if (result.ok || result.kind !== "passing") break;
    }
    if (result === undefined || !result.ok) {
      if (result?.kind === "failed") logEvent(db, "parts_failed", { kind, key, reason: result.text }, this.clock);
      else logEvent(db, "parts_waiting", { kind, key, reason: result?.text ?? "It was not started." }, this.clock);
      return null;
    }
    const kept = keepPartSet(db, result.set, { by: result.author.model, effort: result.author.effort }, this.clock, result.source);
    // The parts the first problem wanted were asked of the maker with the set, so they count as asked of it.
    logEvent(db, "parts_made", { kind, key, set: kept.id, parts: kept.parts.length, mended: result.mended, asked: wanted.map(nameKey).filter((k) => k !== "") }, this.clock);
    return kept;
  }

  keep(owner: string, text: KeptText, figures: readonly NewKeptFigure[]): void {
    if (figures.length === 0) return;
    keepText(this.deps.db, owner, text, figures, this.clock);
    this.count();
    this.changed();
    this.kick();
  }

  // ---- What waits ------------------------------------------------------------------------

  /**
   * The figures to draw: those asked for and not drawn, and those the learner asked to have drawn again. A lesson's come
   * first, since it is what the learner opens next; then the notes', in the notes' order. None that failed (those wait for
   * Draw again), and none whose line a later change took out of its note's text.
   */
  private waiting(): Waiting[] {
    const rows = this.deps.db.prepare("SELECT owner, figure_id, problem, redo FROM figure_work WHERE problem IS NOT NULL OR redo IS NOT NULL").all() as Pick<WorkRow, "owner" | "figure_id" | "problem" | "redo">[];
    const failed = new Set(rows.filter((r) => r.problem !== null).map((r) => `${r.owner}/${r.figure_id}`));
    const redo = new Map(rows.filter((r) => r.problem === null && r.redo !== null).map((r) => [`${r.owner}/${r.figure_id}`, r.redo as string]));
    const out: Waiting[] = [];
    const again = rows.filter((r) => r.problem === null && r.redo !== null && !isNote(r.owner)).map((r) => r.owner);
    for (const owner of keptOwnersToDraw(this.deps.db, again)) {
      for (const figure of keptFigures(this.deps.db, owner)) {
        const key = `${owner}/${figure.id}`;
        if (failed.has(key)) continue;
        const words = redo.get(key);
        if (words === undefined && figure.drawn !== undefined) continue;
        out.push({ owner, figure, redo: words ?? null });
      }
    }
    for (const noteId of this.deps.notes.idsWithFigures()) {
      const note = this.deps.notes.read(noteId);
      if (note === null) continue;
      const marked = new Set(figureMarks(note.body).map((m) => m.id));
      for (const figure of this.deps.notes.figuresOf(noteId)?.figures ?? []) {
        const key = `${noteId}/${figure.id}`;
        if (!marked.has(figure.id) || failed.has(key)) continue;
        const again = redo.get(key);
        if (again === undefined && this.deps.notes.figureSvg(noteId, figure.id) !== null) continue;
        out.push({ owner: noteId, figure, redo: again ?? null });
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
    // A lesson's figures are drawn one after another, so that each is drawn with the ones before it in view; notes' are not.
    const busy = (owner: string): boolean => !isNote(owner) && [...this.drawing].some((key) => key.startsWith(`${owner}/`));
    const next = (): Waiting | undefined => {
      if (hold !== null || this.stopped) return;
      const waiting = this.waiting();
      // A background job hitting the usage stop holds the queue. Finish the user's requests first.
      const pressed = waiting.filter((w) => this.retries.has(`${w.owner}/${w.figure.id}`));
      return (pressed.length ? pressed : waiting).find((w) => !this.drawing.has(`${w.owner}/${w.figure.id}`) && !busy(w.owner));
    };
    const worker = async (): Promise<void> => {
      for (let job = next(); job !== undefined; job = next()) {
        const key = `${job.owner}/${job.figure.id}`;
        this.drawing.add(key);
        try {
          const held = await this.drawOne(job);
          if (held !== null) hold = held;
        } catch (e) {
          // A bug or a full disk: the figure is kept as failed with the reason, and drawing goes on.
          const reason = e instanceof Error ? e.message : String(e);
          this.setWork(job.owner, job.figure.id, this.work(job.owner, job.figure.id)?.starts ?? 1, programErrorText(e, "Drawing it"));
          logEvent(this.deps.db, "figure_error", { ...named(job.owner), figure: job.figure.id, reason }, this.clock);
        } finally {
          if (this.retries.has(key) && (this.work(job.owner, job.figure.id)?.problem || this.svgOf(job.owner, job.figure.id) !== null)) this.retries.delete(key);
          this.drawing.delete(key);
          this.begun.delete(key);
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
    const { db, usage } = this.deps;
    const { owner, figure } = job;
    if (usage !== undefined && !this.retries.has(`${owner}/${figure.id}`)) {
      const stop = await usage.stopFor(resolveSetting(db, FIGURE_JOB).model);
      if (stop !== null) return { until: Date.parse(stop.until) };
    }
    const text = this.textOf(owner);
    if (text === null) return null;
    const starts = (this.work(owner, figure.id)?.starts ?? 0) + 1;
    // A figure drawn again starts from the drawing in view. Without that drawing it is drawn as a new one.
    const inView = job.redo === null || figure.drawn === undefined ? null : this.svgOf(owner, figure.id);
    const again = inView === null || figure.drawn === undefined ? null : { tikz: figure.drawn.tikz, svg: inView, words: job.redo ?? "" };
    const asks = figure.asks ?? [];
    // The other drawn figures of the same lesson, question or problem, so that this one keeps their names and positions.
    const earlier = isNote(owner) ? [] : keptFigures(db, owner).flatMap((f) => (f.id === figure.id || f.drawn === undefined ? [] : [{ shows: f.shows, tikz: f.drawn.tikz }]));
    this.begun.add(`${owner}/${figure.id}`);
    this.changed();
    const result = await drawFigure(
      { call: { ...this.deps.call, db, clock: this.clock, ...(usage === undefined ? {} : { usage }) }, compiler: this.deps.compiler },
      text.ctx,
      figure,
      { courseWords: this.courseWords(text.subject), asks, earlier, ...(again === null ? {} : { again }) },
    );
    if (result.ok) {
      const newAsk = again?.words.trim() ?? "";
      await this.saveDrawing(owner, figure.id, { tikz: result.tikz, by: result.author.model, effort: result.author.effort, at: result.author.at }, result.svg, newAsk === "" ? asks : [...asks, newAsk]);
      db.prepare("DELETE FROM figure_work WHERE owner = ? AND figure_id = ?").run(owner, figure.id);
      logEvent(db, "figure_drawn", { ...named(owner), figure: figure.id, mended: result.mended, ...(again === null ? {} : { again: true }) }, this.clock);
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
      this.setWork(owner, figure.id, starts, null);
      return null;
    }
    this.setWork(owner, figure.id, starts, result.text);
    logEvent(db, "figure_failed", { ...named(owner), figure: figure.id, reason: result.text }, this.clock);
    return null;
  }
}
