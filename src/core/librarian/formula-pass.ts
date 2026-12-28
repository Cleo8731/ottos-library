// The formula pass (the user, 2026-12-07; src/shared/formula-pass.ts has the shape the window sees). Notes written before the note
// writer wrote maths in LaTeX show their maths as plain text: "E(Rj) = RF + βj × [E(RM) − RF]" in a sentence, or formula lines in a
// plain-text code block. The pass rewrites only the maths of each such note as formulas between dollar signs, which the reader draws.
//
// How it runs, once the user says yes on the Library's card:
// - A backup first. If it fails, nothing is changed.
// - One model call per note, on the job "formula_writer" (its model and effort from Settings, Opus 5.5 at high effort by default), three
//   notes at a time as the note writer's queue runs. Each call is given the note's text and gives it back with the maths rewritten.
// - Code checks the answer before anything is saved (formula-checks.ts): only the maths changed (the same words, numbers, money,
//   anchors, links, bold labels, headings, list items and code), and every formula draws in KaTeX. A refused answer goes back to the
//   model once with the problems listed; if the second is refused too, the note is kept as it was and the card names it.
// - A rewritten note is saved through the notes store: one git commit, with a revision entry that says its meaning did not change.
//   The claims file is not touched: a claim is found from its anchor each time a note is read (claim-view.ts), and the anchors stay.
// - Background work: the usage stop holds the notes not started yet, and the card offers to go on anyway (the user's press runs past
//   the stop, as Resume now does). A failure that would hit every note (signed out, a usage limit, no connection) stops the run.
// The notes finished (rewritten, or given back unchanged) are kept in the formula_pass table (migration 38), so a note is offered once.
import * as z from "zod/v4";
import { runModelCall, type CallDeps } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import { resolveSetting } from "../calls/settings.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { modelWriter, type NoteStore } from "../notes/store.ts";
import { timestamp } from "../clock.ts";
import { mathParts } from "../../shared/markdown-dollars.ts";
import type { Note } from "../../shared/notes.ts";
import type { FormulaPassPhase, FormulaPassView } from "../../shared/formula-pass.ts";
import { formulaProblems, keptProblems, PLAIN_BLOCKS } from "./formula-checks.ts";

/** The job whose model, effort and time limit the pass uses: its own, "Formula rewriting" in Settings. */
export const FORMULA_JOB = "formula_writer";

/** Notes rewritten at the same time. */
const AT_ONCE = 3;

const SYSTEM = String.raw`You are the formula editor of a personal study app. A note in the learner's Library writes its maths as plain text, such as E(Rj) = RF + βj × [E(RM) − RF], or as lines of a plain-text code block. The app's reader draws maths written in LaTeX between dollar signs as formulas. You rewrite only the maths of one note in LaTeX; everything else stays exactly as it is.

What becomes a formula:
- A formula, an equation, a symbol with a subscript, or a worked calculation inside a sentence becomes an inline formula between single dollar signs: $E(R_j) = R_F + \beta_j \times [E(R_M) - R_F]$, $3.5 + 1.25 \times (8 - 3.5) = 9.125\%$. A symbol on its own in a sentence (RF, βj, t, n) becomes an inline formula too ($R_F$, $\beta_j$, $t$, $n$).
- A code block that holds formulas rather than code (usually marked text) becomes display maths: $$ on a line of its own, the LaTeX, then $$ on a line of its own. Several lines go in one \begin{aligned} … \end{aligned} block, lined up at their = signs with &, and ended with \\. A label in such a block, such as "Asset return:", goes inside the formula in \text{…}. A line of the block that is not maths stays plain text: an Excel or calculator entry such as =PV(r, t, 0, C_t) stays as it is, in a text code block of its own after the display maths, together with any remark in words on that line. Keep each line of display maths short enough for a narrow column.
- Write each symbol as the note names it, with its subscripts as subscripts: RF is R_F, βj is \beta_j, E(RM) is E(R_M), PV₀ is PV_0, 1.08² is 1.08^2. A name of several letters, such as NPV or WACC, is written \text{NPV}. A word inside a formula goes in \text{…}.
- Inside a formula, write a dollar sign as \$, a thousands comma as {,} and a percent sign as \%: $\$2{,}572.02$, $9.125\%$. Use − as -, × as \times, ÷ as \div, ≈ as \approx, ≤ as \le, ≥ as \ge.

What stays exactly as it is:
- Every word, number, citation anchor (⟦c1⟧ and the like), note link ([term](bf-07)), figure's line (![what the figure shows](figure:f1), kept exactly, its words too), heading, bold label, list item and paragraph, in the same order. Do not reword, add, drop, fix or move anything outside the formulas, even a mistake you notice. A word that is plain language ("the risk-free rate", "times", "plus") stays a word in the sentence.
- Every number keeps its digits: 9.125% becomes 9.125\%, never 9.13\%. A number on its own in a sentence (3 years, 8%) stays plain text unless it is part of a formula or a calculation.
- Money in a sentence that is not part of a formula or a calculation stays plain text with its dollar sign: "A $1,000 bond costs $950."
- An anchor stays right after its sentence's full stop, outside any formula. A full stop or comma that ends a sentence stays outside the formula, right after its closing dollar sign.
- Code in a programming language (python, sql, excel and the like) stays exactly as it is.

Code checks your answer: the same words, numbers, amounts of money, anchors, links, figures' lines, bold labels, headings, list items and code; every word that left a sentence must be inside a formula; and every formula must draw in KaTeX. Give back the whole note text, with the maths rewritten, by calling the output tool. If the note has no maths to rewrite, give it back unchanged.`;

