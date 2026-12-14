// The writing progress of one subject (M31, M28.4): how many notes are written, how many are
// not written yet (they are in the Library as shells until the user gets close to them), what is
// being written now, and any note that could not be written, with why. The user can send that
// note back for another try or drop its concept. "Write more now" writes the next notes sooner than
// the app would, or all of them, for a day with usage to spare.
// The card says what the user can act on. The app's own order of work (which notes wait their turn, and
// for what) is not said here (the user, 2026-12-13).
import { useState } from "react";
import { writingMinutes, type LibrarianPause, type QueueItemView, type SubjectCourse } from "../../shared/courses.ts";
import { HelpTip } from "../HelpTip.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";

/**
 * The notes a course will write (a dropped concept or one the Library already has is not counted): how many
 * are written, how many are not written yet (not released for writing, waiting their turn or being written),
 * how many are being written or waiting their turn, and how many could not be written.
 */
export function writingCounts(course: SubjectCourse): { written: number; total: number; failed: number; notWritten: number; onTheWay: number } {
  const items = notesToWrite(course);
  const written = items.filter((q) => q.status === "done").length;
  const failed = items.filter((q) => q.status === "failed").length;
  return {
    written,
    total: items.length,
    failed,
    notWritten: items.length - written - failed,
    onTheWay: items.filter((q) => q.status === "queued" || q.status === "writing").length,
  };
}

function notesToWrite(course: SubjectCourse): QueueItemView[] {
  return course.queue.filter((q) => q.status !== "dropped" && q.status !== "existing");
}

/**
 * "Write more now" shows while the course has notes not written yet. `pause`: why the
 * Librarian is waiting (the usage stop, or Claude's own limit), shown here too so the user sees why notes wait.
 * `atOnce`: how many notes are written at the same time now.
 */
