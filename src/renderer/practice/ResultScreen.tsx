// The result screen (PD-28): shown at once after each item, because Practice is for learning to apply, not for measuring memory. The verdict,
// the score with the points hit and missed, the key's basis, the reference solution with its key points, the judge's reasons, the costs, and
// the hints used. For a design the user ticked themselves, the ticks stand where the score would, and say they count nothing. For a
// capstone, the skills the judge named as used badly are listed, and a mastered one offers "Back to rung N" (PD-39). After Give up there is no
// verdict or score: "You gave up on this one" stands above the reference solution. After a pass with hints the screen asks "another item on
// this rung, or move up". The conversation's button comes first on a miss ("Find what went wrong") and after Give up ("Teach me"), and after
// a pass with hints Next problem comes first (PD-30, P-5, P-14); a capstone's weak skills offer it too (PD-39). A "not yet" from the judge or the
// answer key may be contested with one message and one live call (PD-28). A code box item shows the result of its tests (a hidden test by its
// kind of case, never its input); after a failed test the second button is Try again, which opens the next problem on the same idea (PD-26).
import { Fragment, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { PracticeConversationView } from "../../shared/practice-conversation.ts";
import type { ImageView, ResultView } from "../../shared/practice-item.ts";
import { InBottomBar } from "../BottomBar.tsx";
import { Byline } from "../Byline.tsx";
import { useMicrophone } from "../dictation/useMicrophone.tsx";
import { lasting, useLasting, useUntilSeen } from "../lasting.ts";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { ModelMenu } from "../ModelMenu.tsx";
import { usePageNarrowerThan } from "../page-room.ts";
import { TaskHead } from "../TaskHead.tsx";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import { Figure } from "./Figure.tsx";
import { resultChangedAway, resultSeen } from "./judged.ts";
import { TestResults } from "./TestResults.tsx";
import { WorkText } from "./WorkText.tsx";
import { FormulaText } from "./FormulaText.tsx";
import { standsAsBlock } from "../../shared/final-answer.ts";
import { itemFigures } from "../../shared/figures.ts";
import { FiguresOf } from "../figures/FiguresOf.tsx";
import "./item.css";
import "./ink.css";
import { Thumb } from "./Photos.tsx";
import { AnswerPicture } from "./AnswerPicture.tsx";

interface Props {
  result: ResultView;
  /** Opens the entry's next item. */
  onNext: () => void;
  /** Closes the result for the Practice lists. */
  onDone: () => void;
  /** The result changed (a choice was made, a reference was written, a contest was answered). */
  onChange: (next: ResultView) => void;
  /** A conversation was started (or reopened) from this result: its screen opens. */
  onConversation: (view: PracticeConversationView) => void;
}

const percent = (score: number): string => `${Math.round(score * 100)}%`;

/** The box for contesting a verdict, with the microphone to say the argument (PD-24). It is its own component so a recording ends with the box. */
function ContestForm({ argument, onArgument, asking, failure, onSend, onCancel }: { argument: string; onArgument: (text: string) => void; asking: boolean; failure: ReactNode; onSend: () => void; onCancel: () => void }): ReactElement {
  const area = useRef<HTMLTextAreaElement>(null);
  const mic = useMicrophone(area, onArgument, { disabled: asking });
  const form = useRef<HTMLDivElement>(null);
  // A failure makes the form taller: it is brought clear of the bar at the page's bottom, once, so a later edit does not move the page.
  const failed = failure !== null;
  useEffect(() => {
    if (failed) form.current?.scrollIntoView({ block: "nearest" });
  }, [failed]);
  return (
    <div ref={form} className="item-contest-form">
      <label>
        <textarea autoFocus ref={area} rows={4} value={argument} disabled={asking} aria-label="Why the verdict is wrong" placeholder="Why is the verdict wrong?" onChange={(e) => onArgument(e.target.value)} />
      </label>
      <div className="button-row">
        {mic.control}
        <WorkButton className="quiet" working={asking} workingLabel="The judge is reading it…" tick={false} disabled={mic.busy || argument.trim() === ""} onClick={onSend}>
          Send
        </WorkButton>
        <button type="button" className="quiet" disabled={asking} onClick={onCancel}>
          Never mind
        </button>
      </div>
      {failure}
    </div>
  );
}

/** One handwritten page as the judge saw it, loaded from the item's saved pictures. */
function PagePicture({ itemId, image, number }: { itemId: number; image: ImageView; number: number }): ReactElement {
  return (
    <li>
      <figure>
        <AnswerPicture itemId={itemId} imageId={image.id} alt={`Your handwritten page ${number}`} className="result-page-picture" />
        <figcaption>Page {number}</figcaption>
      </figure>
    </li>
  );
}

/** True when the attempt handed in work the result screen can show: typed work, an outside problem's words, photos and files, or handwritten pages. */
const showsWork = (result: ResultView): boolean => result.typed !== null || result.words !== null || result.added.length > 0 || result.handwritten.length > 0;

/**
 * The work as the user handed it in, all of what was judged: what they typed (words as typed, or code), an outside problem's words, the
 * photos and files they added (as the Upload tab shows them), and their handwritten pages with, under them, what the judge read from them,
 * so a misread is easy to spot.
 */
function YourWork({ result }: { result: ResultView }): ReactElement {
  return (
    <section className="result-yours" aria-label="Your work">
      <h3>Your work</h3>
      {result.typed !== null && <WorkText text={result.typed.text} as={result.typed.as} language={result.typed.language} />}
      {result.words !== null && (
        <>
          <h4 className="label">The site's result, or your own words</h4>
          <WorkText text={result.words} as="text" />
        </>
      )}
      {result.added.length > 0 && (
        <ul className="item-thumbs result-added">
          {result.added.map((im) => (
            <Thumb key={im.id} itemId={result.itemId} image={im} />
          ))}
        </ul>
      )}
      {result.handwritten.length > 0 && (
        <ol className="result-handwritten-pages">
          {result.handwritten.map((im, i) => (
            <PagePicture key={im.id} itemId={result.itemId} image={im} number={i + 1} />
          ))}
        </ol>
      )}
      {result.read !== null && (
        <div className="result-read">
          <h4>What the judge read</h4>
          <WorkText text={result.read} as="text" />
        </div>
      )}
    </section>
  );
}

export function ResultScreen({ result, onNext, onDone, onChange, onConversation }: Props): ReactElement {
  const [showReference, setShowReference] = useState(!result.hideReference);
  // The work handed in stands beside the reference only where both can be read: on a narrower page, one under the other.
  const stacked = usePageNarrowerThan(940);
  // The calls a result starts (a conversation, a contested verdict, a reference) go on when the user leaves the result, and the words
  // they have written but not sent are theirs: the app keeps both, by the attempt (lasting.ts).
  const kept = `practice-result/${result.attemptId}`;
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  /** Why the last press failed, and where (the key names the button), so the words stand directly under that button. */
  const [problem, setProblem] = useUntilSeen<{ at: string; reason: string; otherOpen?: boolean } | null>(`${kept}/problem`, null);
  const failure = (at: string, retry?: () => void): ReactElement | null => {
    if (problem?.at !== at) return null;
    return problem.otherOpen === true ? (
      <WorkError action="Continue" onRetry={() => void openOther()}>
        {problem.reason}
      </WorkError>
    ) : (
      <WorkError onRetry={retry}>{problem.reason}</WorkError>
    );
  };
  const [writing, setWriting] = useLasting(`${kept}/writing`, false);
  const [pasted, setPasted] = useLasting(`${kept}/pasted`, "");
  const [choosing, setChoosing] = useState(false);
  /** The finding whose "Back to rung N" is being sent. */
  const [going, setGoing] = useLasting<number | null>(`${kept}/going`, null);
  /** The conversation being started: "own" for this result's, or the finding it is about. */
  const [starting, setStarting] = useLasting<"own" | number | null>(`${kept}/starting`, null);
  const [contesting, setContesting] = useLasting(`${kept}/contesting`, false);
  const [argument, setArgument] = useLasting(`${kept}/argument`, "");
  const [asking, setAsking] = useLasting(`${kept}/asking`, false);
  /** What the last contest came to, in words. */
  const contestButton = useRef<HTMLButtonElement>(null);
  /** Hands a changed result to the page while this result is on it; one the user has left is read fresh when it is next opened. */
  const change = (next: ResultView): void => {
    if (shown.current) flushSync(() => onChange(next));
  };

  // A call that an earlier opening of this result made can end with this opening on the page: the user left the result while the call
  // ran and came back. The opening that asked is gone, so this one takes what the call gave: the conversation that was started, or the
  // result as it is now.
  /** This opening made the call that is out now. */
  const mine = useRef(false);
  const calls = { starting, busy: writing || asking };
  const before = useRef(calls);
  useEffect(() => {
    const was = before.current;
    before.current = { starting, busy: writing || asking };
    const startEnded = was.starting !== null && starting === null;
    if (!startEnded && !(was.busy && !(writing || asking))) return;
    if (mine.current) {
      mine.current = false;
      return;
    }
    if (startEnded) {
      // A start that failed left its reason under its button. One that worked is opened, as the press would have opened it: asking for
      // it again gives the conversation that was started.
      if (lasting(`${kept}/problem`, null) !== null) return;
      void window.otto.startPracticeConversation(result.attemptId, was.starting === "own" ? null : was.starting).then((started) => started.ok && shown.current && onConversation(started.view));
      return;
    }
    void window.otto.getPracticeResult(result.attemptId).then((next) => {
      // The result is on the page, so it no longer waits for the Practice page to open it.
      resultSeen(result.attemptId);
      if (next.ok) change(next.result);
    });
    // The calls' ends are what this watches; the rest is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [starting, writing, asking]);

  async function startConversation(findingId: number | null): Promise<void> {
    setProblem(null);
    mine.current = true;
    setStarting(findingId ?? "own");
    const started = await window.otto.startPracticeConversation(result.attemptId, findingId);
    if (!started.ok) {
      setStarting(null);
      setProblem({ at: findingId === null ? "own" : `find-${findingId}`, reason: started.reason, otherOpen: started.otherOpen === true });
      return;
    }
    // A conversation that started after the user left this result does not pull them to it: its row on the Practice page opens it.
    if (shown.current) flushSync(() => onConversation(started.view));
    setStarting(null);
  }

  /** Continue, beside the words that another conversation is open: that one opens. With none open any more, this result's own can start. */
  async function openOther(): Promise<void> {
    const other = await window.otto.getPracticeConversation();
    if (other.kind === "none") setProblem(null);
    else if (shown.current) onConversation(other);
  }

  async function contest(): Promise<void> {
    setProblem(null);
    mine.current = true;
    setAsking(true);
    const answered = await window.otto.contestPracticeVerdict(result.attemptId, argument);
    setAsking(false);
    if (!answered.ok) {
      setProblem({ at: "contest", reason: answered.reason });
      return;
    }
    setArgument("");
    setContesting(false);
    // The judge answered after the user left this result: the Practice page opens it again, so the answer is seen.
    if (shown.current) onChange(answered.result);
    else resultChangedAway(result.attemptId);
  }

  async function writeReference(): Promise<void> {
    // One call writes it: a result opened again while that call is out waits for it.
    if (lasting(`${kept}/writing`, false)) return;
    setProblem(null);
    mine.current = true;
    setWriting(true);
    const next = await window.otto.writePracticeReference(result.attemptId);
    if (next.ok) change(next.result);
    else setProblem({ at: "reference", reason: next.reason });
    setWriting(false);
  }

  // A pasted problem has no reference until one call writes it: it starts at once, because the user came here to read it.
  useEffect(() => {
    if (result.referenceState === "can_write") void writeReference();
    // Once for each result opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result.attemptId]);

  async function savePasted(): Promise<void> {
    setProblem(null);
    mine.current = true;
    setWriting(true);
    const next = await window.otto.savePracticeResultStatement(result.attemptId, pasted);
    if (!next.ok) {
      setProblem({ at: "paste", reason: next.reason });
      setWriting(false);
      return;
    }
    change(next.result);
    const written = await window.otto.writePracticeReference(result.attemptId);
    if (written.ok) change(written.result);
    else setProblem({ at: "reference", reason: written.reason });
    setWriting(false);
  }

  async function choose(choice: "same" | "up"): Promise<void> {
    setProblem(null);
    setChoosing(true);
    const done = await window.otto.choosePracticeAfterHints(result.attemptId, choice);
    if (!done.ok) {
      setProblem({ at: "choose", reason: done.reason });
      setChoosing(false);
      return;
    }
    const next = await window.otto.getPracticeResult(result.attemptId);
    setChoosing(false);
    if (next.ok) change(next.result);
  }

  async function goBack(findingId: number): Promise<void> {
    setProblem(null);
    setGoing(findingId);
    const done = await window.otto.backPracticeToRung(findingId);
    if (!done.ok) {
      setProblem({ at: `back-${findingId}`, reason: done.reason });
      setGoing(null);
      return;
    }
    const next = await window.otto.getPracticeResult(result.attemptId);
    if (next.ok) change(next.result);
    setGoing(null);
  }

  const tone = result.outcome === "pass" ? "good" : result.outcome === "nothing" ? "plain" : "bad";
  // The reference can list different points from the judge. Omit it only when the whole list is already on the page.
  const listed = result.ticks ?? (result.score !== null ? result.points : []);
  const samePoints = result.keyPoints.length === listed.length && result.keyPoints.every((point, i) => point === listed[i]?.text);
  const failedTests = result.outcome === "miss" && result.tests?.allPassed === false && result.originalVerdict === null;
  const compareCosts = result.costs !== null && (result.costs.yours !== null || result.costs.slower);
  const covered = result.points.filter((p) => p.covered).length;
  const rungLine =
    result.phase === "mastered" && !result.mastered
      ? "Upkeep"
      : result.rungAfter !== result.rungBefore
        ? `Rung ${result.rungBefore} to rung ${result.rungAfter} of ${result.rungCount}`
        : `Still on rung ${result.rungAfter} of ${result.rungCount}`;
  const nextIsUpkeep = result.phase === "mastered";
  // A code item that failed a test: its second button is Try again, which opens the next problem on the same idea (the variant the rules give
  // after a miss), since this attempt is counted and the same problem is not opened twice.
  const retry = result.tests !== null && !result.tests.allPassed && result.outcome === "miss" && !nextIsUpkeep;
  // The conversation's button: Find what went wrong after a miss, Teach me after Give up; it comes first except after a pass with hints (P-5, P-14).
  const offer = result.conversation;
  const conversationFirst = offer.first;
  // While a contest is with the judge, no conversation starts: it would work from a verdict that may be about to change.
  const waitForContest = asking ? "The judge is reading your contest." : undefined;
  const conversationButton =
    offer.label === null || offer.started === "ended" ? null : (
      <WorkButton className={conversationFirst ? "primary" : "quiet"} working={starting === "own"} workingLabel="Opening the conversation…" tick={false} disabled={starting !== null || asking} title={waitForContest} onClick={() => void startConversation(null)}>
        {offer.started === "open" ? "Continue the conversation" : offer.label}
      </WorkButton>
    );
  // The model a conversation started here runs on, named once on the page with the menu that changes it first: beside the result's own
  // button when it has one, and otherwise at the head of the weak skills, whose rows each start a conversation.
  const teacherModel = (drop: "down" | "up"): ReactElement => (
    <ModelMenu job="probe" lead="Teacher:" drop={drop} note="A conversation started here uses this model. It is the same setting as Probing conversation in Settings." />
  );
  /** What a weak skill offers: a conversation about it, unless that has ended, and the way back to its rung while it is mastered. */
  const canFind = (w: ResultView["weak"][number]): boolean => w.canFind && w.found !== "ended" && w.findingId !== null;
  const canGoBack = (w: ResultView["weak"][number]): boolean => w.listed && w.phase === "mastered" && !w.wentBack && w.canGoBack && w.findingId !== null;
  const weakOffers = result.weak.some(canFind);

  return (
    <div className="item-result">
      {/* The head every study task's page has (TaskHead.tsx); the verdict is the page's first heading under it. */}
      <TaskHead mode="practice" activity="Your result" title={result.title} />
      <h2 className={`item-verdict ${tone}`}>{result.headline}</h2>
      {result.detail !== null && result.ticks === null && !failedTests && <p className="item-detail">{result.detail}</p>}
      {result.originalVerdict !== null && <p className="item-detail muted">The first verdict was: {result.originalVerdict}.</p>}

      {/* An item with an answer key: the final answer the user gave beside the key, with the judge's reason when the judge decided it,
          then, for a wrong answer with work shown, where the judge found the work first went wrong. */}
      {result.finalAnswer !== null && (
        <div className={`item-final-result ${result.keyMatched === true ? "hit" : result.keyMatched === false ? "missed" : ""}`.trim()}>
          {result.answerPicture !== null ? (
            // A drawn answer: the picture the judge read, and beside it, room allowing, the key's words, one thing a right drawing shows to a
            // line.
            <dl className="item-final-drawn">
              <div>
                <dt>You answered</dt>
                <dd>
                  <AnswerPicture itemId={result.itemId} imageId={result.answerPicture.id} alt="Your final answer, as the judge read it" />
                  {result.typedDrawing !== null && (
                    <pre className="item-typed-text" aria-label={`What you typed in ${result.typedDrawing.label}`}>
                      {result.typedDrawing.text}
                    </pre>
                  )}
                </dd>
              </div>
              {result.answerKey !== null && (
                <div>
                  <dt>The key</dt>
                  <dd className="item-final-text lesson-prose">
                    <ul className="item-final-key">
                      {result.answerKey.map((k, i) => (
                        <li key={i}>
                          <FormulaText text={k} inline />
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
            </dl>
          ) : standsAsBlock(result.finalAnswer) || (result.answerKey !== null && standsAsBlock(result.answerKey.join(", "))) ? (
            // An answer or key of several lines, or a matrix or a table, stands on lines of its own under its name, a table drawn as in a lesson.
            <dl className="item-final-blocks">
              <dt>You answered</dt>
              <dd className="item-final-text lesson-prose">
                <FormulaText text={result.finalAnswer} />
              </dd>
              {(result.keyMatched === false || result.finalWhy !== null) && result.answerKey !== null && (
                <>
                  <dt>The key</dt>
                  <dd className="item-final-text lesson-prose">
                    <FormulaText text={result.answerKey.join(", ")} />
                  </dd>
                </>
              )}
            </dl>
          ) : (
            <p>
              You answered <strong className="item-final-text">{result.finalAnswer.trim() === "" ? "nothing" : <FormulaText text={result.finalAnswer} inline />}</strong>
              {result.keyMatched === true && result.finalWhy === null && ", which matches the key."}
              {(result.keyMatched === false || result.finalWhy !== null) && result.answerKey !== null && (
                <>
                  . The key is <strong className="item-final-text"><FormulaText text={result.answerKey.join(", ")} inline /></strong>.
                </>
              )}
            </p>
          )}
          {result.finalWhy !== null && <LessonMarkdown text={`The judge found it ${result.keyMatched === true ? "right" : "wrong"}: ${result.finalWhy}`} />}
        </div>
      )}
      {result.wentWrong !== null && (
        <section className="item-went-wrong" aria-label="Where it went wrong">
          <h3>Where it went wrong</h3>
          <LessonMarkdown text={result.wentWrong} />
        </section>
      )}

      {result.score !== null && result.points.length > 0 && (
        <section className="item-score" aria-label="The score">
          {/* Beside a final answer the points mark the working, which passes only with the answer right too, so the line says both. */}
          <p className="item-score-line">
            <strong>
              {covered} of {result.points.length} key points{result.finalAnswer !== null && " in your working"}
            </strong>{" "}
            <span className="muted">({percent(result.score)}; {result.finalAnswer !== null ? "the working needs 80%, and the final answer must be right" : "80% passes"})</span>
          </p>
          <div className="item-meter" role="img" aria-label={`${percent(result.score)} of the key points`}>
            <span style={{ width: percent(result.score) }} />
            <i style={{ left: "80%" }} aria-hidden="true" />
          </div>
          <ul className="item-points">
            {result.points.map((p, i) => (
              <li key={i} className={p.covered ? "hit" : "missed"}>
                <span className="item-mark" aria-label={p.covered ? "Covered" : "Missed"}>
                  {p.covered ? "✓" : "✗"}
                </span>
                <span>
                  {p.text}
                  {p.why !== "" && <span className="muted"> {p.why}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {result.ticks !== null && (
        <section className="item-score" aria-label="Your ticks">
          <p className="item-score-line">
            <strong>
              {result.ticks.filter((p) => p.covered).length} of {result.ticks.length} key points ticked
            </strong>{" "}
            <span className="muted">(they choose your next problem, and do not count as a pass or a miss)</span>
          </p>
          <ul className="item-points">
            {result.ticks.map((p, i) => (
              <li key={i} className={p.covered ? "hit" : "unticked"}>
                <span className="item-mark" aria-label={p.covered ? "Ticked" : "Not ticked"}>
                  {p.covered ? "✓" : "–"}
                </span>
                <span>{p.text}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {result.reasons !== null && (
        <section aria-label="The judge's reasons">
          <h3>The judge's reasons</h3>
          <LessonMarkdown text={result.reasons} />
        </section>
      )}

      {compareCosts && result.costs !== null && (
        <section className="item-costs" aria-label="Costs">
          <h3>Cost</h3>
          <dl>
            {result.costs.reference !== null && (
              <div>
                <dt>The reference</dt>
                <dd>
                  time {result.costs.reference.time}, space {result.costs.reference.space}
                </dd>
              </div>
            )}
            {result.costs.yours !== null && (
              <div>
                <dt>Yours</dt>
                <dd>
                  time {result.costs.yours.time}, space {result.costs.yours.space}
                </dd>
              </div>
            )}
          </dl>
        </section>
      )}

      {/* The tests are what the verdict rests on, so they stand before the skills it names and the button that contests it. */}
      {result.tests !== null && <TestResults run={result.tests} title="The tests" />}
      {result.codeRead && <p className="item-facts muted">Your code was read by the judge, not run: this problem has no tests.</p>}

      {result.weak.length > 0 && (
        <section className="item-weak" aria-label="Skills to revisit">
          <div className="item-weak-head">
            <h3>Skills to revisit</h3>
            {conversationButton === null && weakOffers && teacherModel("down")}
          </div>
          <ul>
            {result.weak.map((w, i) => (
              <li key={i}>
                <p>
                  <strong>{w.title}</strong>
                  <span className="muted"> (rung {w.rung})</span>: {w.why}
                </p>
                {!w.listed && <p className="muted">You haven’t started this skill yet.</p>}
                {w.listed && w.phase === "mastered" && !w.wentBack && <p className="muted">It is due for upkeep on the next study day.</p>}
                {w.wentBack && <p className="muted">You sent it back to rung {w.rung}. It is in progress again.</p>}
                {w.listed && w.phase !== "mastered" && !w.wentBack && <p className="muted">The next problem for this skill will focus on this difficulty.</p>}
                {(canFind(w) || canGoBack(w)) && (
                  <div className="button-row">
                    {canFind(w) && (
                      <WorkButton className="quiet" working={starting === w.findingId} workingLabel="Opening the conversation…" tick={false} disabled={starting !== null || asking} title={waitForContest} onClick={() => void startConversation(w.findingId)}>
                        {w.found === "open" ? "Continue the conversation" : "Find what went wrong"}
                      </WorkButton>
                    )}
                    {canGoBack(w) && (
                      <WorkButton className="quiet" working={going === w.findingId} workingLabel="Sending it back…" failed={problem?.at === `back-${w.findingId}`} disabled={going !== null} onClick={() => void goBack(w.findingId as number)}>
                        {`Back to rung ${w.rung}`}
                      </WorkButton>
                    )}
                  </div>
                )}
                {w.findingId !== null && failure(`back-${w.findingId}`, () => void goBack(w.findingId as number))}
                {canFind(w) && failure(`find-${w.findingId}`, () => void startConversation(w.findingId))}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(result.contests.length > 0 || result.canContest) && (
        <section className="item-contest" aria-label="Contest the verdict">
          {/* The heading stands over an argument made or being written. Over the button alone it would say the button's words twice. */}
          {(result.contests.length > 0 || contesting) && <h3>Contest the verdict</h3>}
          {result.contests.map((c, i) => (
            <div key={i} className="item-contest-turn" role="status">
              <p>
                <span className="label">You argued</span> {c.argument}
              </p>
              <p>
                <span className="label">{c.outcome === "changed" ? "The judge changed the verdict" : "The judge kept the verdict"}</span> {c.reason}
              </p>
            </div>
          ))}
          {result.canContest && !contesting && (
            <button type="button" ref={contestButton} className="quiet" onClick={() => setContesting(true)}>
              {result.contests.length === 0 ? "Contest this verdict" : "Contest it again"}
            </button>
          )}
          {result.canContest && contesting && (
            <ContestForm argument={argument} onArgument={setArgument} asking={asking} failure={failure("contest", argument.trim() === "" ? undefined : () => void contest())} onSend={() => void contest()} onCancel={() => {
              setContesting(false);
              if (problem?.at === "contest") setProblem(null);
              requestAnimationFrame(() => contestButton.current?.focus());
            }} />
          )}
        </section>
      )}

      <p className="item-facts muted">
        {[
          result.hints === 0 ? "No hints" : `${result.hints} ${result.hints === 1 ? "hint" : "hints"} used`,
          result.studied ? "the note was opened" : null,
          rungLine,
        ]
          .filter((x): x is string => x !== null)
          .join(" · ")}
      </p>

      {result.mastered && (
        <p className="item-mastered" role="status">
          {result.title} is mastered. It leaves In progress and comes back for upkeep on its schedule.
        </p>
      )}

      {result.choice !== null && (
        <p className="muted" role="status">
          {result.choice === "up" ? "You chose to move up." : "You chose another problem on this rung."}
        </p>
      )}

      {/* The work handed in and the reference stand side by side, so the user can check their working step by step. */}
      <div className={showsWork(result) ? `result-compare${stacked ? "" : " side-by-side"}` : "result-single"}>
        {showsWork(result) && <YourWork result={result} />}
        <section className="item-reference" aria-label="The reference solution">
          <h3>The reference solution</h3>
          {result.referenceState === "have" && <Byline byline={result.referenceByline} />}
          {result.referenceState === "have" && !showReference && (
            <>
              <p className="muted">A faster approach exists. The reference is kept back so you can look for it first.</p>
              <button type="button" className="quiet" onClick={() => setShowReference(true)}>
                Show the reference solution
              </button>
            </>
          )}
          {result.referenceState === "have" && showReference && result.reference !== null && (
            <>
              <FiguresOf owner={itemFigures(result.itemId)}>
                <LessonMarkdown text={result.reference} />
              </FiguresOf>
              {/* An item with a final answer shows its key beside the answer, at the top; this line is for a key the answer was not set beside. */}
              {result.answerKey !== null && result.answerKey.length > 0 && result.finalAnswer === null && (
                <div className="item-cost-line">
                  The answer key:{" "}
                  {standsAsBlock(result.answerKey.join(", ")) ? (
                    // A key of several lines, or one drawn as a table, stands under its name, so its lines start in one place.
                    <div className="item-final-text lesson-prose">
                      <FormulaText text={result.answerKey.join(", ")} />
                    </div>
                  ) : (
                    <strong>
                      {result.answerKey.map((k, i) => (
                        <Fragment key={i}>
                          {i > 0 && ", "}
                          <FormulaText text={k} inline />
                        </Fragment>
                      ))}
                    </strong>
                  )}
                  {result.keyMatched === null ? "" : `${standsAsBlock(result.answerKey.join(", ")) ? "" : ". "}${result.keyMatched ? "Your answer matched it." : "Your answer did not match it."}`}
                </div>
              )}
              {!compareCosts && result.costs?.reference != null && (
                <p className="item-cost-line">
                  Its cost: time {result.costs.reference.time}, space {result.costs.reference.space}.
                </p>
              )}
              {!samePoints && result.keyPoints.length > 0 && (
                <>
                  <h4 className="label">Its key points</h4>
                  <ul className="item-keypoints">
                    {result.keyPoints.map((k, i) => (
                      <li key={i}>{k}</li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
          {result.referenceState === "can_write" && (
            <>
              <WorkButton className="quiet" working={writing} workingLabel="Writing the reference solution…" failed={problem?.at === "reference"} onClick={() => void writeReference()}>
                Write the reference solution
              </WorkButton>
              {failure("reference", () => void writeReference())}
            </>
          )}
          {result.referenceState === "needs_statement" && (
            <div className="item-paste">
              <p className="muted">The reference solution needs the problem’s statement.</p>
              <textarea rows={6} value={pasted} aria-label="The problem's statement" disabled={writing} onChange={(e) => setPasted(e.target.value)} />
              <WorkButton className="quiet" working={writing} workingLabel="Writing the reference solution…" failed={problem?.at === "paste"} disabled={pasted.trim() === ""} onClick={() => void savePasted()}>
                Save it and write the reference
              </WorkButton>
              {failure("paste", pasted.trim() === "" ? undefined : () => void savePasted())}
            </div>
          )}
          <p className="item-basis muted">
            The key rests on: {result.basis}.
            {result.referenceBy === "app" && result.sourceAs === "itself" ? " The reference was not taken from your file." : ""}
          </p>
          {result.source != null && <p className="item-basis muted">This problem is {result.source}.</p>}
          {result.hasFigure === true && <Figure itemId={result.itemId} />}
        </section>
      </div>

      <InBottomBar>
        {result.needsChoice && (
          <section className="item-choice" aria-label="What next">
            <div className="button-row">
              <strong>What next?</strong>
              <button type="button" className="quiet" disabled={choosing} onClick={() => void choose("same")}>
                Another problem on this rung
              </button>
              <button type="button" className="quiet" disabled={choosing} onClick={() => void choose("up")}>
                Move me up
              </button>
            </div>
            {failure("choose")}
          </section>
        )}
        {!nextIsUpkeep && (
          <button type="button" className="quiet row-start" onClick={onDone}>
            Done
          </button>
        )}
        {!conversationFirst && conversationButton !== null && teacherModel("up")}
        {!conversationFirst && conversationButton}
        {nextIsUpkeep ? (
          <button type="button" className={conversationFirst && conversationButton !== null ? "quiet row-start" : "primary"} onClick={onDone}>
            Done
          </button>
        ) : (
          <button type="button" className={conversationFirst && conversationButton !== null ? "quiet" : "primary"} disabled={result.needsChoice || choosing} onClick={onNext}>
            {retry ? "Try again" : "Next problem"}
          </button>
        )}
        {conversationFirst && conversationButton !== null && teacherModel("up")}
        {conversationFirst && conversationButton}
        {failure("own", () => void startConversation(null))}
      </InBottomBar>
    </div>
  );
}
