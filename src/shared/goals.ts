// What the user prepares for: an exam, interviews, or another day to know something by (PD-40; the user, 2026-12-23). In the study record it is a
// row of the table goals, and each has a practice schedule (practice-schedule.ts), which is what the user sees and calls it. The code calls
// the row a goal. The window and the main process both import these, so a change shows as a type error on both sides.
import type { SubjectScope } from "./goal-scope.ts";
import type { GoalLevel } from "./review.ts";

/** What a schedule is for. */
export const GOAL_KINDS = ["exam", "interview", "other"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

/** What picking a kind fills in and says of it. */
export interface KindPreset {
  label: string;
  /** One line under the kind's name in the picker. */
  blurb: string;
  /** How well prepared: the level the kind fills in (all three start at Strong). */
  level: GoalLevel;
}

export const KIND_PRESETS: Readonly<Record<GoalKind, KindPreset>> = {
  exam: { label: "Exam", blurb: "A test, a certification or a competition on one day.", level: "strong" },
  interview: { label: "Interview", blurb: "Interviews, which may come through a season with no single date.", level: "strong" },
  other: { label: "Other", blurb: "A talk, a project, or anything else.", level: "strong" },
};

export const isGoalKind = (v: unknown): v is GoalKind => (GOAL_KINDS as readonly unknown[]).includes(v);

/** The longest name `goalFromWords` makes up. Only a first name: the user sees it in a field and changes it, and all their words stay in the description. */
const NAME_FROM_WORDS = 40;

/** The words that name an exam or an interview, and those that end the name before them ("I have a [final exam] on May 6"). */
const EXAM_WORDS = /\b(?:(?:finals?|midterms?)\s+(?:exams?|tests?)|exams?|finals|midterms?|(?<!\bto\s)tests?|quiz(?:zes)?|final(?=\s+(?:is|was|covers|on|in)\b|[.,;]|$))(?![\w-])/i;
const INTERVIEW_WORDS = /\binterviews?\b/i;
const NOT_IN_NAMES = new Set("a an the my our your this that these some any i we have has had for of on in at to by from with and or but is are be pass passing take taking sit ace preparing prepare studying study ready upcoming next".split(" "));

/** "final exam" from "I have a final exam on May 6": the words found, with up to three before them that belong to the name. */
function namedThing(line: string, at: number, words: string): string {
  const before = (/[^.,;:!?()]*$/.exec(line.slice(0, at))?.[0] ?? "").trim().split(" ").filter((w) => w !== "");
  const own: string[] = [];
  while (own.length < 3 && before.length > 0 && !NOT_IN_NAMES.has((before.at(-1) as string).toLowerCase())) own.unshift(before.pop() as string);
  const name = [...own, words].join(" ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const MONTH_DAY = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?!\\d)`, "i");
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+(\\d{4}))?(?!\\d)`, "i");

/** The day the user's words name ("on May 6", "6 May 2027"), as "YYYY-MM-DD": with no year, the next one to come. Null when they name none, or one gone by. */
function dayInWords(line: string, today: string): string | null {
  const us = MONTH_DAY.exec(line);
  const [month, day, year] = us !== null ? [us[1], us[2], us[3]] : (([, d, m, y]) => [m, d, y])(DAY_MONTH.exec(line) ?? []);
  if (month === undefined || day === undefined) return null;
  const at = (y: number): string | null => {
    const date = new Date(Date.UTC(y, MONTHS.indexOf(month.slice(0, 3).toLowerCase()), Number(day)));
    const text = date.toISOString().slice(0, 10);
    return date.getUTCDate() === Number(day) && text >= today ? text : null;
  };
  const now = Number(today.slice(0, 4));
  return year !== undefined ? at(Number(year)) : (at(now) ?? at(now + 1));
}

/**
 * What to prepare for, from what the user wrote about it on a course's form ("The final exam is on May 6 and covers every chapter"): its kind when
 * their words name an exam or an interview, its date when they name one day, and a name. Short words are the name themselves. Of longer ones the name is that exam or
 * interview, or else their start, and all of them are the description. The user sees each field and can change it.
 */
export function goalFromWords(words: string, today: string): GoalFields & { kind: GoalKind } {
  const text = words.trim();
  const line = text.replace(/\s+/g, " ");
  const exam = EXAM_WORDS.exec(line);
  const interview = INTERVIEW_WORDS.exec(line);
  // Where the words name both, the first one is what it is.
  const found = exam !== null && (interview === null || exam.index < interview.index) ? exam : interview;
  const kind: GoalKind = found === null ? "other" : found === exam ? "exam" : "interview";
  const bare = (s: string): string => s.trim().replace(/[.,;:!?]+$/, "");
  const whole = line.length <= NAME_FROM_WORDS;
  const start = bare(/^[^.,;:!?]+/.exec(line)?.[0] ?? line);
  const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
  const name = whole ? capital(bare(line)) : found !== null ? namedThing(line, found.index, found[0]) : start.length <= NAME_FROM_WORDS ? start : bare(start.slice(0, NAME_FROM_WORDS + 1).replace(/\s\S*$/, ""));
  return { name, description: whole ? "" : text, kind, dueDate: dayInWords(line, today), level: KIND_PRESETS[kind].level };
}

/** What the user says of something they prepare for, in the schedule's form and on the form of a new course. */
export interface GoalFields {
  /** A short title, shown wherever it is named; required. */
  name: string;
  /** What it covers, in the user's words; may be empty. */
  description: string;
  /** Its day, "YYYY-MM-DD"; null for none. */
  dueDate: string | null;
  /** How well prepared the user wants to be. */
  level: GoalLevel;
  /** Left out, it is Other. */
  kind?: GoalKind | undefined;
}

/** A new one with the courses it is for. */
export interface NewGoalInput extends GoalFields {
  subjects: string[];
  /** What it covers in each course, by code; a course left out is covered whole. */
  scopes?: Record<string, SubjectScope> | undefined;
}

/** The parts that can change; a part left out stays as it was. `scopes` replaces what it covers in the courses it names, which must be its own. */
export type GoalChange = Partial<GoalFields> & { subjects?: string[]; scopes?: Record<string, SubjectScope> };
