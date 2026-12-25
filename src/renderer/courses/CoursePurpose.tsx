// "What you want from it" in a course's three dots: a small window with the user's own words on what they want from the course, open to
// change at any time (the user, 2026-12-22). It has no Save (the user, 2026-12-24): the words are kept as the window closes. Before the
// course is planned from its files, new words also have the files sorted again, apart from the ones the user has set by hand. While the
// course's plan waits for the yes, the button has the plan gone over again from the words, as a refine, with what it changes marked for the
// yes. After the yes it has the depths gone over again: the ones that would change are a list for the user (DepthsPage.tsx).
import { useRef, useState, type ReactElement } from "react";
import type { SubjectCourse } from "../../shared/courses.ts";
import { FloatTip } from "../HoverNote.tsx";
import { forgetLasting, useLasting } from "../lasting.ts";
import { SettingsWindow } from "../SettingsWindow.tsx";
import { CourseWants, WANTS_ABOUT } from "../subjects/CourseWants.tsx";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import { WRITING_STAGES } from "./course-needs.ts";
import "../subjects/subjects.css";
import "./courses.css";

/** What the plan's refine is asked when the user's words changed. The planner reads the words themselves beside it. */
export const REFINE_FROM_WANTS =
  "I have changed what I want from this course. Please go over the whole plan again from it: how deep each idea goes, and anything it now asks for that the plan does not have yet. Leave no idea out.";

const AFTER_YES = "Lessons, questions and problems written from now on follow these words. What is written already stays as it is, and so does how deep each concept goes, until you confirm new depths.";

interface ViewProps {
  course: Pick<SubjectCourse, "code" | "name" | "purpose">;
  /** What can be gone over again from the new words: the plan that waits for the yes, or the depths of a course that had it. `blocked` says why not now. */
  again: "plan" | "depths" | null;
  blocked?: string | null;
  words: string;
  /** The words are being kept, or the plan or the depths started. */
  busy?: boolean;
  /** Why the words could not be saved, in the main process's words. */
  problem?: string | null;
  onWords?: (words: string) => void;
  onAgain?: () => void;
  onClose?: () => void;
}

/** The window as drawn, with nothing of its own to remember. */
export function CoursePurposeView({ course, again, blocked = null, words, busy = false, problem = null, onWords, onAgain, onClose }: ViewProps): ReactElement {
  const field = useRef<HTMLTextAreaElement>(null);
  return (
    <SettingsWindow title={course.name} size="small" startAt={field} onClose={busy ? null : (onClose ?? (() => undefined))}>
      <div className="course-purpose">
        <p className="with-tip">
          <label className="field-label" htmlFor="course-purpose">
            What do you want from this course?
          </label>
          <FloatTip label="About: what you want from this course" tip={again === "depths" ? AFTER_YES : WANTS_ABOUT} />
        </p>
        <CourseWants id="course-purpose" words={words} field={field} disabled={busy} onChange={(next) => onWords?.(next)} />
        {problem !== null && <WorkError>{problem}</WorkError>}
        {again !== null && (
          <div className="action-row">
            <WorkButton className="quiet" working={busy} workingLabel="Starting…" tick={false} disabled={busy || words.trim() === "" || blocked !== null} title={blocked ?? undefined} onClick={onAgain}>
              {again === "plan" ? "Go over the plan again" : "Go over the depths again"}
            </WorkButton>
          </div>
        )}
      </div>
    </SettingsWindow>
  );
}

/** `onAgain`: the plan or the depths are being gone over again, so the page that shows it opens. */
export function CoursePurpose({ course, onClose, onAgain }: { course: SubjectCourse; onClose: () => void; onAgain: (page: "plan" | "depths") => void }): ReactElement {
  const kept = `course/${course.code}/purpose`;
  const [words, setWords] = useLasting(kept, course.purpose);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const again = course.stage === "ready" ? "plan" : WRITING_STAGES.has(course.stage) ? "depths" : null;
  /** Keeps the words, then goes over the plan or the depths when asked to, and closes. A refusal keeps the window open with its reason. */
  async function leave(goOver: boolean): Promise<void> {
    const wanted = words.trim();
    // Refused words that the user leaves as they are wait in the window for the next time. The course keeps the ones it had.
    if (!goOver && problem !== null) return onClose();
    if (!goOver && (wanted === "" || wanted === course.purpose.trim())) {
      forgetLasting(kept);
      return onClose();
    }
    setBusy(true);
    const saved = await window.otto.setCoursePurpose(course.code, words);
    const result = !saved.ok || !goOver || again === null ? saved : again === "plan" ? await window.otto.refinePlan(course.code, "course", REFINE_FROM_WANTS) : await window.otto.goOverDepths(course.code);
    setBusy(false);
    if (!result.ok) return setProblem(result.reason);
    forgetLasting(kept);
    onClose();
    if (goOver && again !== null) onAgain(again);
  }
  return (
    <CoursePurposeView
      course={course}
      again={again}
      blocked={again === "depths" ? (course.depths?.stage === "running" ? "The depths are being gone over now." : null) : course.refine.stage === "refining" ? "The plan is being refined now." : course.refine.blocked}
      words={words}
      busy={busy}
      problem={problem}
      onWords={(next) => {
        setWords(next);
        setProblem(null);
      }}
      onAgain={() => void leave(true)}
      onClose={() => void leave(false)}
    />
  );
}
