// Reporting back for an outside item (PD-25), the workspace on the right of the item screen for a problem done on its own site: how it went and the evidence in any mix: code and the
// site's result pasted as text, screenshots pasted from the clipboard or added from a file, and typed words. The words about the answer
// follow the item: a coding problem asks for code, any other (a language, a science) for the user's answer. What is typed is saved as the
// user goes, and the report is saved before any call, so when the judge cannot run the report stays and the user may try again, skip the
// approach check, or count nothing.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { CheckFailure } from "./CheckFailure.tsx";
import { InBottomBar } from "../BottomBar.tsx";
import { useMicrophone } from "../dictation/useMicrophone.tsx";
import { useLasting, useUntilSeen } from "../lasting.ts";
import { usePressed, WorkButton, WorkError } from "../WorkButton.tsx";
import { answerJudged, useJudgedHere } from "./judged.ts";
import { PhotoList, usePhotos } from "./Photos.tsx";
import { useKept } from "./use-kept.ts";
import { useSaveBeforeRead } from "./flush.ts";
import { REPORT_OUTCOMES, REPORT_OUTCOME_LABEL, reportOutcomeHelp, reportWorkWords, type ItemScreen, type ReportOutcome } from "../../shared/practice-item.ts";
import { KeptScroll } from "../KeptScroll.tsx";

interface Props {
  item: ItemScreen;
  /** The statement is pasted (or read), so the judge has something to judge against. */
  statementPasted: boolean;
  /** The seconds spent with the item open, counted without being shown; the attempt records them as minutes. */
  secondsSoFar: () => number;
  onFinished: (attemptId: number) => void;
}

