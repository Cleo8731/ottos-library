// Review's settings (opened from the three dots beside Review in the side bar), and the daily review time in them: the minutes a day the user can give Review's questions, one number for every day. The minutes also
// stand in the middle of the Review page while
// no minutes are set (Review cannot plan a day without them). In the window the number waits for Apply (applying.tsx), and Review
// plans the day again the next time it opens; in the middle of the page a button saves it, so Review does not start on the
// first digit typed. The welcome page asks for the same number with the same box (`MinutesInput`), as one of its optional parts.
//
// The study folder keeps a number for each weekday (the planner reads the day's own); the app now always sets all seven alike.
import { useEffect, useState, type ReactNode } from "react";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { useDraft } from "../applying.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { useDestination } from "../banner-target.ts";
import type { CoursePriority } from "../../shared/review-settings.ts";
import { useShowTargets } from "../retention-targets.ts";
import { CoursePriorities } from "./CoursePriorities.tsx";

/** What the minutes count, behind the question mark beside the box's name, the same wherever the box is shown. */
export const DAILY_REVIEW_ABOUT = "Review's questions only: lessons, the review screen and Explore are not counted. With 0 minutes, no questions are planned.";

/** Review's saved settings, and ways to save new ones, which resolve to why they were refused, or null. `minutes` is null until loaded, and stays null while none are set. */
function useReviewSettings(): { loaded: boolean; minutes: number | null; courses: CoursePriority[]; problem: string | null; save: (minutes: number) => Promise<string | null>; saveCourses: (courses: CoursePriority[]) => Promise<string | null> } {
  const [loaded, setLoaded] = useState(false);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [courses, setCourses] = useState<CoursePriority[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void window.otto.getReviewSettings().then((settings) => {
      if (!current) return;
      setMinutes(oneNumber(settings.minutes));
      setCourses(settings.subjects);
      setLoaded(true);
    });
    return () => {
      current = false;
    };
  }, []);
  const save = async (next: number): Promise<string | null> => {
    const result = await window.otto.setStudyMinutesAll(next);
    if (!result.ok) {
      setProblem(result.reason);
      return result.reason;
    }
    setProblem(null);
    setMinutes(oneNumber(result.settings.minutes));
    return null;
  };
  const saveCourses = async (next: CoursePriority[]): Promise<string | null> => {
    const result = await window.otto.setCoursePriorities(next.map(({ code, priority }) => ({ code, priority })));
    if (!result.ok) return result.reason;
    setCourses(result.settings.subjects);
    return null;
  };
  return { loaded, minutes, courses, problem, save, saveCourses };
}

/**
 * The one number the saved weekdays come to: their shared number, or, if a study folder from before still has days that differ, the
 * number found on the most days (the largest on a tie). The next save makes every day that number or the new one.
 */
export function oneNumber(days: readonly number[] | null): number | null {
  if (days === null || days.length === 0) return null;
  const counts = new Map<number, number>();
  for (const m of days) counts.set(m, (counts.get(m) ?? 0) + 1);
  let best = days[0] as number;
  for (const [value, count] of counts) {
    const bestCount = counts.get(best) as number;
    if (count > bestCount || (count === bestCount && value > best)) best = value;
  }
  return best;
}

/** True for what the box takes: a whole number of minutes, up to four digits. */
const validMinutes = (t: string): boolean => /^\d{1,4}$/.test(t.trim());
export const reviewMinutesProblem = (text: string): string | null =>
  validMinutes(text) && Number(text) <= 1440 ? null : "Minutes are a whole number from 0 to 1,440.";

/** The number box with "min" after it. `onValid` is told each whole number typed, and null for anything else. The caller draws its label, for the given id. */
export function MinutesInput({ id, saved, onValid, autoFocus = false, firstReview = false, children }: {
  id: string; saved: number | null; onValid: (minutes: number | null) => void; autoFocus?: boolean; firstReview?: boolean; children?: ReactNode;
}) {
  const [text, setText] = useState(saved === null ? "" : String(saved));
  const valid = (value: string) => firstReview ? reviewMinutesProblem(value) === null : validMinutes(value);
  const bad = text !== "" && !valid(text);
  // A save that comes back while the box is not being typed in shows the saved number.
  useEffect(() => {
    if (document.activeElement?.id !== id) setText(saved === null ? "" : String(saved));
  }, [saved, id]);
  return (
    <div className="minutes-input">
      <input
        id={id}
        type="number"
        min={0}
        step={1}
        inputMode="numeric"
        value={text}
        placeholder="Minutes"
        autoFocus={autoFocus}
        aria-invalid={bad}
        onChange={(e) => {
          setText(e.target.value);
          onValid(valid(e.target.value) ? Number(e.target.value) : null);
        }}
        onBlur={() => {
          // A number that is not whole goes back to what is saved.
          if (!validMinutes(text)) {
            setText(saved === null ? "" : String(saved));
            onValid(saved);
          }
        }}
      />
      <span className="muted">min</span>
      {children}
      {firstReview && bad && <p className="problem" role="alert">{reviewMinutesProblem(text)}</p>}
    </div>
  );
}

