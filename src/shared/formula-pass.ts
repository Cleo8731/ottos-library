// The formula pass (the user, 2026-12-07): notes written before the note writer wrote maths as LaTeX show it as plain text, such as
// "E(Rj) = RF + βj × [E(RM) − RF]". The Library offers a one-time pass that rewrites only the maths of those notes as formulas, one
// model call per note, after a backup. What the window and the main process agree on; both import it.

export type FormulaPassPhase =
  /** No note shows maths as plain text, or the user chose Not now for this run of the app: no card. */
  | "none"
  /** Notes show maths as plain text: the card asks the user. */
  | "offer"
  /** The backup is being taken. */
  | "backing-up"
  | "running"
  /** The usage stop held the rest of the notes; the card offers to go on anyway. */
  | "held"
  /** The run stopped: the backup failed, or a call failed in a way every note would (signed out, a usage limit, no connection). */
  | "stopped"
  | "done";

export interface FormulaPassView {
  phase: FormulaPassPhase;
  /** The notes that show maths as plain text and wait for the pass (offered, or left in this run). */
  waiting: number;
  /** The notes of this run, and how far it has come. */
  total: number;
  rewritten: number;
  /** Notes the model gave back unchanged, because they hold no maths after all. */
  unchanged: number;
  /** Notes kept as they were: the rewrite failed the checks twice, or its call failed. */
  kept: { id: string; title: string; reason: string }[];
  /** Why the run is held or stopped, in plain sentences; null otherwise. */
  problem: string | null;
  /** The model and effort the calls run at: those of the job "Formula rewriting", from Settings. */
  model: string;
  effort: string;
}

export interface FormulaPassApi {
  getFormulaPass(): Promise<FormulaPassView>;
  /** Starts the pass (the card's Rewrite the math), or goes on past the usage stop when the pass is held. */
  startFormulaPass(): Promise<FormulaPassView>;
  /** Not now, or closing the card after a run: no card until the app starts again. */
  dismissFormulaPass(): Promise<FormulaPassView>;
  onFormulaPassChanged(listener: (view: FormulaPassView) => void): () => void;
}

export const FORMULA_PASS_CHANNELS = {
  get: "otto:get-formula-pass",
  start: "otto:start-formula-pass",
  dismiss: "otto:dismiss-formula-pass",
  changed: "otto:formula-pass-changed",
} as const;
