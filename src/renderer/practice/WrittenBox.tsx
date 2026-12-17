// The workspace of a written item (PD-4 items 1 and 3, PD-27): an answer typed in the app (text_box), from one line to a whole essay,
// or work done on paper or a whiteboard (paper). Both have three tabs: Text box, Handwrite (the handwriting pad) and Upload (photos,
// screenshots and files of work done elsewhere, such as a spreadsheet of the working: the user, 2026-12-08), so the user may work wherever
// suits them, in the app or in another one (the user, 2026-12-06). All three are kept and all go to the judge
// together; the tabs only choose which one is on screen. Typed words, ink and files are kept as they come, so leaving the item keeps them.
// Just before Submit or Finish the pad's pages are drawn into pictures and saved with the item, so the judge reads them like photos. A
// picture or file pasted or dropped anywhere in the work goes to Upload.
// A typed answer's text box is as tall as the pane, as the code editor is; on paper it starts a few lines tall, since the work is mostly
// elsewhere.
// Submit saves the work before any call, then the judge reads it against the reference's key points (a verdict that counts). For a design
// kept on paper, the same button reads Finish while nothing is added: it reveals the reference so the user ticks the key points their work
// had (those ticks count nothing). One button, never two, so the screen never asks the user to choose between them (the user, 2026-12-06).
// An item with an answer key asks for a final answer in a one-line box beside Submit, in the bar at the bottom; only that box is compared
// with the key, and the work in the tabs is the work shown: optional, unless the item marks the method too. A wrong answer with work shown
// has the judge say where the work first went wrong.
// The microphone under the text box adds spoken words to it (PD-24).
import { useRef, useState, type ReactElement } from "react";
import { InBottomBar } from "../BottomBar.tsx";
import { useMicrophone } from "../dictation/useMicrophone.tsx";
import { useLasting, useUntilSeen } from "../lasting.ts";
import { usePressed, WorkButton, WorkError } from "../WorkButton.tsx";
import type { ItemScreen, Reveal } from "../../shared/practice-item.ts";
import type { InkDoc } from "../../shared/ink.ts";
import { emptyInk, hasInk, InkPad, renderInkPages } from "./InkPad.tsx";
import { answerJudged, useJudgedHere } from "./judged.ts";
import { PhotoList, usePhotos } from "./Photos.tsx";
import { useKept } from "./use-kept.ts";
import { KeptScroll } from "../KeptScroll.tsx";

interface Props {
  item: ItemScreen;
  onFinished: (attemptId: number) => void;
  /** Finish was pressed with nothing added: the reference is revealed to be ticked. */
  onRevealed: (reveal: Reveal) => void;
}

/** The one line PD-27 puts on a design problem done on paper. */
export const SKETCH_LINE = "With nothing added, Finish shows the reference so you can check your work yourself.";

type Tab = "text" | "write" | "upload";

/** "1 page", "3 files": how much a tab holds, or nothing when it is empty. */
const count = (n: number, one: string, many: string): string => (n === 0 ? "" : `${n} ${n === 1 ? one : many}`);

/** How many words the text holds. */
const wordsIn = (text: string): number => text.split(/\s+/).filter((w) => w !== "").length;