// A maths sign, a raised or lowered digit, or a Greek letter used as a symbol.
const SYMBOL = /[×÷√Σ∑≈≤≥²³ⁿ₀-₉βσμρδλθ]/;
// An equals sign between spaces, with no code on either side of it (CODE_SPAN leaves a backtick where code stood).
const EQUALS = /(?<!`)\s=\s(?!`)/;
// Code inside a sentence, between backticks.
const CODE_SPAN = /(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)/g;

/**
 * Whether a note shows maths as plain text and has no formula yet: the notes the pass is for. A note written with formulas never is.
 * Programs are not maths: code is left out, and in a note that holds a program an equals sign alone says nothing, since its sentences and
 * the output it shows speak of the program's values ("`n` = 3", "total = 7"). Five of the user's 425 notes were offered for that alone,
 * and the model gave each back unchanged (2026-12-27).
 */
export function showsPlainMaths(body: string): boolean {
  const parts = mathParts(body);
  if (parts.formulas.length > 0) return false;
  const isPlain = (info: string): boolean => PLAIN_BLOCKS.has(info.toLowerCase());
  const text = [parts.prose.replace(CODE_SPAN, "`"), ...parts.code.filter((c) => isPlain(c.info)).map((c) => c.text)].join("\n");
  return SYMBOL.test(text) || (parts.code.every((c) => isPlain(c.info)) && EQUALS.test(text));
}

type MathsCheck = { body: string; plain: boolean };
const checks = new WeakMap<NoteStore, Map<string, MathsCheck>>();

/** Only the body determines the maths check. Read membership, completions and the notes themselves afresh. */
function eligibleNotes(db: StudyDb, notes: NoteStore): Note[] {
  const finished = new Set((db.prepare("SELECT note_id FROM formula_pass").all() as { note_id: string }[]).map((r) => r.note_id));
  const previous = checks.get(notes);
  const current = new Map<string, MathsCheck>();
  const result = notes.list().filter(({ id, body }) => {
    if (finished.has(id)) return false;
    const saved = previous?.get(id);
    const check = saved?.body === body ? saved : { body, plain: showsPlainMaths(body) };
    current.set(id, check);
    return check.plain;
  });
  checks.set(notes, current);
  return result;
}

const idOrder = new Intl.Collator("en", { numeric: true });

/** The notes the pass is for, in the order of their ids: plain-text maths, and not finished by an earlier run. */
export function waitingNotes(db: StudyDb, notes: NoteStore): Note[] {
  return eligibleNotes(db, notes).sort((a, b) => idOrder.compare(a.id, b.id));
}