/** The window event sent after a setting of Review's is saved, so an open Review page can plan its day. */
export const REVIEW_SETTINGS_SAVED = "otto-review-settings-saved";

/** The Review settings window's body: the daily review time and the courses' priorities. Each waits for Apply (Review plans again the next time it opens). */
export function ReviewSettings() {
  const daily = useReviewSettings();
  const showTargets = useShowTargets();
  const [courses, setCourses] = useDraft<CoursePriority[]>("review/priorities", daily.courses, {
    name: "Course priorities",
    same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    save: async (next) => {
      const refused = await daily.saveCourses(next);
      if (refused === null) window.dispatchEvent(new Event(REVIEW_SETTINGS_SAVED));
      return refused;
    },
  });
  const savedText = daily.minutes === null ? "" : String(daily.minutes);
  const [text, setText] = useDraft("review/minutes", savedText, {
    name: "Daily review time",
    same: (a, b) => a.trim() === b.trim() || (validMinutes(a) && validMinutes(b) && Number(a) === Number(b)),
    invalid: reviewMinutesProblem,
    save: async (t) => {
      const refused = await daily.save(Number(t));
      if (refused === null) window.dispatchEvent(new Event(REVIEW_SETTINGS_SAVED));
      return refused;
    },
  });
  if (!daily.loaded) return null;
  // An empty box is a problem only once the user has typed in it; before any minutes are set it is how the box starts.
  const problem = text === savedText ? null : reviewMinutesProblem(text);
  return (
    <>
    <section className="settings-window-section" aria-label="Daily review time">
      <div className="daily-review-time">
        <span className="daily-review-time-name">
          <label htmlFor="review-minutes" className="daily-review-time-label">
            Daily review time
          </label>
          <HelpTip label="About: Daily review time" tip={DAILY_REVIEW_ABOUT} />
        </span>
        <div className="minutes-input">
          <input id="review-minutes" type="number" min={0} step={1} inputMode="numeric" value={text} placeholder="Minutes" aria-invalid={problem !== null} onChange={(e) => setText(e.target.value)} />
          <span className="muted">min</span>
        </div>
        {problem !== null && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    </section>
    <CoursePriorities courses={courses} showTargets={showTargets} onChange={setCourses} />
    </>
  );
}

/** The page's middle while no minutes are set: the question, the box and Set my minutes. The saved number lets Review start. */
export function MinutesNeeded() {
  const root = useDestination<HTMLElement>("review");
  const daily = useReviewSettings();
  const [typed, setTyped] = useState<number | null>(null);
  const work = useWork("review/first-minutes");
  if (!daily.loaded) return null;
  return (
    <section ref={root} className="review-note review-minutes-needed" aria-label="Minutes needed">
      <div className="daily-review-time" data-destination="minutes">
        <label htmlFor="review-minutes-first" className="review-minutes-question">How many minutes a day can you give Review?</label>
        <MinutesInput id="review-minutes-first" saved={daily.minutes} onValid={setTyped} firstReview>
          <HelpTip label="About daily review time" tip={DAILY_REVIEW_ABOUT} />
          <WorkButton className="primary" working={work.working} workingLabel="Saving…" tick={false}
            disabled={typed === null} onClick={() => typed !== null && void work.run(async () => {
              if (await daily.save(typed) === null) {
                window.dispatchEvent(new Event(REVIEW_SETTINGS_SAVED));
              }
            })}>Set my minutes</WorkButton>
        </MinutesInput>
        {daily.problem && <WorkError>{daily.problem}</WorkError>}
        {work.error && <WorkError>{work.error}</WorkError>}
      </div>
    </section>
  );
}
