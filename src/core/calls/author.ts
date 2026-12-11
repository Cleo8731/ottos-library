// The authorial tag (R14): every text a model writes that the app keeps is stored with
// the model id, the effort and the time. The first writer never changes; a later change
// adds its own entry.
import { systemClock, timestamp, type Clock } from "../clock.ts";

export interface AuthorTag {
  model: string;
  effort: string;
  /** When the text was written, ISO 8601 in UTC. */
  at: string;
}

/** The tag for text written by the model a call ran on, stamped now. */
export function authorTag(setting: { model: string; effort: string }, clock: Clock = systemClock): AuthorTag {
  return { model: setting.model, effort: setting.effort, at: timestamp(clock()) };
}