/** The request for one note: its id, title and course, then its text. */
export function formulaPrompt(note: Pick<Note, "id" | "title" | "subject" | "body">): string {
  return [`Rewrite the maths of the note ${note.id}, "${note.title}", in the ${note.subject} course, as formulas. The note's text, between the two lines of dashes:`, "-----", note.body, "-----"].join("\n");
}

const answerSchema = z.object({
  body: prose.min(1).describe("The whole note text, with its maths written as LaTeX formulas and everything else exactly as it was."),
});

/** The output shape for one note: code checks that only the maths changed and that every formula draws. */
export function formulaShape(before: string) {
  return defineShape({
    name: "give_note_text",
    description: "Give the whole note text with its maths written as formulas.",
    schema: answerSchema,
    extraChecks: (answer) => [...keptProblems(before, answer.body.trim()), ...formulaProblems(answer.body.trim())],
  });
}

/** A call failure that would hit every other note too, so the run stops: anything but a refused or declined answer, a timeout or an error. */
const stopsTheRun = (outcome: string): boolean => outcome !== "refused_shape" && outcome !== "declined" && outcome !== "timeout" && outcome !== "error";

export interface FormulaPassDeps {
  db: StudyDb;
  notes: NoteStore;
  /** The call layer's dependencies (a test passes a fake model); `db` and `usage` are taken from these deps. */
  call?: Omit<CallDeps, "db" | "usage">;
  usage?: PlanUsage;
  /** Takes a backup and says whether it worked; the pass changes nothing when it did not. */
  backup: () => Promise<{ ok: boolean; error: string | null }>;
  /** Told every change of the view, and when a note was saved. */
  onChange?: (view: FormulaPassView) => void;
  onNoteSaved?: () => void;
}

export class FormulaPass {
  private phase: FormulaPassPhase = "offer";
  private dismissed = false;
  private total = 0;
  private rewritten = 0;
  private unchanged = 0;
  private kept: FormulaPassView["kept"] = [];
  private problem: string | null = null;
  /** The notes of this run not started yet. */
  private queue: Note[] = [];
  /** True once the user chose to go on past the usage stop, for the rest of this run. */
  private pastStop = false;
  private running: Promise<void> | null = null;
  private stopped = false;

  private readonly deps: FormulaPassDeps;

  constructor(deps: FormulaPassDeps) {
    this.deps = deps;
  }

  view(): FormulaPassView {
    const { model, effort } = resolveSetting(this.deps.db, FORMULA_JOB);
    const active = this.phase === "backing-up" || this.phase === "running";
    const waiting = active || this.phase === "held" ? this.queue.length : eligibleNotes(this.deps.db, this.deps.notes).length;
    // Before a run, the card shows only while notes wait; after one, it stays until it is closed.
    let phase = this.phase;
    if (phase === "offer" && waiting === 0) phase = "none";
    if (this.dismissed && !active) phase = "none";
    return { phase, waiting, total: this.total, rewritten: this.rewritten, unchanged: this.unchanged, kept: this.kept, problem: this.problem, model, effort };
  }

  /** The card's Rewrite the math, or Go on anyway while held. Does nothing while a run is under way. */
  start(): FormulaPassView {
    if (this.running !== null) return this.view();
    this.dismissed = false;
    if (this.phase === "held") {
      this.pastStop = true;
      this.phase = "running";
      this.problem = null;
    } else {
      this.queue = waitingNotes(this.deps.db, this.deps.notes);
      this.total = this.queue.length;
      this.rewritten = 0;
      this.unchanged = 0;
      this.kept = [];
      this.problem = null;
      this.pastStop = false;
      this.phase = "backing-up";
    }
    this.running = this.run().finally(() => {
      this.running = null;
      this.changed();
    });
    this.changed();
    return this.view();
  }

  /** Not now, or the card closed after a run. */
  dismiss(): FormulaPassView {
    this.dismissed = true;
    this.changed();
    return this.view();
  }

  /** Waits for the run under way, if there is one. */
  idle(): Promise<void> {
    return this.running ?? Promise.resolve();
  }

  /** Lets the calls under way finish and starts no other; the app is closing. */
  stop(): Promise<void> {
    this.stopped = true;
    return this.running ?? Promise.resolve();
  }

  private changed(): void {
    this.deps.onChange?.(this.view());
  }

