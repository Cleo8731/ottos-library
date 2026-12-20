import type { StudyDb } from "../db.ts";
import type { ScheduleAnswer } from "./schedule-call.ts";

/** Merge the records in the caller's transaction. Items and attempts keep their ids,
 * so their work, findings, regrades and conversation turns stay attached.
 * If a goal includes both skills, keep one topic with the higher target at each level. */
export function redirectSkillHistory(db: StudyDb, redirects: ReadonlyMap<number, number>): void {
  if (redirects.size === 0) return;
  for (const row of db.prepare("SELECT goal_id, plan FROM practice_schedules WHERE plan IS NOT NULL").all()) {
    const plan = JSON.parse(String(row.plan)) as ScheduleAnswer;
    if (!plan.topics.some((t) => redirects.has(t.entry))) continue;
    const topics = new Map<number, ScheduleAnswer["topics"][number]>();
    for (const t of plan.topics) {
      const entry = redirects.get(t.entry) ?? t.entry;
      const kept = topics.get(entry);
      if (!kept) topics.set(entry, { ...t, entry });
      else {
        for (const level of ["good", "strong", "amazing"] as const) kept[level] = Math.max(kept[level], t[level]);
        kept.lessonMinutes = Math.max(kept.lessonMinutes ?? 0, t.lessonMinutes ?? 0) || null;
      }
    }
    db.prepare("UPDATE practice_schedules SET plan = ? WHERE goal_id = ?").run(JSON.stringify({ ...plan, topics: [...topics.values()] }), row.goal_id!);
    db.prepare("DELETE FROM practice_schedule_days WHERE goal_id = ?").run(row.goal_id!);
  }
  for (const [id, skill] of redirects) {
    for (const table of ["practice_items", "practice_attempts", "practice_word", "practice_weak", "practice_conversations"]) {
      db.prepare(`UPDATE ${table} SET entry_id = ? WHERE entry_id = ?`).run(skill, id);
    }
    db.prepare("DELETE FROM practice_item_failures WHERE entry_id = ?").run(id);
    db.prepare("DELETE FROM practice_rungs WHERE entry_id = ?").run(id);
  }
}
