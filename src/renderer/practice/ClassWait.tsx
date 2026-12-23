// A skill of a course learned in class waits until the class has covered its topic. The learner may start the topic before that, from the
// skill's row on Waiting to join New and on a schedule.
import { CalendarClock, Play, TriangleAlert } from "lucide-react";
import type { PracticeWaitingRow } from "../../shared/practice-lists.ts";
import { formatDay } from "../format-day.ts";
import { useWork } from "../WorkButton.tsx";
import { withCause, type Act, type Mark } from "./CardMarks.tsx";

type Topic = NonNullable<PracticeWaitingRow["topic"]>;

/** The mark and the action of a row that waits for `topic`; neither for a row that waits for no topic. The topic belongs to the course that supplies it, even for a shared ladder. */
export function useClassWait(topic: Topic | null): { mark: Mark | null; act: Act | null } {
  const start = useWork(topic === null ? "timetable-start" : `timetable-start/${topic.subject}/${topic.id}`);
  if (topic === null) return { mark: null, act: null };
  return {
    mark:
      start.error !== null
        ? { icon: TriangleAlert, tone: "bad", tip: withCause("This topic could not be started", start.error) }
        : { icon: CalendarClock, tone: "wait", tip: `Joins New on ${formatDay(topic.day)}, once your class has covered “${topic.title}”.` },
    act: {
      icon: Play,
      tip: start.working ? "The topic is being started." : "Start this topic now, before your class covers it.",
      working: start.working,
      onPress: () => void start.run(() => window.otto.startTimetableTopic(topic.subject, topic.id)),
    },
  };
}