  private async run(): Promise<void> {
    if (this.phase === "backing-up") {
      const backup = await this.deps.backup().catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
      if (!backup.ok) {
        this.halt("stopped", `The backup before the pass failed, so no note was changed: ${backup.error ?? "no reason was given"}.`);
        return;
      }
      logEvent(this.deps.db, "formula_pass_started", { notes: this.total });
      this.phase = "running";
      this.changed();
    }
    await Promise.all(Array.from({ length: AT_ONCE }, () => this.worker()));
    if (this.phase === "running") {
      this.phase = "done";
      logEvent(this.deps.db, "formula_pass_done", { rewritten: this.rewritten, unchanged: this.unchanged, kept: this.kept.map((k) => k.id) });
    }
  }

  private halt(phase: "held" | "stopped", problem: string): void {
    if (this.phase !== "running" && this.phase !== "backing-up") return;
    this.phase = phase;
    this.problem = problem;
    logEvent(this.deps.db, phase === "held" ? "formula_pass_held" : "formula_pass_stopped", { problem, left: this.queue.length });
    this.changed();
  }

  private async worker(): Promise<void> {
    const { db, usage } = this.deps;
    while (!this.stopped && this.phase === "running") {
      // The usage stop of background work: no new note starts while a window is at or over the user's percent.
      if (!this.pastStop && usage !== undefined) {
        const stop = await usage.stopFor(resolveSetting(db, FORMULA_JOB).model);
        if (stop !== null) {
          this.halt("held", `${usage.describe(stop, "lesson")} The notes not started yet wait; Go on anyway rewrites them now.`);
          return;
        }
      }
      if (this.phase !== "running") return;
      const note = this.queue.shift();
      if (note === undefined) return;
      try {
        await this.rewrite(note);
      } catch (e) {
        // The app closing under a call ends here quietly; any other error keeps that note as it was and the run goes on.
        if (this.stopped) return;
        this.keep(note, `of an error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  private async rewrite(note: Note): Promise<void> {
    const { db, notes, usage } = this.deps;
    const result = await runModelCall(
      { ...this.deps.call, db, ...(usage === undefined ? {} : { usage }) },
      { job: FORMULA_JOB, system: SYSTEM, prompt: formulaPrompt(note), shape: formulaShape(note.body) },
    );
    if (!result.ok) {
      if (stopsTheRun(result.outcome)) {
        // The note goes back at the front of the queue: the run is not over for it.
        this.queue.unshift(note);
        this.halt("stopped", result.reason);
        return;
      }
      this.keep(note, result.outcome === "refused_shape" ? "its rewrite did not pass the checks twice" : result.reason);
      return;
    }
    // A note changed meanwhile (the user, or the app) is left alone: the rewrite was made from the text before the change.
    const now = notes.read(note.id);
    if (now === null || now.body !== note.body) {
      this.keep(note, "it changed while the pass ran");
      return;
    }
    const body = result.value.body.trim();
    if (body === note.body.trim()) {
      this.finish(note.id, "unchanged");
      this.unchanged += 1;
      this.changed();
      return;
    }
    const { author: _author, revised: _revised, ...fields } = now;
    try {
      await notes.write({
        draft: { ...fields, body },
        by: modelWriter(result.author),
        what: `Write the maths of ${note.id} as formulas`,
        why: "The note showed its maths as plain text; the formula pass wrote it in LaTeX, with every word, number, citation and link kept.",
        meaningChanged: false,
      });
    } catch (e) {
      this.keep(note, `it could not be saved: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    this.finish(note.id, "rewritten");
    this.rewritten += 1;
    this.deps.onNoteSaved?.();
    this.changed();
  }

  private finish(id: string, outcome: "rewritten" | "unchanged"): void {
    this.deps.db.prepare("INSERT OR REPLACE INTO formula_pass (note_id, outcome, at) VALUES (?, ?, ?)").run(id, outcome, timestamp(new Date()));
  }

  private keep(note: Note, reason: string): void {
    this.kept = [...this.kept, { id: note.id, title: note.title, reason }];
    logEvent(this.deps.db, "formula_pass_kept", { id: note.id, reason });
    this.changed();
  }
}