export function WrittenBox({ item, onFinished, onRevealed }: Props): ReactElement {
  const id = item.itemId;
  const paper = item.workspace === "paper";
  const [answer, setAnswer] = useState(item.work.code);
  const photos = usePhotos(id, item.work.images, "Photo of my work", true);
  // The judge's call goes on when the user leaves the problem, so the app keeps how it stands, by the problem (lasting.ts).
  const [busy, setBusy] = useLasting(`practice-box/${id}/busy`, false);
  /** Why the last press failed, and which press it was, so Try again under the button repeats that one. */
  const [problem, setProblem] = useUntilSeen<{ reason: string; how: "submit" | "done" } | null>(`practice-box/${id}/problem`, null);
  useJudgedHere(id, onFinished);
  const press = usePressed<"submit" | "again" | "nothing">(`written/${id}`, busy);
  const [stuckJudge, setStuckJudge] = useLasting<string | null>(`practice-box/${id}/stuck`, item.work.judgeFailure);
  const area = useRef<HTMLTextAreaElement>(null);
  const mic = useMicrophone(area, setAnswer, { disabled: busy });
  const [ink, setInk] = useState<InkDoc>(() => item.work.ink ?? emptyInk());
  const inkWritten = hasInk(ink);
  const hasWork = answer.trim() !== "" || photos.images.length > 0 || inkWritten;
  const asks = item.asksFinalAnswer;
  const [final, setFinal] = useState(item.work.finalAnswer);
  const finalGiven = final.trim() !== "";
  /** Nothing is added to a design that offers ticks: the one button finishes (the reference is shown) instead of submitting. */
  const finishing = item.offersTicks && !hasWork && !finalGiven;
  // Why Submit cannot be pressed yet, in the words its tooltip gives; null when it can.
  const notYet = asks
    ? !finalGiven
      ? "Write your final answer first."
      : item.marksWork && !hasWork
        ? "Show your work too: this problem is marked on how you got the answer."
        : null
    : hasWork
      ? null
      : `Type, handwrite or upload your ${paper ? "work" : "answer"} first.`;
  // An item opens on the tab that holds its work (handwriting first, then files), and on the text box when it has none yet.
  const [tab, setTab] = useState<Tab>(() => (item.work.ink !== null && hasInk(item.work.ink) ? "write" : photos.images.length > 0 && item.work.code.trim() === "" ? "upload" : "text"));

  useKept(answer, item.work.code, (v) => void window.otto.savePracticeWork(id, { code: v }));
  useKept(final, item.work.finalAnswer, (v) => void window.otto.savePracticeWork(id, { finalAnswer: v }));
  useKept(JSON.stringify(ink), JSON.stringify(item.work.ink ?? emptyInk()), (v) => void window.otto.savePracticeWork(id, { ink: JSON.parse(v) as InkDoc }));

  /** The pages drawn into pictures and saved with the item, so the judge reads the latest of them; an empty pad takes them off. */
  async function savePages(): Promise<string | null> {
    await window.otto.savePracticeWork(id, { ink });
    const result = await window.otto.savePracticeInkPages(id, inkWritten ? await renderInkPages(ink) : []);
    return result.ok ? null : result.reason;
  }

  async function submit(how: "submit" | "again" | "nothing"): Promise<void> {
    setProblem(null);
    press.press(how);
    setBusy(true);
    // The latest words, answer and pages reach the record before the work is judged.
    await window.otto.savePracticeWork(id, { code: answer, finalAnswer: final });
    const pagesProblem = await savePages();
    if (pagesProblem !== null) {
      setBusy(false);
      setProblem({ reason: pagesProblem, how: "submit" });
      return;
    }
    const result = how === "submit" ? await window.otto.submitPracticeAnswer(id) : await window.otto.retryPracticeJudge(id, how);
    setBusy(false);
    if (result.ok) answerJudged(id, result.attemptId);
    else if (result.saved) setStuckJudge(result.reason);
    else setProblem({ reason: result.reason, how: "submit" });
  }

  async function done(): Promise<void> {
    setProblem(null);
    setBusy(true);
    const pagesProblem = await savePages();
    if (pagesProblem !== null) {
      setBusy(false);
      setProblem({ reason: pagesProblem, how: "done" });
      return;
    }
    const result = await window.otto.revealPracticeSketch(id);
    setBusy(false);
    if (result.ok) onRevealed(result.reveal);
    else setProblem({ reason: result.reason, how: "done" });
  }

  const textBox = (
    <>
      <textarea
        id="item-answer"
        ref={area}
        className="written"
        rows={paper ? 5 : 16}
        spellCheck
        value={answer}
        aria-label={paper || asks ? "Your work, typed" : "Your answer, typed"}
        placeholder={asks ? "Show your work: the steps and your reasoning." : paper ? "Type your work: the steps, your reasoning and your answer." : "Type your answer."}
        disabled={busy}
        onChange={(e) => setAnswer(e.target.value)}
      />
      {mic.control}
    </>
  );

  // What the work under a final answer is for: optional, unless the item marks how the answer was reached.
  const workLine = item.marksWork
    ? "Show your work: it is marked as well as your final answer."
    : "Showing your work is optional. If your answer is wrong, the judge reads it to find where it went wrong.";

  const tabs: { id: Tab; name: string; holds: string }[] = [
    { id: "text", name: "Text box", holds: count(wordsIn(answer), "word", "words") },
    { id: "write", name: "Handwrite", holds: count(ink.pages.filter((pg) => pg.length > 0).length, "page", "pages") },
    { id: "upload", name: "Upload", holds: count(photos.images.length, "file", "files") },
  ];

  return (
    <KeptScroll as="section" place={`practice/work/${id}`} className={`item-answer item-written ${paper ? "on-paper" : "typed"}`} aria-label={paper || asks ? "Your work" : "Your answer"} onPaste={photos.onPaste} onDrop={photos.onDrop} onDragOver={(e) => e.preventDefault()}>
      <div className="item-work-tabs" role="tablist" aria-label={`How you hand in your ${paper || asks ? "work" : "answer"}`}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`item-tab-${t.id}`} aria-controls={`item-panel-${t.id}`} aria-selected={tab === t.id} className="item-work-tab" onClick={() => setTab(t.id)}>
            {t.name} <span className="item-work-count">{t.holds}</span>
          </button>
        ))}
      </div>
      {item.offersTicks && <p className="item-sketch-line">{SKETCH_LINE}</p>}
      {asks && <p className="item-work-line muted">{workLine}</p>}
      <div role="tabpanel" id="item-panel-text" aria-labelledby="item-tab-text" className="item-tab-panel item-tab-text" hidden={tab !== "text"}>
        {textBox}
      </div>
      <div role="tabpanel" id="item-panel-write" aria-labelledby="item-tab-write" className="item-tab-panel" hidden={tab !== "write"}>
        <InkPad initial={ink} disabled={busy} onChange={setInk} />
      </div>
      <div role="tabpanel" id="item-panel-upload" aria-labelledby="item-tab-upload" className="item-tab-panel item-tab-upload" hidden={tab !== "upload"}>
        <PhotoList
          itemId={id}
          photos={photos}
          files
          pick="Upload files"
          hint="Photos of paper or a whiteboard, screenshots, Excel workbooks (formulas included), PDFs, PowerPoint decks and text files."
        />
      </div>
      {/* At the right end of the bar at the bottom: the final answer box where the item has an answer key, then the one button. */}
      <InBottomBar>
        {asks && (
          <label className="item-final">
            <span className="item-final-name">Final answer</span>
            <input
              type="text"
              value={final}
              placeholder="Final answer"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              onChange={(e) => setFinal(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && notYet === null && !busy && !mic.busy) void submit("submit");
              }}
            />
          </label>
        )}
        {finishing ? (
          <button type="button" className="primary" disabled={busy || mic.busy} title="Shows the reference, so you can check your work against it yourself. It counts for nothing." onClick={() => void done()}>
            {busy ? "Opening…" : "Finish"}
          </button>
        ) : (
          <WorkButton className="primary" working={press.working("submit")} workingLabel="Checking…" tick={false} disabled={busy || mic.busy || notYet !== null} title={notYet ?? undefined} onClick={() => void submit("submit")}>
            Submit
          </WorkButton>
        )}
      </InBottomBar>
      {problem !== null && <WorkError onRetry={() => void (problem.how === "done" ? done() : submit("submit"))}>{problem.reason}</WorkError>}
      {stuckJudge !== null && (
        <div className="practice-problem" role="alert">
          <p>Your work is saved, but the judge could not read it: {stuckJudge}</p>
          <div className="button-row">
            <WorkButton className="primary" working={press.working("again")} workingLabel="Reading…" tick={false} disabled={busy} onClick={() => void submit("again")}>
              Try again
            </WorkButton>
            <WorkButton className="quiet" working={press.working("nothing")} workingLabel="Moving on…" tick={false} disabled={busy} onClick={() => void submit("nothing")}>
              Count nothing and move on
            </WorkButton>
          </div>
        </div>
      )}
    </KeptScroll>
  );
}
