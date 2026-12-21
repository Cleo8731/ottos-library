// The sitting's own result stays above the live choices from today's plan.
import type { EndSummary } from "../../shared/review-session.ts";
import { PageMessage } from "../PageMessage.tsx";
import { WorkError } from "../WorkButton.tsx";
import { showReview } from "../nav.ts";
import { Count, estimate, Extras, ReviewNotices, useStartReview } from "./ReviewParts.tsx";

export function EndCard({ end, openFailure }: { end: EndSummary; openFailure: (id?: string) => void }) {
  const { button, busy, problem } = useStartReview(() => showReview());
  const { courseCode, courseName, answered, right, skipped, earlierReviewed, kind, today, left, other, keepGoing } = end;
  const name = courseName ?? "Mixed review";
  const extra = kind === "extra";
  const unfinished = left.questions > 0;
  const remaining = unfinished ? left : other;
  const where = courseName ? `in ${name}` : "today";
  const label = unfinished ? `${extra ? "Extra questions" : "Questions"} left ${where}` : "Questions left in other courses";
  const request = { studyDay: today, courseCode };
  return <PageMessage className="review-end" title={name} label="The end of the sitting">
    {answered > 0 ? (
      <p>{right} of {answered} {answered === 1 ? "answer" : "answers"} right</p>
    ) : earlierReviewed ? (
      <p>Earlier answers reviewed<Count n={earlierReviewed} /></p>
    ) : (
      <p>{!skipped && end.how === "nothing_asked" ? "No questions were available." : "No questions answered."}</p>
    )}
    {!!skipped && <p>Skipped<Count n={skipped} /></p>}
    {end.how === "conversation_skipped" && <p>Your unclear answers are saved.</p>}
    {remaining.questions > 0 ? (
      <p className="review-left">{label}<Count n={remaining.questions} /><br />{estimate(remaining.minutes)}</p>
    ) : end.planDone && <p className="review-left">Today's plan is done.</p>}
    <div className="button-row review-actions-row">
      {unfinished && button(extra ? { ...request, kind: "extra", continueId: end.sessionId } : { ...request, kind: "planned" },
        "Continue quiz", `Continue quiz, ${name}`)}
      <button type="button" className="primary" disabled={busy} onClick={() => showReview()}>Done</button>
    </div>
    {keepGoing && <div className="review-more">
      <p>More questions due{courseName && ` in ${courseName}`}</p>
      <Extras button={button} {...request} name={name} count={keepGoing.available} />
    </div>}
    <div className="review-details">
      {problem && <WorkError>{problem}</WorkError>}
      <ReviewNotices failure={end.failure} held={end.held} open={openFailure}
        {...(courseCode ? { course: { code: courseCode, name } } : {})} />
    </div>
  </PageMessage>;
}
