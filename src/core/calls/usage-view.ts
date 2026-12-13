// What the Settings screen shows of the usage stop: the user's percents, the newest readings with
// their reset times, and roughly what one note, one plan and one lesson use (plan-usage.ts).
import type { UsageCostView, UsageState } from "../../shared/settings.ts";
import { DEFAULT_FIVE_HOUR_STOP, DEFAULT_WEEKLY_STOP, type PlanUsage } from "./plan-usage.ts";

/** The kinds of call whose cost Settings shows, in the order it shows them. */
const COST_JOBS: { job: string; label: string; noun: [string, string] }[] = [
  { job: "note_writer", label: "A note", noun: ["note", "notes"] },
  // A figure takes two calls of this job: the drawing, then the check of its picture.
  { job: "figure_writer", label: "A figure's drawing or its check", noun: ["drawing or check", "drawings and checks"] },
  { job: "course_planner", label: "A course plan or refine", noun: ["course plan or refine", "course plans and refines"] },
  { job: "teacher", label: "A lesson", noun: ["lesson", "lessons"] },
];

export function usageState(usage: PlanUsage): UsageState {
  const providers = usage.providersInUse();
  const costs = usage.costs();
  const shown: UsageCostView[] = COST_JOBS.flatMap((j) => {
    const c = costs.find((x) => x.job === j.job);
    return c === undefined ? [] : [{ job: j.job, label: j.label, noun: j.noun, calls: c.calls, fiveHour: c.fiveHour, weekly: c.weekly }];
  });
  return {
    limits: usage.limits(),
    defaults: { fiveHour: DEFAULT_FIVE_HOUR_STOP, weekly: DEFAULT_WEEKLY_STOP },
    windows: usage.windowsInUse().map((w) => ({ provider: w.provider ?? "claude", label: w.label, percent: w.percent, resetsAt: w.resetsAt, readAt: w.at })),
    providers,
    problems: providers.flatMap((provider) => {
      const text = usage.lastProblem(provider);
      return text === null ? [] : [{ provider, text }];
    }),
    costs: shown,
  };
}
