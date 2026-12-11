// "Rename" in a course's three dots: a small window with the course's name in a field, and one button. Only the name changes:
// the course keeps its code, so its notes keep their ids. The window closes once the new name is saved, and the name then
// shows on every page.
import { useRef, useState, type ReactElement } from "react";
import type { SubjectCourse } from "../../shared/courses.ts";
import { SettingsWindow } from "../SettingsWindow.tsx";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import "./courses.css";

interface ViewProps {
  /** The name the course has now. */
  current: string;
  name: string;
  saving?: boolean;
  /** Why the name could not be saved, in the main process's words. */
  problem?: string | null;
  onName?: (name: string) => void;
  onRename?: () => void;
  onClose?: () => void;
}

/** The window as drawn, with nothing of its own to remember. */
export function RenameCourseView({ current, name, saving = false, problem = null, onName, onRename, onClose }: ViewProps): ReactElement {
  const field = useRef<HTMLInputElement>(null);
  const wanted = name.trim();
  return (
    <SettingsWindow title="Rename this course" size="small" startAt={field} onClose={saving ? () => undefined : (onClose ?? (() => undefined))}>
      <form
        className="rename-course"
        onSubmit={(e) => {
          e.preventDefault();
          if (wanted !== "" && wanted !== current && !saving) onRename?.();
        }}
      >
        <input ref={field} type="text" aria-label="Course name" value={name} maxLength={60} autoComplete="off" disabled={saving} onFocus={(e) => e.target.select()} onChange={(e) => onName?.(e.target.value)} />
        {problem !== null && <WorkError>{problem}</WorkError>}
        <div className="action-row">
          <WorkButton type="submit" className="primary" working={saving} workingLabel="Renaming…" tick={false} disabled={wanted === "" || wanted === current}>
            Rename
          </WorkButton>
        </div>
      </form>
    </SettingsWindow>
  );
}

export function RenameCourse({ course, onClose }: { course: Pick<SubjectCourse, "code" | "name">; onClose: () => void }): ReactElement {
  const [name, setName] = useState(course.name);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function rename(): Promise<void> {
    setSaving(true);
    const result = await window.otto.renameCourse(course.code, name);
    setSaving(false);
    if (result.ok) onClose();
    else setProblem(result.reason);
  }
  return (
    <RenameCourseView
      current={course.name}
      name={name}
      saving={saving}
      problem={problem}
      onName={(next) => {
        setName(next);
        setProblem(null);
      }}
      onRename={() => void rename()}
      onClose={onClose}
    />
  );
}