export function Progress({ course, pause, atOnce }: { course: SubjectCourse; pause: LibrarianPause | null; atOnce: number }) {
  const items = notesToWrite(course);
  const { written, notWritten } = writingCounts(course);
  const now = items.filter((q) => q.status === "writing");
  const failed = items.filter((q) => q.status === "failed");
  const waiting = items.filter((q) => q.status === "queued");
  // Notes "Write more now" can still ask for: shells, and notes the app queued by itself.
  const askable = items.filter((q) => q.status === "shell" || (q.status === "queued" && !q.asked));
  // Notes Write more now asked for that have not started: what "Put them back" returns.
  const askedWaiting = waiting.filter((q) => q.asked && !q.urgent);
  const share = (n: number): number => (items.length === 0 ? 0 : (n / items.length) * 100);
  const percent = items.length === 0 ? 100 : Math.round(share(written));

  return (
    <div className="progress">
      <p className="progress-count">
        <b>{course.stage === "done" ? `All ${items.length} notes written` : `${written} ${written === 1 ? "note" : "notes"} written`}</b>
        {notWritten > 0 && `, ${notWritten} not written yet`}
        {failed.length > 0 && `, ${failed.length} not ready`}
      </p>
      {/* The written notes fill the bar from the left; the notes being written now follow them in amber, the colour of the dots of "Being written now". */}
      <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}% written${now.length > 0 ? `, ${now.length} being written now` : ""}`}>
        <div className="bar-fill" style={{ width: `${items.length === 0 ? 100 : share(written)}%` }} />
        {now.length > 0 && <div className="bar-writing" style={{ width: `${share(now.length)}%` }} />}
      </div>
      {notWritten > 0 && course.keepAhead !== null && (
        <p className="muted written-ahead with-tip">
          {course.writtenUnstarted} of the written notes {course.writtenUnstarted === 1 ? "is for a concept" : "are for concepts"} you have not started yet.
          <HelpTip label="About: which notes are written" tip={`The app keeps notes written for the next ${course.keepAhead} concepts you have not started, and writes one more each time you start a concept. Every concept is in the Library already.`} />
        </p>
      )}

      {(askable.length > 0 || askedWaiting.length > 0) && <WriteMore subject={course.code} canAsk={askable} asked={askedWaiting} atOnceNow={atOnce} pastStop={pause?.why === "usage_stop"} />}

      {now.length > 0 && (
        <div className="writing-now">
          <p className="muted" id={`writing-now-${course.code}`}>
            Being written now
          </p>
          <ul aria-labelledby={`writing-now-${course.code}`}>
            {now.map((q) => (
              <li key={q.key}>
                <span className="dot" aria-hidden="true" />
                <b>{q.title}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
      <HeldLine pause={pause} waiting={waiting} />

      {failed.map((q) => (
        <FailedNote key={q.key} subject={course.code} item={q} />
      ))}
    </div>
  );
}

function FailedNote({ subject, item }: { subject: string; item: QueueItemView }) {
  const retry = useWork(`write-again/${subject}/${item.key}`);
  return (
    <div className="failed" role="group" aria-label={`${item.title} is not ready`}>
      <p className="failed-title">
        <b>{item.title}</b> is not ready.
      </p>
      {item.problem !== null && <p>{item.problem}</p>}
      <p className="muted">Notes that build on this one wait for it. You can send it back for another try, or drop the concept and the notes after it go on without it.</p>
      <div className="button-row">
        <WorkButton className="quiet" working={retry.working} workingLabel="Writing this note again…" failed={retry.error !== null} doneLabel="Started" onClick={() => void retry.run(() => window.otto.retryNote(subject, item.key))}>
          Try again
        </WorkButton>
        <button type="button" className="quiet" disabled={retry.working} onClick={() => void window.otto.dropNote(subject, item.key)}>
          Drop this concept
        </button>
      </div>
      {retry.error !== null && <WorkError>{retry.error}</WorkError>}
    </div>
  );
}

/** "1 minute", "3 minutes". */
const inMinutes = (n: number): string => `${n} ${n === 1 ? "minute" : "minutes"}`;

/** The number the "at a time" box shows each time it is drawn (the user, 2026-12-12). */
const AT_A_TIME_SHOWN = 4;

/**
 * Why notes that should be written are not: Claude's own limit (or a sign-in problem) holds every note; the
 * usage stop holds only the notes the app writes by itself, since the notes the user asks for start anyway
 * ("Write more now" says so while the stop holds).
 */
function HeldLine({ pause, waiting }: { pause: LibrarianPause | null; waiting: readonly QueueItemView[] }) {
  if (pause === null || waiting.length === 0) return null;
  if (pause.why !== "usage_stop") return <p className="held">Nothing is being written now. {pause.text}</p>;
  if (waiting.every((q) => q.asked)) return null;
  return <p className="held">{pause.text}</p>;
}

/**
 * "Write more now": the user picks how many more notes to write now, in teaching order, or all of them. Each
 * press asks for the next notes nobody has asked for yet, on top of those already asked for, and the box says
 * how many those are, with a way to put them back. The number is the user's; the field only stops at the
 * number of notes left to ask for. Notes asked for here start even past the usage stop (the user, 2026-11-28).
 * A second box says how many notes are written at the same time. It shows 4 each time and has no upper bound; the
 * number of the latest press holds for every note asked for (the user, 2026-12-12). `canAsk`: the notes that can
 * still be asked for, in teaching order; `asked`: those asked for that have not started; `atOnceNow`: how many
 * notes are written at the same time now; `pastStop`: the usage stop holds the app's own writing now, so the
 * box says that these notes start anyway.
 */
function WriteMore({ subject, canAsk, asked, atOnceNow, pastStop }: { subject: string; canAsk: readonly QueueItemView[]; asked: readonly QueueItemView[]; atOnceNow: number; pastStop: boolean }) {
  const askable = canAsk.length;
  const askedWaiting = asked.length;
  const [text, setText] = useState(String(Math.min(10, Math.max(1, askable))));
  const [atOnceText, setAtOnceText] = useState(String(AT_A_TIME_SHOWN));
  const typed = Number.parseInt(text, 10);
  const count = Number.isInteger(typed) && typed >= 1 ? Math.min(typed, askable) : null;
  const typedAtOnce = Number(atOnceText);
  const atOnce = Number.isSafeInteger(typedAtOnce) && typedAtOnce >= 1 ? typedAtOnce : null;
  const minutes = (n: number): number => writingMinutes(canAsk.slice(0, n), atOnce ?? AT_A_TIME_SHOWN);
  const askedMinutes = writingMinutes(asked, atOnceNow);
  const writeSome = useWork(`write-some/${subject}`);
  const writeAll = useWork(`write-all/${subject}`);
  const writeFailure = writeSome.error ?? writeAll.error;
  const more = askedWaiting > 0 ? " more" : "";

  return (
    <div className="write-more" role="group" aria-label="Write more notes now">
      <p className="write-more-title">
        <b>Write more now</b>
      </p>
      {askedWaiting > 0 && (
        <div className="write-more-asked" role="status">
          <p>
            <b>{askedWaiting}</b> {askedWaiting === 1 ? "note you asked for has" : "notes you asked for have"} not started yet: about {inMinutes(askedMinutes)}, {atOnceNow} at a time.
          </p>
          <button type="button" className="quiet small" onClick={() => void window.otto.putBackMore(subject)}>
            Put {askedWaiting === 1 ? "it" : "them"} back
          </button>
        </div>
      )}
      {askable > 0 && (
        <>
          <div className="write-more-row">
            <label>
              Write the next{" "}
              <input type="number" min={1} max={askable} value={text} onChange={(e) => setText(e.target.value)} aria-label="How many more notes to write now" />
              {more} {count === 1 ? "note" : "notes"},
            </label>
            <label>
              <input type="number" min={1} value={atOnceText} onChange={(e) => setAtOnceText(e.target.value)} aria-label="How many notes to write at the same time" /> at a time
            </label>
            <HelpTip label="About: notes at a time" tip="Each note that is being written takes about 140 MB of this computer's memory. If your plan's usage runs out while notes are being written, those notes start again later." />
            <WorkButton className="quiet" working={writeSome.working} workingLabel="Starting the notes…" failed={writeSome.error !== null} doneLabel="Started" disabled={count === null || atOnce === null || writeAll.working} onClick={() => count !== null && atOnce !== null && void writeSome.run(() => window.otto.writeMore(subject, count, atOnce))}>
              Write {count ?? ""}
              {more}
            </WorkButton>
            {/* "Write all" shows only while it would start more notes than the button before it. */}
            {askable > 1 && (count !== askable || writeAll.working) && (
              <WorkButton className="quiet" working={writeAll.working} workingLabel="Starting the notes…" failed={writeAll.error !== null} doneLabel="Started" disabled={atOnce === null || writeSome.working} onClick={() => atOnce !== null && void writeAll.run(() => window.otto.writeMore(subject, askable, atOnce))}>
                Write all {askable}
                {more}
              </WorkButton>
            )}
          </div>
          {writeFailure !== null && <WorkError>{writeFailure}</WorkError>}
          <p className="muted">
            About {inMinutes(minutes(count ?? askable))}
            {count !== null && count < askable && minutes(askable) !== minutes(count) ? `, or about ${inMinutes(minutes(askable))} for all ${askable}` : ""}.{pastStop ? " They start even though the usage stop is on." : ""}
          </p>
        </>
      )}
    </div>
  );
}
