// The "Written by Opus 5.5 · 2 Dec 2026" line that sits under the title of every text a model wrote
// (the design vision's fixed rule: model names stay visible). The core works out a `Byline` from what
// the app recorded when the text was written; the window turns it into the line with `bylineText`.
// The line never names a model the app did not record: with no record, it shows only the day, or nothing.
import type { NoteAuthor } from "./notes.ts";
import { nameFromModelId } from "./settings.ts";

/** The names Settings > Models shows for the models the app lists (src/core/calls/models.ts keeps the same names; a test compares them). */
export const MODEL_NAMES: Readonly<Record<string, string>> = {
  "claude-fable-5-2": "Fable 5.2",
  "claude-opus-5-5": "Opus 5.5",
  "claude-sonnet-5-5": "Sonnet 5.5",
  "claude-haiku-5-5": "Haiku 5.5",
  "gpt-6.2-sol": "GPT-6.2-Sol",
  "gpt-6.2-astra": "GPT-6.2-Astra",
  "gpt-6.1-terra": "GPT-6.1 Terra",
  "gpt-6.1-sol": "GPT-6.1-Sol",
  "gpt-6-astra": "GPT-6-Astra",
  "gpt-6-sol": "GPT-6-Sol",
  "gpt-6-luna": "GPT-6-Luna",
  "gpt-5.6-sol": "GPT-5.6-Sol",
  "gpt-5.6-terra": "GPT-5.6-Terra",
  "gpt-5.6-luna": "GPT-5.6-Luna",
};

/**
 * The name for a model id. A model the app does not list is named from its id where its maker's ids follow one pattern ("Opus 4.8"
 * for "claude-opus-4-8"), since the menus offer every model a sign-in offers; any other keeps its id, which is what was recorded.
 */
export function modelName(id: string): string {
  return MODEL_NAMES[id] ?? nameFromModelId(id) ?? id;
}

/** Who wrote a text, as far as the app recorded it. */
export type Byline =
  /** A model wrote it; `model` is its id and `at` the time it was written (ISO 8601, UTC), when known. */
  | { by: "model"; model: string; at: string | null }
  /** The user wrote it. */
  | { by: "user"; at: string | null }
  /** The text is the user's own material, not written by the app (a reference solution taken from a practice file). */
  | { by: "source" }
  /** No writer was recorded; `at` is the day the text was kept, when that is known. */
  | { by: "unknown"; at: string | null };

/** The byline for text a model wrote, from the authorial tag stored with it (R14); `writtenAt` is the row's own time, used when the tag has none. */
export function modelByline(tag: { model?: unknown; at?: unknown } | null | undefined, writtenAt: string | null): Byline {
  const at = typeof tag?.at === "string" && tag.at !== "" ? tag.at : writtenAt;
  return typeof tag?.model === "string" && tag.model !== "" ? { by: "model", model: tag.model, at } : { by: "unknown", at };
}

/** The byline from a stored authorial tag in its JSON form; a tag that cannot be read counts as no record. */
export function bylineFromJson(json: string | null, writtenAt: string | null): Byline {
  if (json === null) return modelByline(null, writtenAt);
  try {
    return modelByline(JSON.parse(json) as { model?: unknown; at?: unknown } | null, writtenAt);
  } catch {
    return modelByline(null, writtenAt);
  }
}

/** The byline of a note, from the author its file records: a model's id, or "the user". */
export function noteByline(author: NoteAuthor): Byline {
  return author.by === "the user" ? { by: "user", at: author.at } : { by: "model", model: author.by, at: author.at };
}

/** A day as the window shows it, such as "2 Dec 2026"; the text itself when it is not a date. */
export function bylineDay(iso: string, locale?: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}

/** The line to show, or null when there is nothing true to say. */
export function bylineText(byline: Byline, locale?: string): string | null {
  const day = byline.by === "source" || byline.at === null ? null : bylineDay(byline.at, locale);
  switch (byline.by) {
    case "model":
      return `Written by ${modelName(byline.model)}${day === null ? "" : ` · ${day}`}`;
    case "user":
      return `Written by you${day === null ? "" : ` · ${day}`}`;
    case "source":
      return "The reference is the source's own.";
    case "unknown":
      return day === null ? null : `Written on ${day}`;
  }
}
