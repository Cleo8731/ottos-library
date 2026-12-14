// Lifetime stats (the user, 2026-12-14): numbers about all the studying since the library began, for fun. The page is one column of
// sections, each a heading over a tray of cards; a card is one number, drawn large, with what it counts under it and, now and then,
// one quiet line that puts the number in context. The models' section ends with two tables, by model and by job.
// The numbers are worked out by the main process when the page opens (core/lifetime.ts); the page reads them again every minute
// while it is open, so a count it shows does not go stale.
import { useEffect, useState, type ReactNode } from "react";
import { HelpTip } from "../HelpTip.tsx";
import { PageTitle } from "../ModeMark.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { formatDay } from "../goals/format-day.ts";
import { VIEW_INFO } from "../views.ts";
import { IDLE_AFTER_SECONDS, type LifetimeView } from "../../shared/lifetime.ts";
import "../courses/plan-yes.css";
import "./lifetime.css";

/** How often the open page reads the numbers again. */
const REFRESH_MS = 60_000;

/** Words a book's page holds, for the line under the notes' words. */
const WORDS_A_PAGE = 300;
/** Words a token of text stands for, on average, for the line under the tokens written. */
const WORDS_A_TOKEN = 0.75;

// ---- Numbers in words ----

/** A count as it is read: "1,284", and "3.4 million" from a million on. */
export function count(n: number): string {
  if (n >= 1_000_000) return new Intl.NumberFormat("en", { notation: "compact", compactDisplay: "long", maximumFractionDigits: 1 }).format(n);
  return Math.round(n).toLocaleString("en");
}

