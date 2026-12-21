// Daily review time: the minutes a day the user can give Review's questions, one number for every day. It lives on the Review
// page's settings window (opened from the three dots beside Review in the side bar), and in the middle of the Review page while
// no minutes are set (Review cannot plan a day without them). In the window the number waits for Apply (applying.tsx), and Review
// plans the day again the next time it opens; in the middle of the page a Start button saves it, so Review does not start on the
// first digit typed. The welcome page asks for the same number with the same box (`MinutesInput`), as one of its optional parts.
//
// The study folder keeps a number for each weekday (the planner reads the day's own); the app now always sets all seven alike.
import { useEffect, useState, type ReactNode } from "react";
import { useDraft } from "../applying.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { useDestination } from "../banner-target.ts";

/** What the minutes count, behind the question mark beside the box's name, the same wherever the box is shown. */
export const DAILY_REVIEW_ABOUT = "Review's questions only: lessons, the review screen and Explore are not counted. 0 means no Review.";

/** The saved minutes and a way to save new ones, which resolves to why they were refused, or null. `minutes` is null until loaded, and stays null while none are set. */
function useDailyMinutes(): { loaded: boolean; minutes: number | null; problem: string | null; save: (minutes: number) => Promise<string | null> } {
  const [loaded, setLoaded] = useState(false);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void window.otto.getGoalsPage().then((page) => {
      if (!current) return;
      setMinutes(oneNumber(page.minutes));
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
    setMinutes(oneNumber(result.page.minutes));
    return null;
  };
  return { loaded, minutes, problem, save };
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

/** The number box with "min" after it. `onValid` is told each whole number typed, and null for anything else. The caller draws its label, for the given id. */
export function MinutesInput({ id, saved, onValid, autoFocus = false, children }: { id: string; saved: number | null; onValid: (minutes: number | null) => void; autoFocus?: boolean; children?: ReactNode }) {
  const [text, setText] = useState(saved === null ? "" : String(saved));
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
        aria-invalid={text !== "" && !validMinutes(text)}
        onChange={(e) => {
          setText(e.target.value);
          onValid(validMinutes(e.target.value) ? Number(e.target.value) : null);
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
    </div>
  );
}

/** The box with its label over it, and what a save answered with under it. */
function MinutesBox({ id, saved, onValid, problem, children }: { id: string; saved: number | null; onValid: (minutes: number | null) => void; problem: string | null; children?: ReactNode }) {
  return (
    <div className="daily-review-time" data-destination="minutes">
      <span className="daily-review-time-name">
        <label htmlFor={id} className="daily-review-time-label">
          Daily review time
        </label>
        <HelpTip label="About: Daily review time" tip={DAILY_REVIEW_ABOUT} />
      </span>
      <MinutesInput id={id} saved={saved} onValid={onValid}>
        {children}
      </MinutesInput>
      {problem !== null && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** The window event sent after the daily review time is saved, so an open Review page can plan its day. */
export const REVIEW_MINUTES_SAVED = "otto-review-minutes-saved";

/** The Review settings window's body: the daily review time, which waits for Apply (Review plans again the next time it opens). */
export function ReviewSettings() {
  const daily = useDailyMinutes();
  const savedText = daily.minutes === null ? "" : String(daily.minutes);
  const [text, setText] = useDraft("review/minutes", savedText, {
    name: "Daily review time",
    same: (a, b) => a.trim() === b.trim() || (validMinutes(a) && validMinutes(b) && Number(a) === Number(b)),
    invalid: (t) => (validMinutes(t) ? null : "Enter a whole number of minutes."),
    save: async (t) => {
      const refused = await daily.save(Number(t));
      if (refused === null) window.dispatchEvent(new Event(REVIEW_MINUTES_SAVED));
      return refused;
    },
  });
  if (!daily.loaded) return null;
  // An empty box is a problem only once the user has typed in it; before any minutes are set it is how the box starts.
  const bad = text !== savedText && !validMinutes(text);
  return (
    <section className="settings-window-section" aria-label="Daily review time">
      <div className="daily-review-time">
        <span className="daily-review-time-name">
          <label htmlFor="review-minutes" className="daily-review-time-label">
            Daily review time
          </label>
          <HelpTip label="About: Daily review time" tip={DAILY_REVIEW_ABOUT} />
        </span>
        <div className="minutes-input">
          <input id="review-minutes" type="number" min={0} step={1} inputMode="numeric" value={text} placeholder="Minutes" aria-invalid={bad} onChange={(e) => setText(e.target.value)} />
          <span className="muted">min</span>
        </div>
        {bad && (
          <p className="problem" role="alert">
            Enter a whole number of minutes.
          </p>
        )}
      </div>
    </section>
  );
}

/** The page's middle while no minutes are set: the question, the box and Start. The saved number lets Review start. */
export function MinutesNeeded({ onSaved }: { onSaved: () => void }) {
  const root = useDestination<HTMLElement>("review");
  const daily = useDailyMinutes();
  const [typed, setTyped] = useState<number | null>(null);
  if (!daily.loaded) return null;
  return (
    <section ref={root} className="review-note label-block review-minutes-needed" aria-label="Minutes needed">
      <h2 className="review-minutes-question">How many minutes a day can you give Review?</h2>
      <MinutesBox id="review-minutes-first" saved={daily.minutes} problem={daily.problem} onValid={setTyped}>
        <button type="button" className="primary" disabled={typed === null} onClick={() => typed !== null && void daily.save(typed).then((refused) => refused === null && onSaved())}>
          Start Review
        </button>
      </MinutesBox>
    </section>
  );
}
