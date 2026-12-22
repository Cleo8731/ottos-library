import type { PracticeWaitingRow } from "../../shared/practice-lists.ts";
import { formatDay } from "../goals/format-day.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";

export function classWaitText(topic: NonNullable<PracticeWaitingRow["topic"]>): string {
  return `Joins New on ${formatDay(topic.day)}, once your class has covered “${topic.title}”`;
}

/** The topic belongs to the course that supplies it, even for a shared ladder. */
export function StartTopic({ subject, topicId }: { subject: string; topicId: number }) {
  const start = useWork(`timetable-start/${subject}/${topicId}`);
  return (
    <>
      <WorkButton className="quiet small" data-arrow-item="" working={start.working} workingLabel="Starting…" tick={false} onClick={() => void start.run(() => window.otto.startTimetableTopic(subject, topicId))}>
        Start the topic now
      </WorkButton>
      {start.error !== null && <WorkError>{start.error}</WorkError>}
    </>
  );
}
