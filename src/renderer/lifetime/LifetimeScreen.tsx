// Stats (the user, 2026-12-14, as "Lifetime stats"; renamed and reworked 2026-12-15, drawn with Astra in
// docs/reviews/stats-consult/): numbers about all the studying since the library began, for fun. The page is one column of sections,
// each a heading over a tray. Study activity leads with the calendar of study time and the time spent on each activity;
// Review has its table of recall on later days beside its cards, and the Library its two pies of notes. Everywhere else a tray holds
// cards: one number,
// drawn large, with what it counts under it and, now and then, one quiet line that puts the number in context. The models' section
// ends with two tables, by model and by job.
// The numbers are worked out by the main process when the page opens (core/lifetime.ts); the page reads them again every minute
// while it is open, so a count it shows does not go stale.
import { useEffect, useState, type ReactNode } from "react";
import { FloatTip } from "../HoverNote.tsx";
import { PageTitle } from "../ModeMark.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { WorkError } from "../WorkButton.tsx";
import { formatDay } from "../format-day.ts";
import { VIEW_INFO } from "../views.ts";
import { ACTIVITIES, IDLE_AFTER_SECONDS, MATURE_DAYS, type LifetimeView, type RetentionRow } from "../../shared/lifetime.ts";
import { ActivityCalendar } from "./ActivityCalendar.tsx";
import { NotesPie, type Slice } from "./NotesPie.tsx";
import { ACTIVITY_LABEL, count, duration, plural, share } from "./words.ts";
import { KeptScroll } from "../KeptScroll.tsx";
import "../courses/plan-yes.css";
import "./lifetime.css";

export { count, duration } from "./words.ts";

/** How often the open page reads the numbers again. */
const REFRESH_MS = 60_000;

/** Words a book's page holds, for the line under the notes' words. */
const WORDS_A_PAGE = 300;
/** Words a token of text stands for, on average, for the line under the tokens written. */
const WORDS_A_TOKEN = 0.75;

const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

const PERIOD_NAME: Record<RetentionRow["period"], string> = { today: "Today", week: "Last 7 days", month: "Last 30 days", all: "All time" };

const STUDY_TIP = (
  <>
    <span className="tip-line">A day starts at 4 a.m. Any study time counts as a day studied.</span>
    <span className="tip-line">Time counts while the window is in front and pauses after {IDLE_AFTER_SECONDS / 60} minutes of inactivity.</span>
    <span className="tip-line">Review counts time on questions and Practice counts time on problems. Conversations and re-teaches count separately.</span>
    <span className="tip-line">Older Review and Practice totals include conversations, re-teaches and time spent reading results.</span>
    <span className="tip-line">Each shade compares that day’s time with your average for the selected activity.</span>
  </>
);

// ---- The parts ----

interface StatProps {
  /** The number, drawn large. */
  figure: string;
  /** What it counts. */
  label: string;
  /** One quiet line that puts the number in context; left out when there is nothing to add. */
  detail?: string | null | undefined;
}

function Stat({ figure, label, detail }: StatProps) {
  return (
    <li className="tray-card stat">
      <span className="stat-figure">{figure}</span>
      <span className="stat-label">{label}</span>
      {detail !== undefined && detail !== null && detail !== "" && <span className="stat-detail">{detail}</span>}
    </li>
  );
}

interface SectionProps {
  title: string;
  tip?: ReactNode;
  /** What stands in the tray before its cards: a calendar, a table, pies. */
  lead?: ReactNode;
  /** The cards; none leaves the grid out. */
  children?: ReactNode;
  /** What stands in the tray after its cards. */
  extra?: ReactNode;
}

function Section({ title, tip, lead, children, extra }: SectionProps) {
  return (
    <section className="tray-section lifetime-section" aria-label={title}>
      <h2 className="tray-head">
        {title}
        {tip !== undefined && <FloatTip tip={tip} label={`About ${title.toLowerCase()}`} />}
      </h2>
      <div className="tray">
        {lead}
        {children !== undefined && <ul className="stat-grid">{children}</ul>}
        {extra}
      </div>
    </section>
  );
}

// ---- The page ----

