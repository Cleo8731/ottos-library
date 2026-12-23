// "What you want from it" in a course's three dots: a small window with the user's own words on what they want from the course, open to
// change at any time (the user, 2026-12-22). Before the course is planned from its files, saving also sorts them again by the new words,
// apart from the ones the user has set by hand. While the course's plan waits for the yes, a second button also has the plan gone over
// again from the new words, as a refine, with what it changes marked for the yes. After that, saving starts nothing by itself. Words
// typed and not saved are kept for the next time the window opens.
import { useRef, useState, type ReactElement } from "react";
import type { SubjectCourse } from "../../shared/courses.ts";
import { FloatTip } from "../HoverNote.tsx";
import { forgetLasting, useLasting } from "../lasting.ts";
import { SettingsWindow } from "../SettingsWindow.tsx";
import { CourseWants, WANTS_ABOUT } from "../subjects/CourseWants.tsx";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import "../subjects/subjects.css";
import "./courses.css";

/** What the plan's refine is asked when the user's words changed. The planner reads the words themselves beside it. */
export const REFINE_FROM_WANTS =
  "I have changed what I want from this course. Please go over the whole plan again from it: how deep each idea goes, and anything it now asks for that the plan does not have yet. Leave no idea out.";

const AFTER_YES = "Lessons, questions and problems written from now on follow these words. What is written already, and how deep each idea goes, stays as it is.";

interface ViewProps {
  course: Pick<SubjectCourse, "code" | "name" | "purpose">;
  /** The course's files wait for the user's look, and are sorted again by the words. */
  filesOpen?: boolean;
  /** The plan waits for the yes, so it can be gone over again; `blocked` says why not now. */
  planOpen: boolean;
  blocked?: string | null;
  words: string;
  doing?: "save" | "refine" | null;
  /** Why the words could not be saved, in the main process's words. */
  problem?: string | null;
  onWords?: (words: string) => void;
  onSave?: (refine: boolean) => void;
  onClose?: () => void;
}

/** The window as drawn, with nothing of its own to remember. */
export function CoursePurposeView({ course, filesOpen = false, planOpen, blocked = null, words, doing = null, problem = null, onWords, onSave, onClose }: ViewProps): ReactElement {
  const field = useRef<HTMLTextAreaElement>(null);
  const wanted = words.trim();
  const same = wanted === course.purpose.trim();
  const busy = doing !== null;
  return (
    <SettingsWindow title={course.name} size="small" startAt={field} onClose={busy ? null : (onClose ?? (() => undefined))}>
      <div className="course-purpose">
        <p className="with-tip">
          <label className="field-label" htmlFor="course-purpose">
            What do you want from this course?
          </label>
          <FloatTip label="About: what you want from this course" tip={planOpen || filesOpen ? WANTS_ABOUT : AFTER_YES} />
        </p>
        <CourseWants id="course-purpose" words={words} field={field} disabled={busy} onChange={(next) => onWords?.(next)} />
        {problem !== null && <WorkError>{problem}</WorkError>}
        <div className="action-row">
          {planOpen && (
            <WorkButton className="quiet" working={doing === "refine"} workingLabel="Starting…" tick={false} disabled={busy || wanted === "" || blocked !== null} title={blocked ?? undefined} onClick={() => onSave?.(true)}>
              Save and go over the plan again
            </WorkButton>
          )}
          <WorkButton className="primary" working={doing === "save"} workingLabel="Saving…" tick={false} disabled={busy || wanted === "" || same} onClick={() => onSave?.(false)}>
            {filesOpen ? "Save and sort the files again" : "Save"}
          </WorkButton>
        </div>
      </div>
    </SettingsWindow>
  );
}

/** `onRefining`: the plan is being gone over again, so the page that shows it opens. */
export function CoursePurpose({ course, onClose, onRefining }: { course: SubjectCourse; onClose: () => void; onRefining: () => void }): ReactElement {
  const kept = `course/${course.code}/purpose`;
  const [words, setWords] = useLasting(kept, course.purpose);
  const [doing, setDoing] = useState<"save" | "refine" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  async function save(refine: boolean): Promise<void> {
    setDoing(refine ? "refine" : "save");
    setProblem(null);
    const saved = await window.otto.setCoursePurpose(course.code, words);
    const result = saved.ok && refine ? await window.otto.refinePlan(course.code, "course", REFINE_FROM_WANTS) : saved;
    setDoing(null);
    if (!result.ok) return setProblem(result.reason);
    forgetLasting(kept);
    onClose();
    if (refine) onRefining();
  }
  return (
    <CoursePurposeView
      course={course}
      filesOpen={course.stage === "files"}
      planOpen={course.stage === "ready"}
      blocked={course.refine.stage === "refining" ? "The plan is being refined now." : course.refine.blocked}
      words={words}
      doing={doing}
      problem={problem}
      onWords={(next) => {
        setWords(next);
        setProblem(null);
      }}
      onSave={(refine) => void save(refine)}
      onClose={onClose}
    />
  );
}
