// The lines of a terminal box (renderer/Terminal.tsx): what a long piece of work on this computer printed, one line under the other,
// as a terminal shows it (the user, 2026-12-14). Shared by the main process, which keeps the lines, and the window, which draws them.

/**
 * How a line is drawn:
 * "step": the app's own line when a stage of the work starts ("Downloading python:3.13-slim");
 * "out": a line the tool printed;
 * "ok": the work is done; "fail": the work stopped, with why.
 */
export type TermTone = "step" | "out" | "ok" | "fail";

export interface TermLine {
  /** When the line came: ISO 8601, in UTC. */
  at: string;
  text: string;
  tone: TermTone;
}