export function LifetimeScreen() {
  const [view, setView] = useState<LifetimeView | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };
  useEffect(() => {
    // Keep the last good figures during a refresh. A late read must not replace a newer one.
    let latest = 0;
    const read = () => {
      const request = ++latest;
      void window.otto.getLifetime().then((next) => {
        if (request !== latest) return;
        setView(next);
        setFailed(false);
      }, () => {
        if (request === latest) setFailed(true);
      });
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => {
      latest++;
      clearInterval(timer);
    };
  }, [attempt]);

  return (
    <main className="screen lifetime-screen">
      <KeptScroll place={view ? "stats" : null} keep className="panel panel-pad glass" data-design-rules="">
        <PageTitle mode="lifetime">Stats</PageTitle>
        {view === null && (failed ? (
          <PageMessage title="Stats couldn't be opened.">
            <p className="button-row">
              <button type="button" className="quiet" onClick={retry}>Try again</button>
            </p>
          </PageMessage>
        ) : <p className="muted" role="status">Opening Stats…</p>)}
        {view !== null && failed && <WorkError onRetry={retry}>Stats couldn't be updated. These are the last figures available.</WorkError>}
        {view !== null && view.since === null && <PageMessage title="Nothing is counted yet." />}
        {view !== null && view.since !== null && <Stats view={view} />}
      </KeptScroll>
    </main>
  );
}

export function Stats({ view }: { view: LifetimeView }) {
  const { days, app, time, learn, review, practice, library, models } = view;
  const since = view.since ?? view.today;
  const answered = review.right + review.wrong + review.dontKnow;
  const tokensRead = models.inputTokens + models.cacheTokens;
  return (
    <>
      <p className="lifetime-since">Since {formatDay(since)}.</p>

      <Section
        title="Study activity"
        tip={STUDY_TIP}
        lead={view.calendar.length === 0 ? <p className="lifetime-none">No study activity yet.</p> : (
          <>
            <ActivityCalendar days={view.calendar} today={view.today} since={since} />
            <h3 className="tray-group-title">All activity, all time</h3>
          </>
        )}
      >
        <Stat figure={duration(time.studying)} label="Time studying" />
        <Stat figure={duration(days.studied === 0 ? 0 : time.studying / days.studied)} label="Average study day" />
        <Stat figure={duration(time.bestDay?.seconds ?? 0)} label="Most time in one day" detail={time.bestDay === null ? null : formatDay(time.bestDay.day)} />
        <Stat figure={count(days.studied)} label={days.studied === 1 ? "Day studied" : "Days studied"} detail={days.weekday === null ? null : `Most often on ${WEEKDAYS[days.weekday] ?? ""}`} />
        {ACTIVITIES.map((activity) => (
          <Stat key={activity} figure={duration(time.seconds[activity])} label={ACTIVITY_LABEL[activity]} />
        ))}
        <Stat figure={plural(days.currentStreak, "day")} label="Current streak" />
        <Stat figure={plural(days.longestStreak, "day")} label="Longest streak" />
      </Section>

      <Section title="Learn">
        <Stat figure={count(learn.lessonsFinished)} label={learn.lessonsFinished === 1 ? "Lesson finished" : "Lessons finished"} />
        <Stat figure={count(learn.lessonsOpened)} label={learn.lessonsOpened === 1 ? "Lesson opened" : "Lessons opened"} />
        <Stat figure={count(learn.lessonsWritten)} label={learn.lessonsWritten === 1 ? "Lesson written for you" : "Lessons written for you"} />
      </Section>

      <Section
        title="Review"
        lead={
          <div className="review-pair">
            <div>
              <RecallTable rows={review.retention} />
            </div>
            <ul className="stat-grid">
              <Stat
                figure={count(review.answers)}
                label={review.answers === 1 ? "Question answered" : "Questions answered"}
                detail={answered === 0 ? null : `${count(review.right)} right (${share(review.right, answered, 1)}), ${count(review.wrong)} wrong, ${count(review.dontKnow)} “I\u00a0don't\u00a0know”`}
              />
              <Stat figure={count(review.longestRun)} label="Most right answers in a row" />
              <Stat figure={count(review.quizzes)} label={review.quizzes === 1 ? "Quiz started" : "Quizzes started"} />
              <Stat figure={count(review.questionsWritten)} label={review.questionsWritten === 1 ? "Question written for you" : "Questions written for you"} />
              <Stat figure={count(review.replies)} label={review.replies === 1 ? "Reply while talking it through" : "Replies while talking it through"} />
              <Stat figure={count(review.reteaches)} label={review.reteaches === 1 ? "Re-teach finished" : "Re-teaches finished"} />
            </ul>
          </div>
        }
      />

      <Section title="Practice">
        <Stat figure={count(practice.finished)} label={practice.finished === 1 ? "Problem finished" : "Problems finished"} />
        <Stat figure={count(practice.solved)} label="Solved on your own" />
        <Stat figure={count(practice.withHelp)} label="Solved with help" />
        <Stat figure={count(practice.missed)} label="Missed" />
        <Stat figure={count(practice.hints)} label={practice.hints === 1 ? "Hint asked for" : "Hints asked for"} />
        <Stat figure={count(practice.problemsWritten)} label={practice.problemsWritten === 1 ? "Problem written for you" : "Problems written for you"} />
        <Stat figure={count(practice.conversations)} label={practice.conversations === 1 ? "Talk about a problem" : "Talks about a problem"} />
      </Section>

      <Section title="Library" lead={<NotePies view={view} />}>
        <Stat figure={count(library.courses)} label={library.courses === 1 ? "Course" : "Courses"} />
        <Stat figure={count(library.goals)} label={library.goals === 1 ? "Schedule" : "Schedules"} />
        <Stat figure={count(library.words)} label="Words in your notes" detail={library.words >= WORDS_A_PAGE ? `About ${plural(Math.round(library.words / WORDS_A_PAGE), "page")} of a book` : null} />
        <Stat figure={count(library.notesWritten)} label={library.notesWritten === 1 ? "Note written for you" : "Notes written for you"} />
        <Stat figure={count(library.notesOpened)} label={library.notesOpened === 1 ? "Note opened" : "Notes opened"} />
        <Stat figure={count(library.figures)} label={library.figures === 1 ? "Figure drawn" : "Figures drawn"} />
        <Stat figure={count(library.files)} label={library.files === 1 ? "File given to your courses" : "Files given to your courses"} />
        <Stat figure={count(library.containers)} label={library.containers === 1 ? "Container the app built" : "Containers the app built"} />
      </Section>

      <Section title="App use">
        <Stat figure={count(days.sinceStart)} label={days.sinceStart === 1 ? "Day since your library began" : "Days since your library began"} />
        <Stat figure={count(days.opened)} label={days.opened === 1 ? "Day the app was opened" : "Days the app was opened"} />
        <Stat figure={count(app.opens)} label={app.opens === 1 ? "Time the app was opened" : "Times the app was opened"} detail={app.versions > 1 ? `In ${count(app.versions)} versions of the app` : null} />
        <Stat
          figure={count(app.pagesOpened)}
          label={app.pagesOpened === 1 ? "Page opened from the side bar" : "Pages opened from the side bar"}
          detail={app.favouritePage === null ? null : `Most often ${VIEW_INFO[app.favouritePage.view as keyof typeof VIEW_INFO]?.label ?? app.favouritePage.view} (${count(app.favouritePage.count)})`}
        />
      </Section>

      <Section title="Models" extra={<ModelTables view={view} />}>
        <Stat figure={count(models.calls)} label={models.calls === 1 ? "Call made" : "Calls made"} detail={models.failed > 0 ? `${count(models.failed)} of them did not finish` : null} />
        <Stat figure={count(tokensRead)} label="Tokens read" detail={models.cacheTokens > 0 ? `${count(models.cacheTokens)} of them through the cache` : null} />
        <Stat figure={count(models.outputTokens)} label="Tokens written" detail={models.outputTokens > 0 ? `About ${count(Math.round(models.outputTokens * WORDS_A_TOKEN))} words` : null} />
        <Stat figure={duration(models.seconds)} label="Time the models worked" detail={models.longestSeconds > 0 ? `Longest call: ${duration(models.longestSeconds)}` : null} />
        {models.busiest !== null && <Stat figure={count(models.busiest.count)} label={models.busiest.count === 1 ? "Call on the busiest day" : "Calls on the busiest day"} detail={formatDay(models.busiest.day)} />}
      </Section>
    </>
  );
}

/** Recall on later days, by period, with what the model expected: the head of Review's tray. */
function RecallTable({ rows }: { rows: RetentionRow[] }) {
  const heading = (
    <h3 className="tray-group-title lifetime-subhead">
      Recall on later days
      <FloatTip tip="Only your first answer each day counts, starting the day after you began the note. “I don't know” counts as wrong." label="About recall on later days" />
    </h3>
  );
  if (rows.every((r) => r.total === 0)) {
    return (
      <>
        {heading}
        <p className="lifetime-none">No answers on later days yet.</p>
      </>
    );
  }
  return (
    <>
      {heading}
      <div className="lifetime-table recall-table">
        <table className="plan-table">
          <thead>
            <tr>
              <th scope="col" className="plan-col-name">
                Period
              </th>
              <th scope="col" className="num">
                Answers
              </th>
              <th scope="col" className="num">
                Right
              </th>
              <th scope="col" className="num">
                % right
              </th>
              <th scope="col" className="num">
                <span className="plan-col-title">
                  Expected
                  <FloatTip tip="The average chance of a right answer that the memory model gave just before these answers." label="About expected" />
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.period}>
                <th scope="row" className="plan-name">
                  {PERIOD_NAME[r.period]}
                </th>
                <td className="num">{count(r.total)}</td>
                <td className="num">{count(r.right)}</td>
                <td className="num">{share(r.right, r.total, 1)}</td>
                <td className="num">{r.expected === null ? "—" : share(r.expected, 1, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The Library's notes by Review status and by depth: two pies under one count of the notes. */
function NotePies({ view }: { view: LifetimeView }) {
  const { notes, memory, depths } = view.library;
  if (notes === 0) return <p className="lifetime-none">No notes yet.</p>;
  const status: Slice[] = [
    { key: "reference", name: "Reference", count: memory.reference, fill: "ref" },
    { key: "not-started", name: "Not started", count: memory.notStarted, fill: "none" },
    { key: "awaiting", name: "Awaiting first review", count: memory.learning, fill: "1" },
    { key: "missed", name: "Missed last time", count: memory.relearning, fill: "2", striped: true },
    { key: "young", name: `Right, lasts under ${MATURE_DAYS} days`, count: memory.young, fill: "2" },
    { key: "mature", name: `Right, lasts ${MATURE_DAYS}+ days`, count: memory.mature, fill: "3" },
  ];
  const depth: Slice[] = [
    { key: "reference", name: "Reference", count: depths.Reference, fill: "ref" },
    { key: "recognize", name: "Recognize", count: depths.Recognize, fill: "1" },
    { key: "understand", name: "Understand", count: depths.Understand, fill: "2" },
    { key: "apply", name: "Apply", count: depths.Apply, fill: "3" },
    ...(depths.none > 0 ? [{ key: "none", name: "In no course", count: depths.none, fill: "none" } as const] : []),
  ];
  return (
    <>
      <h3 className="tray-group-title">
        Notes <span className="count">({count(notes)})</span>
      </h3>
      <div className="pie-pair">
        <NotesPie
          title="Review status"
          hue="--st-review"
          slices={status}
          tip={
            <>
              <span className="tip-line">After a right answer, a note lasts as long as it should keep at least a 90% chance of a right answer.</span>
              <span className="tip-line">A wrong answer or “I don't know” puts a note in Missed last time. Review never asks about a Reference note.</span>
            </>
          }
        />
        <NotesPie
          title="Depth"
          hue="--st-depth"
          slices={depth}
          tip={
            <>
              <span className="tip-line">Each note counts once, at the highest depth any of its courses asks for.</span>
              <span className="tip-line">
                <b>Reference:</b> you look it up when you need it.
              </span>
              <span className="tip-line">
                <b>Recognize:</b> you can say what it is.
              </span>
              <span className="tip-line">
                <b>Understand:</b> you can explain how and why.
              </span>
              <span className="tip-line">
                <b>Apply:</b> you can use it on new problems.
              </span>
            </>
          }
        />
      </div>
    </>
  );
}

/** The calls by model and by job: two tables under the models' cards. */
function ModelTables({ view }: { view: LifetimeView }) {
  const { byModel, byJob } = view.models;
  if (byModel.length === 0) return null;
  return (
    <div className="lifetime-tables">
      <div className="lifetime-table">
        <table className="plan-table">
          <thead>
            <tr>
              <th scope="col" className="plan-col-name">
                Model
              </th>
              <th scope="col" className="num">
                Calls
              </th>
              <th scope="col" className="num">
                Tokens read
              </th>
              <th scope="col" className="num">
                Tokens written
              </th>
              <th scope="col" className="num">
                Time
              </th>
            </tr>
          </thead>
          <tbody>
            {byModel.map((m) => (
              <tr key={`${m.provider}/${m.model}`}>
                <th scope="row" className="plan-name">
                  {m.name}
                </th>
                <td className="num">{count(m.calls)}</td>
                <td className="num">{count(m.inputTokens + m.cacheTokens)}</td>
                <td className="num">{count(m.outputTokens)}</td>
                <td className="num">{duration(m.seconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="lifetime-table">
        <table className="plan-table">
          <thead>
            <tr>
              <th scope="col" className="plan-col-name">
                Job
              </th>
              <th scope="col" className="num">
                Calls
              </th>
              <th scope="col" className="num">
                Tokens
              </th>
            </tr>
          </thead>
          <tbody>
            {byJob.map((j) => (
              <tr key={j.job}>
                <th scope="row" className="plan-name">
                  {j.label}
                </th>
                <td className="num">{count(j.calls)}</td>
                <td className="num">{count(j.tokens)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
