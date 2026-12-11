// The head of a page that is one study task: a conversation with the Teacher, or the re-teach after it. Every such page has the same
// head, so the user finds the same things in the same places (the user, 2026-12-08):
//   - one small line that says where they are: the mode's mark, what they are doing, and how far along they are; tools for the
//     whole page (the model menu) sit at its right end;
//   - the page's one title, which names what the task is about;
//   - one opening sentence.
// A page whose text brings its own title (a lesson) takes the line alone (TaskBar) above that title.
// A page built on this head follows docs/design-rules.md and says so with data-design-rules on its root, which the screenshot runs check.
import type { ReactElement, ReactNode } from "react";
import type { Mode } from "../shared/api.ts";
import { ModeMark } from "./ModeMark.tsx";

export interface TaskBarProps {
  /** The mode the task belongs to: its mark starts the line. */
  mode: Mode;
  /** What the user is doing here, such as "Find what went wrong". */
  activity: string;
  /** How far along they are, or what it is for, such as "Lesson 1 of 2 · for Binary search". */
  detail?: string | undefined;
  /** Tools for the whole page, at the right end of the line. */
  tools?: ReactNode;
}

export function TaskBar({ mode, activity, detail, tools }: TaskBarProps): ReactElement {
  return (
    <div className="task-bar">
      <p className="task-where">
        <ModeMark mode={mode} />
        <span className="task-activity">{activity}</span>
        {detail !== undefined && detail !== "" && <span className="task-detail">{detail}</span>}
      </p>
      {tools !== undefined && <div className="task-tools">{tools}</div>}
    </div>
  );
}

interface HeadProps extends TaskBarProps {
  /** What the task is about, such as the skill's or the concept's name: the page's one title. */
  title: string;
  /** One opening sentence under the title. */
  lead?: ReactNode;
}

export function TaskHead({ title, lead, ...bar }: HeadProps): ReactElement {
  return (
    <header className="task-head">
      <TaskBar {...bar} />
      <h1 className="task-title">{title}</h1>
      {lead !== undefined && lead !== null && <p className="task-lead">{lead}</p>}
    </header>
  );
}
