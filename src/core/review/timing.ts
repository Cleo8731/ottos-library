// How long a Review question takes, so the day's plan can hold it against the limit (RD-15).
//
// A small formula: a base time plus a time for each word read (the stem and the options), adjusted by the
// question's format, by its subject and by its level (Recognize or Understand). Each part starts at a default
// and moves toward the user's own times by the blend n / (n + 20), n being the answers behind that part. One
// answer counts as at most 3 minutes, so a break does not skew the fit. Every answer keeps the factors its
// time was planned from, so another factor can be added later.
import type { StudyDb } from "../db.ts";
import type { Depth } from "../../shared/courses.ts";
import { QUESTION_KINDS_BY_DEPTH, type Question } from "../../shared/lesson.ts";
import { withoutFigures } from "../../shared/figures.ts";

export type QuestionFormat = Question["body"]["format"];
export type QuestionLevel = "Recognize" | "Understand";

/** What a question's time depends on: kept with each answer (RD-15). */
export interface TimeFactors {
  /** Words in the stem and the options (the items, pieces or pairs of the other formats). */
  words: number;
  format: QuestionFormat;
  /** The subject's code. */
  subject: string;
  level: QuestionLevel;
}

/** One answer's factors and how long it took, in seconds. */
export interface TimeSample extends TimeFactors {
  seconds: number;
}

/** The starting formula: an average question of `AVERAGE_WORDS` words takes about 45 seconds (the design's figure), and no format, subject or level changes it. */
export const DEFAULT_BASE_SECONDS = 15;
export const DEFAULT_SECONDS_PER_WORD = 0.3;
/** A stem of about 30 words and four options of about 17 words each. */
export const AVERAGE_WORDS = 100;
/** The blend toward the user's own times: n / (n + K) (from this app's first version, inventory S-2). */
export const BLEND_K = 20;
/** One answer counts as at most this long, so a break does not skew the fit (RD-15). */
export const MAX_ANSWER_SECONDS = 180;

/** A fitted figure: its default moved toward the user's own by n / (n + 20). */
export function blend(fallback: number, own: number, n: number): number {
  return fallback + (own - fallback) * (n / (n + BLEND_K));
}

const RECOGNIZE_KINDS: readonly string[] = QUESTION_KINDS_BY_DEPTH.Recognize;

/** A question's level: from its kind label when it has one, else from the concept's depth (an Apply concept is asked at Understand). */
export function levelOf(question: Question, depth: Depth): QuestionLevel {
  if (question.kind !== undefined) return RECOGNIZE_KINDS.includes(question.kind) ? "Recognize" : "Understand";
  return depth === "Recognize" ? "Recognize" : "Understand";
}

/** The words in a text: whatever stands between spaces. A formula written without spaces is one word, and each bar of a table is one. */
export const wordCount = (text: string): number => text.split(/\s+/).filter((w) => w !== "").length;

/** The words a user reads: the stem and the options. */
export function wordsOf(question: Question): number {
  const body = question.body;
  const texts =
    body.format === "pick"
      ? body.options.map((o) => o.text)
      : body.format === "select_all"
        ? body.items.map((i) => i.text)
        : body.format === "order"
          ? body.pieces.map((p) => p.text)
          : [...body.left.map((l) => l.text), ...body.right.map((r) => r.text)];
  // A figure's words are read only in the drawing's place, so they are not counted (the question writer's limit leaves them out too).
  return [withoutFigures(question.stem), ...texts].reduce((n, t) => n + wordCount(t), 0);
}

export function factorsOf(question: Question, subject: string, depth: Depth): TimeFactors {
  return { words: wordsOf(question), format: question.body.format, subject, level: levelOf(question, depth) };
}

// ---- The fit ---------------------------------------------------------------------------

/** The formula's parts as fitted to the user so far. A format, subject or level with no entry has no effect (1). */
export interface TimingFit {
  /** How many answers the fit rests on. */
  n: number;
  baseSeconds: number;
  secondsPerWord: number;
  format: Record<string, number>;
  subject: Record<string, number>;
  level: Record<string, number>;
}

export const DEFAULT_TIMING: TimingFit = { n: 0, baseSeconds: DEFAULT_BASE_SECONDS, secondsPerWord: DEFAULT_SECONDS_PER_WORD, format: {}, subject: {}, level: {} };

/** The user's own straight line of seconds against words, kept from going below 0 (a time cannot be negative). */
function userLine(samples: readonly TimeSample[]): { baseSeconds: number; secondsPerWord: number } {
  const n = samples.length;
  const meanX = samples.reduce((s, a) => s + a.words, 0) / n;
  const meanY = samples.reduce((s, a) => s + a.seconds, 0) / n;
  const sxx = samples.reduce((s, a) => s + (a.words - meanX) ** 2, 0);
  const sxy = samples.reduce((s, a) => s + (a.words - meanX) * (a.seconds - meanY), 0);
  let slope = sxx > 0 ? sxy / sxx : 0;
  let intercept = meanY - slope * meanX;
  if (slope < 0) {
    slope = 0;
    intercept = meanY;
  } else if (intercept < 0) {
    intercept = 0;
    const xx = samples.reduce((s, a) => s + a.words * a.words, 0);
    slope = xx > 0 ? samples.reduce((s, a) => s + a.words * a.seconds, 0) / xx : 0;
  }
  return { baseSeconds: intercept, secondsPerWord: slope };
}

