// Course priorities, in Review's settings (RD-8, RD-46; here since the user split Goals up, 2026-12-23): the courses ranked in six groups, from
// Max to Off. A course moves inside its group by its grip, and to another group by its menu. Like every setting, a new order waits for Apply.
import { GripVertical } from "lucide-react";
import type { ReactElement } from "react";
import { PRIORITIES, priorityLabel, type Priority } from "../../shared/review.ts";
import type { CoursePriority } from "../../shared/review-settings.ts";
import { HelpTip } from "../HelpTip.tsx";
import { ICON } from "../icons.tsx";
import { useReorder } from "../settings/reorder.ts";
import "./course-priorities.css";

/** What each group says about itself, behind a question mark at its name, for the two that work differently (RD-8). */
const GROUP_NOTE: Partial<Record<Priority, string>> = {
  very_low: "Asked only when everything else fits in the day.",
  off: "Nothing is scheduled. The record is kept, and turning a course on again schedules what is due then.",
};

/** The courses with one of them in another group: it joins that group's end. */
export function withPriority(courses: readonly CoursePriority[], code: string, priority: Priority): CoursePriority[] {
  const moved = courses.find((c) => c.code === code);
  if (moved === undefined) return [...courses];
  return byGroup([...courses.filter((c) => c.code !== code), { ...moved, priority }]);
}

/** The courses with one group in a new order. */
export function withOrder(courses: readonly CoursePriority[], codes: readonly string[]): CoursePriority[] {
  const place = (c: CoursePriority): number => codes.indexOf(c.code);
  return byGroup([...courses.filter((c) => place(c) < 0), ...courses.filter((c) => place(c) >= 0).sort((a, b) => place(a) - place(b))]);
}

const byGroup = (courses: readonly CoursePriority[]): CoursePriority[] => PRIORITIES.flatMap((p) => courses.filter((c) => c.priority === p));

export function CoursePriorities({ courses, showTargets, onChange }: { courses: readonly CoursePriority[]; showTargets: boolean; onChange: (next: CoursePriority[]) => void }): ReactElement | null {
  if (courses.length === 0) return null;
  return (
    <section className="settings-window-section" aria-labelledby="course-priorities-title">
      <h3 id="course-priorities-title" className="with-tip">
        Course priorities
        <HelpTip label="About: course priorities" tip="A course in a higher group is kept better, and on a day too full for every review it gets a bigger share of the minutes." />
      </h3>
      <div className="tray course-priorities">
        {PRIORITIES.map((priority) => {
          const group = courses.filter((c) => c.priority === priority);
          return group.length === 0 ? null : <Group key={priority} priority={priority} courses={group} showTargets={showTargets} onPriority={(code, p) => onChange(withPriority(courses, code, p))} onOrder={(codes) => onChange(withOrder(courses, codes))} />;
        })}
      </div>
    </section>
  );
}

function Group({ priority, courses, showTargets, onPriority, onOrder }: { priority: Priority; courses: readonly CoursePriority[]; showTargets: boolean; onPriority: (code: string, priority: Priority) => void; onOrder: (codes: string[]) => void }): ReactElement {
  const order = useReorder(
    courses.map((c) => c.code),
    onOrder,
  );
  return (
    <div className="course-priority-group">
      <h4 className="tray-group-title with-tip">
        {priorityLabel(priority, showTargets)}
        {GROUP_NOTE[priority] !== undefined && <HelpTip label={`About: ${priorityLabel(priority, false)}`} tip={GROUP_NOTE[priority]} />}
      </h4>
      <ul className="course-priority-rows">
        {courses.map((c) => {
          const mark = order.mark?.id === c.code ? (order.mark.after ? " drop-after" : " drop-before") : "";
          return (
            <li key={c.code} data-reorder-row className={`course-priority tray-card tray-row${mark}${order.dragging === c.code ? " is-dragging" : ""}`} {...order.row(c.code)}>
              <button type="button" className="grip" aria-label={`Move ${c.name}. Drag it, or press the up and down arrow keys.`} title="Drag to rank inside this group" disabled={courses.length < 2} {...order.handle(c.code)}>
                <GripVertical {...ICON} size={18} />
              </button>
              <span className="course-priority-name">{c.name}</span>
              <select aria-label={`Priority of ${c.name}`} value={c.priority} onChange={(e) => onPriority(c.code, e.target.value as Priority)}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {priorityLabel(p, showTargets)}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
