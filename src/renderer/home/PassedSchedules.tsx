// Home's banner the day after a practice schedule's day (RD-55): one thin line, "Final exam was on 14 January.", with Set new date, and an X at the
// end that ends the schedule. What the schedule raised in Review has stopped from that day whatever the answer. Set new date opens a date field
// in the same line, and the schedule goes on to the day picked there, with the skills it covers. An ended schedule waits in Practice's archive.
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PassedSchedule, ScheduleResult } from "../../shared/practice-schedule.ts";
import { DayField } from "../DayField.tsx";
import { formatDay } from "../format-day.ts";
import { ICON } from "../icons.tsx";
import "../banners.css";

/** What the banner can do. Each call is one saved change. */
export interface PassedActions {
  setDay(goalId: number, day: string): Promise<ScheduleResult>;
  end(goalId: number): Promise<ScheduleResult>;
}

interface BannerProps {
  schedule: PassedSchedule;
  today: string;
  actions: PassedActions;
  /** Called when the user has answered. */
  onAnswered: () => void;
}

export function PassedScheduleBanner({ schedule, today, actions, onAnswered }: BannerProps) {
  // The question gives way to a date field once the user asks for a new day.
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Runs one change; on a refusal the reason shows and the banner stays where it was. */
  async function run(change: () => Promise<ScheduleResult>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await change();
      if (!result.ok) return setProblem(result.reason);
      setAsking(false);
      onAnswered();
    } catch {
      setProblem("The change could not be saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const close = (byKey: boolean): void => {
    if (busy) return;
    setAsking(false);
    setProblem(null);
    if (byKey) requestAnimationFrame(() => opener.current?.focus());
  };
  return (
    <section className="banner is-expired" aria-label={`${schedule.name} has passed its date`}>
      <p className="banner-question">
        <b className="banner-name">{schedule.name}</b> was on {formatDay(schedule.dueDate)}.
      </p>
      {asking ? (
        <div className="banner-actions banner-date">
          <label htmlFor={`new-date-${schedule.goalId}`}>New date</label>
          <DayField id={`new-date-${schedule.goalId}`} opens day="" min={today} disabled={busy} onDay={(day) => void run(() => actions.setDay(schedule.goalId, day))} onLeave={close} />
        </div>
      ) : (
        <div className="banner-actions">
          <button
            ref={opener}
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() => {
              setProblem(null);
              setAsking(true);
            }}
          >
            Set new date
          </button>
          <button type="button" className="banner-close" disabled={busy} aria-label="End this schedule" title="End this schedule" onClick={() => void run(() => actions.end(schedule.goalId))}>
            <X {...ICON} size={16} />
          </button>
        </div>
      )}
      {problem !== null && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/** Home's banners for every schedule whose day has passed and that the user has not answered. */
export function PassedSchedules() {
  const [passed, setPassed] = useState<PassedSchedule[]>([]);
  const [today, setToday] = useState("");
  const load = useCallback((): void => {
    void window.otto.getPassedSchedules().then(setPassed);
  }, []);
  useEffect(() => {
    load();
    void window.otto.getAppInfo().then((i) => setToday(i.studyDay));
    return window.otto.onPracticeSchedulesChanged(load);
  }, [load]);
  if (passed.length === 0) return null;
  const actions: PassedActions = {
    setDay: (goalId, day) => window.otto.setScheduleDay(goalId, day),
    end: (goalId) => window.otto.endPracticeSchedule(goalId, true),
  };
  return (
    <div className="banners">
      {passed.map((s) => (
        <PassedScheduleBanner key={s.goalId} schedule={s} today={today} actions={actions} onAnswered={load} />
      ))}
    </div>
  );
}
