// The progress line for each goal (RD-45), worked out from today's memory state with no more reviews and no
// simulation:
//   - one figure for every goal, dated or not: the average of today's recall over the goal's concepts (the ones its scope covers,
//     PD-41), each concept counted once across the goal's subjects, a concept not started counting 0, dropped and Reference concepts left
//     out ("Interviews · Ready today: 24%");
//   - for a dated goal, three counts at its day: how many concepts are ready (known well enough on the day for the
//     goal's level even with no more reviews), how many need reviews before then, and how many are not started;
//   - for an undated goal: how many concepts are started and how many are not.
// Lessons and Practice are separate counts. Neither changes the recall estimate.
// There is never a count of overdue reviews and no "on track" verdict. A goal marked Done has no line, and a dated
// goal whose day has passed has its card on Home instead.
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { GOAL_LEVEL_INFO } from "../../shared/review.ts";
import type { GoalProgress } from "../../shared/review-session.ts";
import type { Depth } from "../../shared/courses.ts";
import { isDeeper } from "../librarian/lenses.ts";
import { syncTargets } from "../practice/rules.ts";
import { allEntries } from "../practice/store.ts";
import { entryConceptKeys } from "../practice/goal-scope.ts";
import type { ScheduleAnswer } from "../practice/schedule-call.ts";
import { dayNumber } from "./days.ts";
import { memoryOf } from "./history.ts";
import { recallOn } from "./memory.ts";
import { goalCovers, type GoalSetting } from "./inputs.ts";
import { loadScheduleContext } from "./schedule.ts";

/** Recall is a probability worked out in floating point; a concept exactly at its level counts as ready. */
const EPS = 1e-9;

/** Each skill has one ladder, even when several of the goal's courses hold it. Only
 * a schedule sets a target below mastery. Until then each unmastered skill still
 * counts, including a skill whose ladder has yet to be planned. */
function practiceRemaining(db: StudyDb): (goal: GoalSetting) => number {
  const skills = allEntries(db).filter((e) => e.kind === "skill" && e.phase !== "mastered");
  const schedule = db.prepare("SELECT plan FROM practice_schedules WHERE goal_id = ?");
  return (goal) => {
    const plan = goal.dueDate === null ? null : schedule.get(goal.id)?.plan;
    const topics = new Map(typeof plan !== "string" ? [] : (JSON.parse(plan) as ScheduleAnswer).topics.map((t) => [t.entry, t]));
    return skills.filter((e) => e.courses.some((c) => c.subject !== null && goalCovers(goal, c.subject, entryConceptKeys(c))
      && e.rung <= Math.min(c.target ?? Infinity, topics.get(e.id)?.[goal.level] ?? Infinity))).length;
  };
}

/** The goals' progress lines, in the goals list's order. */
export function goalProgress(db: StudyDb, today: string, clock: Clock = systemClock): GoalProgress[] {
  const ctx = loadScheduleContext(db, today, clock);
  // Count a shared note once when at least one course still asks for more than Reference.
  const rows = db.prepare("SELECT note_id, subject_code, key, depth FROM plan_concepts WHERE status <> 'dropped'").all() as { note_id: string; subject_code: string; key: string; depth: Depth }[];
  const active = rows.filter((r) => ctx.subjects.get(r.subject_code)?.priority !== "off");
  const reviewed = new Set(active.filter((r) => r.depth !== "Reference").map((r) => r.note_id));
  const concepts = active.filter((r) => reviewed.has(r.note_id));
  syncTargets({ db, clock });
  const practiceToReach = practiceRemaining(db);
  const lines: GoalProgress[] = [];
  for (const goal of ctx.goals) {
    if (goal.done || (goal.dueDate !== null && goal.dueDate < today)) continue;
    const scope = concepts.filter((c) => goalCovers(goal, c.subject_code, [c.key]));
    const notes = [...new Set(scope.map((c) => c.note_id))];
    if (notes.length === 0) continue;
    // Review already caps each started note's depth at what is known. Compare only
    // the placements this goal covers, so another course's deeper demand stays its own.
    const lessons = new Set<string>();
    for (const c of scope) {
      const known = ctx.concepts.get(c.note_id);
      if (c.depth !== "Reference" && (!known || isDeeper(c.depth, known.depth))) lessons.add(c.note_id);
    }
    const memories = notes.map((id) => {
      const history = ctx.histories.get(id);
      return history === undefined ? null : memoryOf(history);
    });
    const recalls = memories.map((m) => (m === null ? 0 : recallOn(m, ctx.todayNumber, ctx.fit.theta)));
    const started = memories.filter((m) => m !== null).length;
    const line: GoalProgress = {
      goalId: goal.id,
      name: goal.name,
      readyToday: recalls.reduce((sum, r) => sum + r, 0) / notes.length,
      lessonsToTake: lessons.size,
      practiceToReach: practiceToReach(goal),
      dated: null,
      undated: null,
    };
    if (goal.dueDate === null) {
      line.undated = { started, notStarted: notes.length - started };
    } else {
      const target = GOAL_LEVEL_INFO[goal.level].target;
      const onTheDay = dayNumber(goal.dueDate);
      const ready = memories.filter((m) => m !== null && recallOn(m, onTheDay, ctx.fit.theta) >= target - EPS).length;
      line.dated = { date: goal.dueDate, level: goal.level, target, ready, needReviews: started - ready, notStarted: notes.length - started };
    }
    lines.push(line);
  }
  return lines;
}