/** A length of time as it is read: "45 min", "3 h 20 min", "2 days 4 h"; "0 min" for none. */
export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return seconds > 0 && minutes === 0 ? "under 1 min" : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days} days` : `${days} days ${hours % 24} h`;
}

/** An hour of the clock as it is read: "9 a.m.", "12 noon", "9 p.m.". */
export function hourWords(hour: number): string {
  if (hour === 0) return "midnight";
  if (hour === 12) return "12 noon";
  return hour < 12 ? `${hour} a.m.` : `${hour - 12} p.m.`;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;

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

function Section({ title, tip, children, extra }: { title: string; tip?: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="tray-section lifetime-section" aria-label={title}>
      <h2 className="tray-head">
        {title}
        {tip !== undefined && <HelpTip tip={tip} label={`About ${title.toLowerCase()}`} />}
      </h2>
      <div className="tray">
        <ul className="stat-grid">{children}</ul>
        {extra}
      </div>
    </section>
  );
}

// ---- The page ----

export function LifetimeScreen() {
  const [view, setView] = useState<LifetimeView | null>(null);
  useEffect(() => {
    let live = true;
    const read = (): void => void window.otto.getLifetime().then((v) => live && setView(v));
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <main className="screen lifetime-screen">
      <div className="panel panel-pad glass" data-design-rules>
        <PageTitle mode="lifetime">Lifetime stats</PageTitle>
        {view !== null && view.since === null && <PageMessage title="Nothing is counted yet." />}
        {view !== null && view.since !== null && <Stats view={view} />}
      </div>
    </main>
  );
}

export function Stats({ view }: { view: LifetimeView }) {
  const { days, app, time, learn, review, practice, library, models } = view;
  const answered = review.right + review.wrong + review.dontKnow;
  const tokensRead = models.inputTokens + models.cacheTokens;
  const places = time.byPlace.filter((p) => p.seconds >= 60);
  return (
    <>
      <p className="lifetime-since">Since {formatDay(view.since ?? view.today)}.</p>

      <Section title="Your days">
        <Stat figure={count(days.sinceStart)} label={days.sinceStart === 1 ? "Day since your library began" : "Days since your library began"} />
        <Stat figure={count(days.studied)} label={days.studied === 1 ? "Day you studied" : "Days you studied"} detail={days.opened > days.studied ? `The app was open on ${plural(days.opened, "day")}` : null} />
        <Stat figure={plural(days.currentStreak, "day")} label="Current streak" />
        <Stat figure={plural(days.longestStreak, "day")} label="Longest streak" />
        {days.busiest !== null && <Stat figure={count(days.busiest.count)} label="Lessons, answers and problems on your busiest day" detail={formatDay(days.busiest.day)} />}
        {days.weekday !== null && <Stat figure={WEEKDAYS[days.weekday] ?? ""} label="The day of the week you study most" />}
        {days.hour !== null && <Stat figure={hourWords(days.hour)} label="The hour you study most" />}
        <Stat figure={count(app.opens)} label={app.opens === 1 ? "Time the app was opened" : "Times the app was opened"} detail={app.versions > 1 ? `In ${count(app.versions)} versions of the app` : null} />
        <Stat
          figure={count(app.pagesOpened)}
          label="Pages opened from the side bar"
          detail={app.favouritePage === null ? null : `Most often ${VIEW_INFO[app.favouritePage.view as keyof typeof VIEW_INFO]?.label ?? app.favouritePage.view} (${count(app.favouritePage.count)})`}
        />
      </Section>

      <Section title="Time" tip={`Counted from version 0.21.0 of the app, while its window is in front and you have used it in the last ${IDLE_AFTER_SECONDS / 60} minutes.`}>
        <Stat figure={duration(time.studying)} label="Time studying" detail="In Learn, Review, Practice, Explore and the Library" />
        <Stat figure={duration(time.inApp)} label="Time in the app" detail={time.countedSince === null ? null : `Counted since ${formatDay(time.countedSince)}`} />
        {time.bestDay !== null && <Stat figure={duration(time.bestDay.seconds)} label="Most time studying in one day" detail={formatDay(time.bestDay.day)} />}
        {places.map((p) => (
          <Stat key={p.place} figure={duration(p.seconds)} label={`In ${VIEW_INFO[p.place].label === "Library" ? "the Library" : VIEW_INFO[p.place].label}`} />
        ))}
      </Section>

      <Section title="Learn">
        <Stat figure={count(learn.lessonsFinished)} label={learn.lessonsFinished === 1 ? "Lesson finished" : "Lessons finished"} />
        <Stat figure={count(learn.lessonsOpened)} label={learn.lessonsOpened === 1 ? "Lesson opened" : "Lessons opened"} />
        <Stat figure={count(learn.lessonsWritten)} label={learn.lessonsWritten === 1 ? "Lesson written for you" : "Lessons written for you"} />
      </Section>

      <Section title="Review">
        <Stat figure={count(review.answers)} label={review.answers === 1 ? "Question answered" : "Questions answered"} detail={answered === 0 ? null : `${count(review.right)} right, ${count(review.wrong)} wrong, ${count(review.dontKnow)} “I don't know”`} />
        {answered > 0 && <Stat figure={`${Math.round((review.right / answered) * 100)}%`} label="Answered right" />}
        <Stat figure={count(review.longestRun)} label="Most right answers in a row" />
        <Stat figure={count(review.quizzes)} label={review.quizzes === 1 ? "Quiz started" : "Quizzes started"} />
        <Stat figure={duration(review.secondsAnswering)} label="Time spent answering" />
        <Stat figure={count(review.questionsWritten)} label={review.questionsWritten === 1 ? "Question written for you" : "Questions written for you"} />
        <Stat figure={count(review.replies)} label="Replies while talking it through" />
        <Stat figure={count(review.reteaches)} label={review.reteaches === 1 ? "Re-teach finished" : "Re-teaches finished"} />
      </Section>

      <Section title="Practice">
        <Stat figure={count(practice.finished)} label={practice.finished === 1 ? "Problem finished" : "Problems finished"} />
        <Stat figure={count(practice.solved)} label="Solved on your own" detail={practice.withHelp > 0 ? `${count(practice.withHelp)} more with help` : null} />
        <Stat figure={count(practice.missed)} label="Missed" />
        <Stat figure={count(practice.hints)} label={practice.hints === 1 ? "Hint asked for" : "Hints asked for"} />
        <Stat figure={duration(practice.minutes * 60)} label="Time on problems" />
        <Stat figure={count(practice.problemsWritten)} label={practice.problemsWritten === 1 ? "Problem written for you" : "Problems written for you"} />
        <Stat figure={count(practice.conversations)} label="Talks about a problem" />
      </Section>

      <Section title="Library">
        <Stat figure={count(library.courses)} label={library.courses === 1 ? "Course" : "Courses"} />
        <Stat figure={count(library.goals)} label={library.goals === 1 ? "Goal" : "Goals"} />
        <Stat figure={count(library.notes)} label={library.notes === 1 ? "Note" : "Notes"} />
        <Stat figure={count(library.words)} label="Words in your notes" detail={library.words >= WORDS_A_PAGE ? `About ${plural(Math.round(library.words / WORDS_A_PAGE), "page")} of a book` : null} />
        <Stat figure={count(library.notesWritten)} label={library.notesWritten === 1 ? "Note written for you" : "Notes written for you"} />
        <Stat figure={count(library.notesOpened)} label={library.notesOpened === 1 ? "Note opened" : "Notes opened"} />
        <Stat figure={count(library.figures)} label={library.figures === 1 ? "Figure drawn" : "Figures drawn"} />
        <Stat figure={count(library.files)} label={library.files === 1 ? "File given to your courses" : "Files given to your courses"} />
        <Stat figure={count(library.containers)} label={library.containers === 1 ? "Checking container built" : "Checking containers built"} />
      </Section>

      <Section title="Models" extra={<ModelTables view={view} />}>
        <Stat figure={count(models.calls)} label={models.calls === 1 ? "Call made" : "Calls made"} detail={models.failed > 0 ? `${count(models.failed)} of them did not finish` : null} />
        <Stat figure={count(tokensRead)} label="Tokens read" detail={models.cacheTokens > 0 ? `${count(models.cacheTokens)} of them through the cache` : null} />
        <Stat figure={count(models.outputTokens)} label="Tokens written" detail={models.outputTokens > 0 ? `About ${count(Math.round(models.outputTokens * WORDS_A_TOKEN))} words` : null} />
        <Stat figure={duration(models.seconds)} label="Time the models worked" detail={models.longestSeconds > 0 ? `Longest call: ${duration(models.longestSeconds)}` : null} />
        {models.busiest !== null && <Stat figure={count(models.busiest.count)} label="Calls on the busiest day" detail={formatDay(models.busiest.day)} />}
      </Section>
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
