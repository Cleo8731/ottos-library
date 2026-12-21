// The code box (PD-4 item 2, PD-26), the workspace on the right of the item screen: an editor for the user's code in the item's language,
// with Run in a row above it and the outcome of Run under it, and Submit in the bar at the bottom of the screen (the example tests and data
// files are on the left, with the problem).
// Run runs the example tests in the subject's checking container (a sealed run, one container start) and shows each test's result,
// any error, and the user's own output apart; it counts for nothing. Submit runs every test, the hidden ones too: a failed test is "not yet"
// at once, and the result screen shows it. The code is kept as it is typed (the same saving as every other box), Tab inserts spaces, and the
// font has no ligatures, so `<=` stays two signs.
// After Run, a one-line summary sits right under the editor with the full result under it, in an area of its own that scrolls; its heading
// takes the focus. A failed Submit's words sit in the bar, under the Submit button.
// A stopped Docker Desktop is started by the app when the box asks whether it can run code; while it starts, the box says so in one line.
// When the code cannot run (Docker is missing or did not start, or the language's checking container is not there) the box says so in one line;
// a missing container also brings the course's checking tools card, which gets it. The box looks again by itself (look-again.ts), so
// it goes on with no press once Docker runs or the container is there. It never runs code anywhere else.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { ToolsView } from "../../shared/finder.ts";
import type { CodeBoxStatus, ItemScreen, TestsView } from "../../shared/practice-item.ts";
import { ToolsCard } from "../courses/ToolsCard.tsx";
import { InBottomBar } from "../BottomBar.tsx";
import { useDockerStart, useOwnDockerLine } from "../DockerStart.tsx";
import { readForWork, WorkView, useLasting, useUntilSeen } from "../lasting.ts";
import { useLookAgain } from "../look-again.ts";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import { enterEdit, indentEdit } from "./code-editor.ts";
import { answerJudged, useJudgedHere } from "./judged.ts";
import { summarizeRun } from "./run-summary.ts";
import { TestResults } from "./TestResults.tsx";
import { useKept } from "./use-kept.ts";
import { useSaveBeforeRead } from "./flush.ts";
import "../courses/courses.css";

interface Props {
  item: ItemScreen;
  onFinished: (attemptId: number) => void;
}

/** The tools card for a course whose checking container is missing: it downloads the container after the user's yes. */
function SetupTools({ subject }: { subject: string }): ReactElement | null {
  const [tools, setTools] = useState<ToolsView | null>(null);
  useEffect(() => {
    let latest = 0;
    const load = (): void => {
      const asked = ++latest;
      void readForWork(window.otto.getTools()).then((next) => {
        if (asked === latest) setTools(next);
      });
    };
    load();
    // The tools card changes as the finder works and a download runs; the courses' message says so.
    return window.otto.onCoursesChanged(load);
  }, []);
  const mine = tools?.subjects.find((s) => s.subject === subject) ?? null;
  return mine === null ? null : (
    <WorkView value={tools}>
      <ToolsCard tools={mine} docker={tools?.docker ?? null} missing />
    </WorkView>
  );
}

/** Why the box cannot run code, in one line right above Run and Submit. */
function BoxSetup({ subject, status }: { subject: string; status: Extract<CodeBoxStatus, { ready: false }> }): ReactElement {
  return (
    <div className="codebox-setup" role="status">
      <p className="codebox-setup-line">{status.text}</p>
      {status.reason === "no_container" && <SetupTools subject={subject} />}
    </div>
  );
}