/**
 * Fits the formula to the user's answers. The base and the time a word takes are the user's own line blended with
 * the defaults by the number of answers. Then the factor of each format, each subject and each level in turn: the
 * user's total time over what the user's own line, with the factors so far, predicts for the answers in it, blended
 * with 1 by the answers behind it. The factors are judged against the user's own line, not the blended one, so the
 * slowness of the whole is not counted twice; taking them one after another stops two factors from both claiming
 * the same slowness.
 */
export function fitTiming(samples: readonly TimeSample[]): TimingFit {
  if (samples.length === 0) return DEFAULT_TIMING;
  const capped = samples.map((s) => ({ ...s, seconds: Math.min(s.seconds, MAX_ANSWER_SECONDS) }));
  const own = userLine(capped);
  const line = { baseSeconds: blend(DEFAULT_BASE_SECONDS, own.baseSeconds, capped.length), secondsPerWord: blend(DEFAULT_SECONDS_PER_WORD, own.secondsPerWord, capped.length) };
  const predicted = capped.map((s) => own.baseSeconds + own.secondsPerWord * s.words);

  const factor = (pick: (s: TimeSample) => string): Record<string, number> => {
    const groups = new Map<string, { seen: number; expected: number; n: number }>();
    capped.forEach((s, i) => {
      const g = groups.get(pick(s)) ?? { seen: 0, expected: 0, n: 0 };
      g.seen += s.seconds;
      g.expected += predicted[i] as number;
      g.n += 1;
      groups.set(pick(s), g);
    });
    const out: Record<string, number> = {};
    for (const [key, g] of groups) {
      out[key] = g.expected > 0 ? blend(1, g.seen / g.expected, g.n) : 1;
    }
    // The next factor is judged on what the formula predicts with this one in.
    capped.forEach((s, i) => (predicted[i] = (predicted[i] as number) * (out[pick(s)] as number)));
    return out;
  };
  const format = factor((s) => s.format);
  const subject = factor((s) => s.subject);
  const level = factor((s) => s.level);
  return { n: capped.length, baseSeconds: line.baseSeconds, secondsPerWord: line.secondsPerWord, format, subject, level };
}

/** How long the fitted formula plans a question to take, in seconds. */
export function plannedSeconds(fit: TimingFit, f: TimeFactors): number {
  return (fit.baseSeconds + fit.secondsPerWord * f.words) * (fit.format[f.format] ?? 1) * (fit.subject[f.subject] ?? 1) * (fit.level[f.level] ?? 1);
}

/** The minutes a question holds against the day's limit. */
export function plannedMinutes(fit: TimingFit, f: TimeFactors): number {
  return plannedSeconds(fit, f) / 60;
}

/**
 * The subject's fitted average question, in minutes: a plan holds this for a concept whose question is not
 * written yet (K-3). It is the average question's words through the fitted formula and the subject's factor.
 */
export function subjectAverageMinutes(fit: TimingFit, subject: string): number {
  return ((fit.baseSeconds + fit.secondsPerWord * AVERAGE_WORDS) * (fit.subject[subject] ?? 1)) / 60;
}

/** The user's answer times from the record: every answer given (a pass, a miss or "I don't know") that was not taken out, with the factors it was planned from. */
export function loadTimeSamples(db: StudyDb, planningDay?: string): TimeSample[] {
  const rows = db
    .prepare("SELECT shown_at, submitted_at, time_factors FROM review_answers WHERE outcome IN ('pass', 'miss', 'idk') AND key_wrong = 0 AND submitted_at IS NOT NULL AND (extra = 0 OR study_day <> ?) ORDER BY id")
    .all(planningDay ?? "") as { shown_at: string; submitted_at: string; time_factors: string }[];
  const samples: TimeSample[] = [];
  for (const r of rows) {
    const seconds = (Date.parse(r.submitted_at) - Date.parse(r.shown_at)) / 1000;
    if (!Number.isFinite(seconds) || seconds < 0) continue;
    samples.push({ ...(JSON.parse(r.time_factors) as TimeFactors), seconds });
  }
  return samples;
}

export function loadTimingFit(db: StudyDb, planningDay?: string): TimingFit {
  // Today's voluntary answers inform future days. Re-fitting the reserved questions from them could displace a planned course.
  return fitTiming(loadTimeSamples(db, planningDay));
}
