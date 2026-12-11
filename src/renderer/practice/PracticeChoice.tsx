// The Practice tab of a course plan's yes page: whether the course is practised and, when it is, how (PracticeSetup.tsx). It is
// on unless the user switches it off, so one yes starts the course and its Practice: the notes start at once, and Practice is
// planned beside them from what is set here. Switched off, the yes plans no Practice and reads no file for problems, and the
// Practice settings window holds the way back in.
import type { SubjectPracticeView } from "../../shared/practice.ts";
import { FloatTip } from "../HoverNote.tsx";
import { PracticeSetup } from "./PracticeSetup.tsx";
import "./practice.css";

interface Props {
  subject: string;
  /** The course's Practice; null until it is read. */
  practice: SubjectPracticeView | null;
  /** Whether the plan keeps a concept at Apply depth: Practice is made of those. */
  applies: boolean;
}

export function PracticeChoice({ subject, practice, applies }: Props) {
  if (practice === null) return null;
  const on = practice.settings.on;
  return (
    <div className="plan-form practice-choice">
      <div className="setup-switch">
        <button type="button" className="switch" role="switch" aria-checked={on} onClick={() => void window.otto.setPracticeWanted(subject, !on)}>
          <span className="switch-track" aria-hidden="true" />
          Practise this course
        </button>
        <FloatTip
          label="About: Practise this course"
          tip="Practice gives you problems that get harder, for each concept at Apply depth. The app plans it beside your first notes, and you confirm that plan before anything is made. Switched off, nothing is planned; the Practice settings can set it up later."
        />
      </div>
      {on && !applies && <p className="setup-none">This plan has no concept at Apply depth, so it has nothing to practise.</p>}
      {on && applies && <PracticeSetup subject={subject} settings={practice.settings} />}
    </div>
  );
}
