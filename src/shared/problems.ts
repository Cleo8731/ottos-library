// The log of what went wrong, as Settings > Log shows it (the work is in src/core/problem-report.ts).

/** One thing that went wrong. */
export interface Problem {
  /** When it happened: real time, ISO 8601 in UTC. */
  at: string;
  /** The part of the app it belongs to: a job's name ("Course planning"), "Review", "A page". */
  where: string;
  /** What happened, in a few words: one line of a table. */
  what: string;
  /** More lines under it: the reasons, the times, the message, the stack. */
  lines: string[];
}

export interface ProblemsApi {
  /** Everything that went wrong, newest first. */
  getProblems(): Promise<Problem[]>;
}

export const PROBLEMS_CHANNELS = {
  getProblems: "otto:get-problems",
} as const;
