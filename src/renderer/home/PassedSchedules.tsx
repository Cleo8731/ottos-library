// Home's banner the day after a practice schedule's day (RD-55): one thin line, "Final exam was on 14 January.", with Set new date, and an X at the
// end that ends the schedule. What the schedule raised in Review has stopped from that day whatever the answer. Set new date opens a date box
// in the same line, and the schedule goes on to the date saved, with the skills it covers. An ended schedule waits in Practice's archive.
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PassedSchedule, ScheduleResult } from "../../shared/practice-schedule.ts";
import { formatDay } from "../format-day.ts";
import { ICON } from "../icons.tsx";
import { useLasting } from "../lasting.ts";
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
  // null shows the question. An empty string shows a date field awaiting a day.
  const [date, setDate] = useLasting<string | null>(`expired/${schedule.goalId}/${schedule.dueDate}`, null);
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
      setDate(null);
      onAnswered();
    } catch {
      setProblem("The change could not be saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const cancel = (): void => {
    if (busy) return;
    setDate(null);
    setProblem(null);
    requestAnimationFrame(() => opener.current?.focus());
  };
  return (
    <section className="banner is-expired" aria-label={`${schedule.name} has passed its date`}>
      <p className="banner-question">
        <b className="banner-name">{schedule.name}</b> was on {formatDay(schedule.dueDate)}.
      </p>
      {date !== null ? (
        <form
          className="banner-actions banner-date"
          noValidate
          onKeyDown={(e) => {
            if (e.key === "Escape") cancel();
          }}
          onSubmit={(e) => {
            e.preventDefault();
            if (date) void run(() => actions.setDay(schedule.goalId, date));
          }}
        >
          <label htmlFor={`new-date-${schedule.goalId}`}>New date</label>
          <input
            id={`new-date-${schedule.goalId}`}
            type="date"
            min={today}
            autoFocus
            disabled={busy}
            value={date}
            onChange={(e) => {
              setProblem(null);
              setDate(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !date) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
          />
          <button type="button" className="quiet" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="quiet" disabled={busy || date === ""}>
            Save the date
          </button>
        </form>
      ) : (
        <div className="banner-actions">
          <button
            ref={opener}
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() => {
              setProblem(null);
              setDate("");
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