export function ReportForm({ item, statementPasted, secondsSoFar, onFinished }: Props): ReactElement {
  const id = item.itemId;
  const wording = reportWorkWords(item.codeAnswer);
  const [outcome, setOutcome] = useState<ReportOutcome | null>(item.work.outcome);
  const [code, setCode] = useState(item.work.code);
  const [words, setWords] = useState(item.work.words);
  const photos = usePhotos(id, item.work.images, "Pasted screenshot");
  const images = photos.images;
  // The judge's call goes on when the user leaves the problem, so the app keeps how it stands, by the problem (lasting.ts).
  const [busy, setBusy] = useLasting(`practice-box/${id}/busy`, false);
  // A hint being written for this problem (ItemView.tsx keeps it under this name): the work is handed in after it, so the hint is part
  // of the attempt it belongs to.
  const [hinting] = useLasting<null | "hint" | "nudge">(`practice-item/${id}/help`, null);
  useJudgedHere(id, onFinished);
  const press = usePressed<"report" | "again" | "skip" | "nothing">(`report/${item.itemId}`, busy);
  const [problem, setProblem] = useUntilSeen<string | null>(`practice-box/${id}/problem`, null);
  /** The report is handed in but the judge did not run: the three ways on. */
  const [stuckJudge, setStuckJudge] = useLasting<string | null>(`practice-box/${id}/stuck`, item.work.judgeFailure);
  const [askedForCode, setAskedForCode] = useState(false);
  const evidence = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (askedForCode) {
      evidence.current?.scrollIntoView({ block: "nearest" });
      evidence.current?.querySelector("textarea")?.focus({ preventScroll: true });
    }
  }, [askedForCode]);
  const wordsBox = useRef<HTMLTextAreaElement>(null);
  const mic = useMicrophone(wordsBox, setWords, { disabled: busy });

  const keepCode = useKept(code, item.work.code, (v) => window.otto.savePracticeWork(id, { code: v }));
  const keepWords = useKept(words, item.work.words, (v) => window.otto.savePracticeWork(id, { words: v }));
  // A hint reads the saved report: what was typed a moment ago is saved first.
  useSaveBeforeRead(id, async () => {
    await Promise.all([keepCode(), keepWords(), photos.settled()]);
    return null;
  });

  function choose(next: ReportOutcome): void {
    setOutcome(next);
    setAskedForCode(false);
    void window.otto.savePracticeWork(id, { outcome: next });
  }

  /** Hands in the report: the work and the report are saved first, then the judge runs when there is work to read. */
  async function submit(how: "report" | "again" | "skip" | "nothing" = "report"): Promise<void> {
    if (outcome === null) {
      setProblem("Say how it went first.");
      return;
    }
    setProblem(null);
    if (how !== "skip") setAskedForCode(false);
    press.press(how);
    setBusy(true);
    // The latest words and the time spent reach the record before the report does; the minutes come from the time spent alone.
    await Promise.all([window.otto.savePracticeWork(id, { outcome, code, words, seconds: secondsSoFar(), minutes: null, ...(how === "skip" ? { skipCheck: true } : {}) }), photos.settled()]);
    const result = how === "report" ? await window.otto.reportPracticeBack(id) : await window.otto.retryPracticeJudge(id, how);
    if (result.ok) {
      answerJudged(id, result.attemptId);
      return;
    }
    setBusy(false);
    if (result.reason === wording.refusal) setAskedForCode(true);
    else if (result.saved) setStuckJudge(result.reason);
    else setProblem(result.reason);
  }

  // Typed words count as the work of an item whose answer is not code, so the form asks only when none of the three is given.
  const needsCode = outcome === "site_pass" && code.trim() === "" && images.length === 0 && (item.codeAnswer || words.trim() === "");
  const cannotJudge = !statementPasted && (outcome === "site_pass" || outcome === "done") && !needsCode;

  const blocked = busy || mic.busy || hinting !== null;
  const skip = (
    <WorkButton className="quiet" working={press.working("skip")} workingLabel="Saving…" tick={false} disabled={blocked} title="The site's verdict then counts alone." onClick={() => void submit("skip")}>
      {wording.skip}
    </WorkButton>
  );

  return (
    <KeptScroll keep as="section" place={`practice/report/${id}`} className="item-report" aria-label="Report back" onPaste={busy ? undefined : photos.onPaste}>
      <fieldset className="item-outcomes" disabled={busy}>
        <legend className="label">How did it go?</legend>
        {REPORT_OUTCOMES.map((o) => (
          <label key={o} className={outcome === o ? "chosen" : ""}>
            <input type="radio" name={`outcome-${id}`} checked={outcome === o} onChange={() => choose(o)} />
            <span>
              <strong>{REPORT_OUTCOME_LABEL[o]}</strong>
              <span className="muted">{reportOutcomeHelp(o, item.codeAnswer)}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {(outcome === "site_pass" || outcome === "done") && (
        <>
          <div ref={evidence} className={`item-evidence${needsCode && askedForCode ? " asked" : ""}`}>
            <label htmlFor="item-code">{needsCode ? wording.askedLabel : wording.label}</label>
            <textarea id="item-code" className={item.codeAnswer ? "code" : undefined} rows={item.codeAnswer ? 9 : 5} spellCheck={!item.codeAnswer} value={code} placeholder={wording.placeholder} disabled={busy} onChange={(e) => setCode(e.target.value)} />
            {needsCode && askedForCode && (
              <div className="button-row">
                <span>{item.codeAnswer ? "Without code or a screenshot, only the site’s verdict counts." : "Without an answer or a screenshot, only the site’s verdict counts."}</span>
                {skip}
              </div>
            )}
          </div>
          <div className="item-evidence">
            <label htmlFor="item-words">The site's result, or your own words</label>
            <textarea id="item-words" ref={wordsBox} rows={3} value={words} placeholder='For example "Accepted" or "Score 18 of 20", or how you thought about it.' disabled={busy} onChange={(e) => setWords(e.target.value)} />
            {mic.control}
          </div>
          <div className="item-evidence">
            <PhotoList itemId={id} photos={photos} pick="Screenshots" hint="A picture on the clipboard can be pasted anywhere on this form." disabled={busy} />
          </div>
          {cannotJudge && <p>The check needs the problem’s statement.</p>}
        </>
      )}

      <InBottomBar>
        <WorkButton className="primary" working={press.working("report")} workingLabel={outcome === "site_pass" || outcome === "done" ? "Checking…" : "Saving…"} tick={false} disabled={blocked || outcome === null} title={hinting !== null ? "A hint is being written." : undefined} onClick={() => void submit()}>
          Submit
        </WorkButton>
        {problem !== null && <WorkError onRetry={blocked || outcome === null ? undefined : () => void submit()}>{problem}</WorkError>}
        {stuckJudge !== null && (
          <CheckFailure
            busy={blocked}
            retryDisabled={outcome === null}
            retrying={press.working("again")}
            leaving={press.working("nothing")}
            onRetry={() => void submit("again")}
            onLeave={() => void submit("nothing")}
            skip={outcome === "site_pass" && !(needsCode && askedForCode) && skip}
          >
            Your report is saved, but the check failed. {stuckJudge}
          </CheckFailure>
        )}
      </InBottomBar>
    </KeptScroll>
  );
}