export function CodeBox({ item, onFinished }: Props): ReactElement {
  const id = item.itemId;
  const box = item.codeBox;
  const tests = box?.tests === true;
  const languageName = box?.languageName ?? "code";
  const indent = box?.indent ?? 4;
  const [code, setCode] = useState(item.work.code);
  // A Run or a Submit goes on when the user leaves the problem, so the app keeps how it stands and what it gave, by the problem (lasting.ts).
  const [busy, setBusy] = useLasting<null | "run" | "submit" | "again" | "nothing">(`practice-box/${id}/busy`, null);
  // A hint being written for this problem (ItemView.tsx keeps it under this name): the code is handed in after it, so the hint is part
  // of the attempt it belongs to.
  const [hinting] = useLasting<null | "hint" | "nudge">(`practice-item/${id}/help`, null);
  /** Why the last Run or Submit failed, and which press it was: only a failed Submit offers Try again (a failed Run is about the code). */
  const [problem, setProblem] = useUntilSeen<{ reason: string; how: "run" | "submit" } | null>(`practice-box/${id}/problem`, null);
  const [stuckJudge, setStuckJudge] = useLasting<string | null>(`practice-box/${id}/stuck`, item.work.judgeFailure);
  const [run, setRun] = useLasting<TestsView | null>(`practice-box/${id}/run`, null);
  useJudgedHere(id, onFinished);
  /** Whether the checking container is ready; null until it has been asked. */
  const [status, setStatus] = useState<CodeBoxStatus | null>(null);
  /** How many Runs have finished; a new number brings the outcome into view. */
  const [runsDone, setRunsDone] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  /** The summary and the full result, under the editor, as one block. */
  const outcome = useRef<HTMLDivElement>(null);
  /** The heading of the full result: it takes the keyboard focus when a Run finishes. */
  const outcomeHeading = useRef<HTMLHeadingElement>(null);
  /** The selection to put back after the text changed from a key. */
  const selection = useRef<{ start: number; end: number } | null>(null);
  /** Escape was pressed: the next Tab leaves the box instead of indenting. */
  const escaped = useRef(false);

  const keepCode = useKept(code, item.work.code, (v) => window.otto.savePracticeWork(id, { code: v }));
  // A hint reads the saved code: what was typed a moment ago is saved first.
  useSaveBeforeRead(id, async () => {
    await keepCode();
    return null;
  });

  const check = useCallback(async (): Promise<CodeBoxStatus> => {
    const next = await window.otto.getPracticeCodeBox(id);
    setStatus(next);
    return next;
  }, [id]);
  useEffect(() => {
    if (tests) void check();
  }, [tests, check]);
  // A box that cannot run code looks again by itself. Asking for the box's state starts a stopped Docker Desktop, so while Docker is
  // missing or did not start the box first asks only whether Docker runs now, which starts nothing, and asks for its state once it does.
  const waitsForDocker = tests && status !== null && !status.ready && status.reason !== "no_container";
  const lookAgain = async (): Promise<void> => {
    if (!tests || status === null || status.ready) return;
    if (waitsForDocker && (await window.otto.getCheckingState()).docker !== "running") return;
    await check();
  };
  useLookAgain(lookAgain, waitsForDocker);
  // A download of the course's tools that ended, or an install of Docker Desktop, tells the courses; the box looks then too.
  const lookAgainNow = useRef(lookAgain);
  lookAgainNow.current = lookAgain;
  useEffect(() => (tests ? window.otto.onCoursesChanged(() => void lookAgainNow.current()) : undefined), [tests]);

  // When a Run finishes, the outcome's heading takes the focus, so a screen reader reads it; the outcome is always in view under the editor,
  // and its own area starts at its top.
  useEffect(() => {
    if (runsDone === 0) return;
    outcomeHeading.current?.focus({ preventScroll: true });
    if (outcome.current !== null) outcome.current.scrollTop = 0;
  }, [runsDone]);

  useLayoutEffect(() => {
    const at = selection.current;
    if (at !== null && area.current !== null) {
      area.current.setSelectionRange(at.start, at.end);
      selection.current = null;
    }
  }, [code]);

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
    const el = e.currentTarget;
    if (e.key === "Escape") {
      escaped.current = true;
      return;
    }
    if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (escaped.current) {
        escaped.current = false;
        return;
      }
      e.preventDefault();
      const next = indentEdit({ value: el.value, start: el.selectionStart, end: el.selectionEnd }, indent, e.shiftKey);
      selection.current = { start: next.start, end: next.end };
      setCode(next.value);
      return;
    }
    escaped.current = false;
    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      const next = enterEdit({ value: el.value, start: el.selectionStart, end: el.selectionEnd }, indent);
      selection.current = { start: next.start, end: next.end };
      setCode(next.value);
    }
  }

  async function runExamples(): Promise<void> {
    setProblem(null);
    setBusy("run");
    // The latest code reaches the record before the tests run on it.
    await window.otto.savePracticeWork(id, { code });
    const result = await window.otto.runPracticeTests(id);
    setBusy(null);
    if (result.ok) setRun(result.run);
    else {
      setRun(null);
      setProblem({ reason: result.reason, how: "run" });
      if (result.box !== undefined) setStatus(result.box);
    }
    setRunsDone((n) => n + 1);
  }

  async function submit(how: "submit" | "again" | "nothing"): Promise<void> {
    setProblem(null);
    setBusy(how);
    await window.otto.savePracticeWork(id, { code });
    const result = how === "submit" ? await window.otto.submitPracticeAnswer(id) : await window.otto.retryPracticeJudge(id, how);
    if (result.ok) {
      answerJudged(id, result.attemptId);
      return;
    }
    setBusy(null);
    if (result.saved) setStuckJudge(result.reason);
    else {
      setProblem({ reason: result.reason, how: "submit" });
      // The box may have lost its container or its engine since the page opened.
      if (tests) void check();
    }
  }

  const unavailable = tests && status !== null && !status.ready;
  const dockerStarting = useDockerStart()?.state === "starting";
  // A box that runs code says itself whether Docker Desktop is starting or why it cannot run, right above Run.
  useOwnDockerLine(tests);
  const working = busy !== null;
  const runFailure = problem?.how === "run" ? problem.reason : null;
  const submitFailure = problem?.how === "submit" ? problem.reason : null;
  // The line under the editor tells what the last Run did. While a Run is under way the old result is hidden, so it is never read as the new one.
  const summary = tests ? summarizeRun({ running: busy === "run", run, failure: runFailure }) : null;
  const showResult = busy !== "run";

  return (
    <section className="item-answer codebox" aria-label="Your code">
      {/* The box's head: its language, and Run at the right, right above the code it runs. While tests run, a line beside Run says the first
          run after a while is slower. */}
      <div className="codebox-head">
        <label htmlFor="item-answer" className="label codebox-lang">
          {languageName}
        </label>
        {working && tests && <span className="muted codebox-hint">The first run after a while can take a few seconds.</span>}
        {tests && (
          <button type="button" className="quiet small codebox-run" disabled={working || unavailable === true || code.trim() === ""} onClick={() => void runExamples()}>
            {busy === "run" ? "Running…" : "Run"}
          </button>
        )}
      </div>
      {/* Tab indents inside the box, so a keyboard user is told how to leave it; the words are read out, not shown. */}
      <span id="codebox-keys" className="visually-hidden">
        Tab indents. Press Escape, then Tab, to leave the box.
      </span>
      <textarea
        aria-describedby="codebox-keys"
        id="item-answer"
        ref={area}
        className="code codebox-editor"
        rows={16}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap="off"
        value={code}
        placeholder={`Type your ${languageName} code.`}
        disabled={busy === "submit" || busy === "again" || busy === "nothing"}
        onKeyDown={onKeyDown}
        onChange={(e) => setCode(e.target.value)}
      />

      {/* Submit, at the right end of the bar at the bottom of the screen. */}
      <InBottomBar>
        <WorkButton className="primary" working={busy === "submit"} workingLabel="Checking…" tick={false} disabled={working || unavailable === true || code.trim() === "" || hinting !== null} title={hinting !== null ? "A hint is being written." : undefined} onClick={() => void submit("submit")}>
          Submit
        </WorkButton>
        {/* A failed Submit's words sit in the bar, on a line under the Submit button, so they are in view where the button is. */}
        {submitFailure !== null && <WorkError onRetry={() => void submit("submit")}>{submitFailure}</WorkError>}
      </InBottomBar>
      {summary !== null && (
        <div ref={outcome} className="codebox-outcome">
          <p className={`codebox-status ${summary.tone}`} role="status">
            <strong>{summary.text}</strong>
            {summary.took !== null && <span className="muted"> · {summary.took}</span>}
          </p>
          {showResult && run !== null && runFailure === null && <TestResults run={run} title="Example tests: the result of Run" headingRef={outcomeHeading} countLine={false} />}
          {showResult && runFailure !== null && (
            <section className="codebox-results" aria-label="Example tests: the result of Run">
              <h3 ref={outcomeHeading} tabIndex={-1}>
                Example tests: the result of Run
              </h3>
              <p className="codebox-problem">{runFailure}</p>
            </section>
          )}
        </div>
      )}
      {stuckJudge !== null && (
        <div className="practice-problem" role="alert">
          <p>
            {tests ? "Every test passed, and your code is saved, but the judge could not read its approach" : "Your answer is saved, but the judge could not read it"}: {stuckJudge}
          </p>
          <div className="button-row">
            <WorkButton className="primary" working={busy === "again"} workingLabel="Reading…" tick={false} disabled={working} onClick={() => void submit("again")}>
              Try again
            </WorkButton>
            <WorkButton className="quiet" working={busy === "nothing"} workingLabel="Moving on…" tick={false} disabled={working} onClick={() => void submit("nothing")}>
              Count nothing and move on
            </WorkButton>
          </div>
        </div>
      )}
      {tests && dockerStarting && (status === null || !status.ready) && (
        <div className="codebox-setup codebox-starting" role="status">
          <p className="codebox-setup-line">
            <span className="work-spinner" aria-hidden="true" />
            Starting Docker Desktop so your code can run. This can take a minute.
          </p>
        </div>
      )}
      {!dockerStarting && unavailable && status !== null && !status.ready && <BoxSetup subject={item.subject} status={status} />}
    </section>
  );
}
