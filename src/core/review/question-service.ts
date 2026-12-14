// Writing one concept's Review question from the study record and keeping it: the pieces of
// this build put together (gather the input, write with the model, check, store). The queue that
// calls this for each due concept, and its triggers, is queue.ts.
import type { SourceName } from "../../shared/claim-marks.ts";
import type { ReviewWriterInput } from "../../shared/review.ts";
import type { CallDeps, CallOutcome } from "../calls/call.ts";
import type { Outage } from "../calls/outage.ts";
import type { Clock } from "../clock.ts";
import { systemClock } from "../clock.ts";
import { logEvent } from "../events.ts";
import { SourceStore } from "../sources/store.ts";
import { noteHash, readSourceText } from "../teach/claims-io.ts";
import { writeReviewQuestion, type SourceAccess } from "./questions.ts";
import { saveReviewQuestion } from "./question-store.ts";
import { gatherWriterInput, type WriterInputDeps, type WriterInputExtras } from "./writer-input.ts";
import { questionFigures } from "../../shared/figures.ts";
import type { TextFigures } from "../figures/figures.ts";

/** The saved sources' text and names, for the passages the key cites. */
export function sourceAccessFor(studyDir: string, input: ReviewWriterInput): SourceAccess {
  const store = new SourceStore(studyDir);
  const sourceNames: Record<string, SourceName> = {};
  const sourceTitles: Record<string, string> = {};
  for (const note of [input.concept, ...input.prerequisites, ...input.linkedFull]) {
    for (const source of note.sources) {
      const record = store.record(source.id);
      if (record !== null) {
        sourceNames[source.id] = { short: record.short, kind: record.kind };
        sourceTitles[source.id] = record.title;
      }
    }
  }
  return { readSource: (id) => readSourceText(studyDir, id), sourceNames, sourceTitles };
}

/** On a failure, `outcome` and `outage` are the call layer's, so the queue can tell a dropped connection from a refusal and an outage from both; a note that could not be read has neither. */
export type WriteAndKeepResult = { ok: true; questionId: number; callId: number } | { ok: false; message: string; outcome?: Exclude<CallOutcome, "ok">; outage?: Outage };

/**
 * Writes the concept's next question and keeps it as `ready`. The note's fingerprint is taken before
 * the call, so a note that changes while the question is written leaves it out of date. `call` is the
 * call layer's own settings (the model query function, the usage readings and so on); the database
 * is the one in `deps`. With `figures` the question may have figures; they are drawn before it is kept,
 * so a question in the day's sitting always has its drawing.
 */
export async function writeAndKeepQuestion(
  deps: WriterInputDeps & { call?: Omit<CallDeps, "db" | "clock">; clock?: Clock; figures?: TextFigures },
  noteId: string,
  extras: WriterInputExtras & { lastAnswerId?: number } = {},
): Promise<WriteAndKeepResult> {
  const clock = deps.clock ?? systemClock;
  const input = gatherWriterInput(deps, noteId, extras);
  if (input === null) return { ok: false, message: "The note could not be read, or it has no claims file yet." };
  const hash = noteHash(deps.studyDir, noteId);
  const result = await writeReviewQuestion({ ...deps.call, db: deps.db, clock }, input, sourceAccessFor(deps.studyDir, input), deps.figures);
  if (!result.ok) {
    logEvent(deps.db, "review_question_failed", { noteId, outcome: result.outcome, message: result.message }, clock);
    return { ok: false, message: result.message, outcome: result.outcome, ...(result.outage === undefined ? {} : { outage: result.outage }) };
  }
  const questionId = saveReviewQuestion(
    deps.db,
    { noteId, noteHash: hash, lastAnswerId: extras.lastAnswerId ?? null, callId: result.callId, author: result.author, input, written: result.written },
    clock,
  );
  if (result.figures !== undefined) deps.figures?.keep(questionFigures(questionId), result.figures.text, result.figures.figures);
  logEvent(deps.db, "review_question_written", { questionId, noteId, callId: result.callId }, clock);
  return { ok: true, questionId, callId: result.callId };
}
