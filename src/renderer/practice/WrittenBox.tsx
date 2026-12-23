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
// An item with an answer key has a fourth tab, Final answer, first in the row and always in the same place, set apart so it is easy to
// notice (the user, 2026-12-18). Only it is compared with the key; the other tabs hold the work shown: optional, unless the item marks a named part of the method too. A wrong answer with work
// shown has the judge say where the work first went wrong. The item opens on Final answer when the answer alone is marked, and on the work
// when the method is marked too. On Final answer stand the item's line on how to enter the answer (apart from the problem, the user,
// 2026-12-18), a box of several lines with the writing tools, and the typed work, folded, to read while answering. On another tab, the
// bar at the bottom shows the answer given, which opens Final answer when pressed.
// The microphone over the text box adds spoken words to it (PD-24). Beside it, Symbols puts a symbol in at the cursor, Formula starts a
// formula in LaTeX between $ signs, Table puts in a table, and Preview shows the text with its formulas drawn under the box
// (WritingTools.tsx); the preview shows by itself once the text holds a formula, until Preview is pressed. The final answer has the same
// tools over its own box. The tools stand over the box, so opening the preview never moves them.
// Where the item writer chose one of the app's own boxes for the final answer (a number and its unit, a list of values, a matrix, a table
// or a formula: AnswerBox.tsx), Final answer holds that box instead of the plain one, and the answer is kept as its parts (answer-record.ts).
// On the Text box tab of an item with a final answer, Use as final answer puts the answer reached in the work into Final answer, read into
// the box's parts where the box has them (final-from-work.ts), and opens that tab.
import { Goal, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { CheckFailure } from "./CheckFailure.tsx";
import { InBottomBar } from "../BottomBar.tsx";
import { FoldSummary } from "../Fold.tsx";
import { RowState } from "../TableParts.tsx";
import { ICON } from "../icons.tsx";
import { shortAnswer } from "../../shared/final-answer.ts";
import { answerGiven, answerText, drawingFrom, drawn, emptyAnswer, isStructured, shortRecord, type AnswerRecord } from "../../shared/answer-record.ts";
import { pickedFromWork, recordFromWork } from "../../shared/final-from-work.ts";
import { AnswerBox } from "./AnswerBox.tsx";
import type { MathFieldHandle } from "./MathField.tsx";
import { useMicrophone } from "../dictation/useMicrophone.tsx";
import { useLasting, useUntilSeen } from "../lasting.ts";
import { usePressed, WorkButton, WorkError } from "../WorkButton.tsx";
import type { ItemScreen, Reveal } from "../../shared/practice-item.ts";
import type { InkDoc, InkSheet } from "../../shared/ink.ts";
import { emptyInk, hasInk, InkPad, usePartPictures, useUnderFigures, type PadFigure } from "./InkPad.tsx";
import { useFigures } from "../figures/FiguresOf.tsx";
import { figureMarks } from "../../shared/figures.ts";
import { loadUnderFigure, renderInkPages, type UnderFigure } from "./ink-draw.ts";
import { answerJudged, useJudgedHere } from "./judged.ts";
import { PhotoList, usePhotos } from "./Photos.tsx";
import { AnswerPicture } from "./AnswerPicture.tsx";
import { TypedDrawing } from "./TypedDrawing.tsx";
import { NOTATIONS } from "../../shared/notations.ts";
import { useKept } from "./use-kept.ts";
import { useSaveBeforeRead } from "./flush.ts";
import { useOneLine } from "./one-line.ts";
import { FormulaText } from "./FormulaText.tsx";
import { WritingTools, type WritingActions, type WritingField } from "./WritingTools.tsx";
import { holdsFormula, holdsTable, mapTables } from "../../shared/markdown-dollars.ts";
import { KeptScroll } from "../KeptScroll.tsx";

interface Props {
  item: ItemScreen;
  onFinished: (attemptId: number) => void;
  /** Finish was pressed with nothing added: the reference is revealed to be ticked. */
  onRevealed: (reveal: Reveal) => void;
}

/** The one line PD-27 puts on a design problem done on paper. */
export const SKETCH_LINE = "With nothing added, Finish shows the reference so you can check your work yourself.";

type Tab = "final" | "text" | "write" | "upload";

/** How much a tab holds, as a count in brackets after its name, or nothing when it is empty. */
const count = (n: number): string => (n === 0 ? "" : `(${n})`);

/** How many words the text holds; a table's words are its cells', not its | signs and fences. */
function wordsIn(text: string): number {
  const words = holdsTable(text) ? mapTables(text, (t) => t.rows.flat().join(" ")) : text;
  return words.split(/\s+/).filter((w) => w !== "").length;
}

export function WrittenBox({ item, onFinished, onRevealed }: Props): ReactElement {
  const id = item.itemId;
  const paper = item.workspace === "paper";
  const [answer, setAnswer] = useState(item.work.code);
  const photos = usePhotos(id, item.work.images, "Photo of my work", true);
  // The judge's call goes on when the user leaves the problem, so the app keeps how it stands, by the problem (lasting.ts).
  const [busy, setBusy] = useLasting(`practice-box/${id}/busy`, false);
  // A hint being written for this problem (ItemView.tsx keeps it under this name): the work is handed in after it, so the hint is part
  // of the attempt it belongs to.
  const [hinting] = useLasting<null | "hint" | "nudge">(`practice-item/${id}/help`, null);
  /** Why the last press failed, and which press it was, so Try again under the button repeats that one. */
  const [problem, setProblem] = useUntilSeen<{ reason: string; how: "submit" | "done" } | null>(`practice-box/${id}/problem`, null);
  useJudgedHere(id, onFinished);
  const press = usePressed<"submit" | "again" | "nothing">(`written/${id}`, busy);
  const [stuckJudge, setStuckJudge] = useLasting<string | null>(`practice-box/${id}/stuck`, item.work.judgeFailure);
  const area = useRef<HTMLTextAreaElement>(null);
  const finalBox = useRef<HTMLTextAreaElement>(null);
  /** The writing tools of the work and of the final answer, for Alt+= to open their Formula window. */
  const tools = useRef<WritingActions>(null);
  const finalTools = useRef<WritingActions>(null);
  const workBox = useCallback(() => area.current, []);
  const finalField = useCallback(() => finalBox.current, []);
  const mic = useMicrophone(area, setAnswer, { disabled: busy });
  const [typedFinal, setFinal] = useState(item.work.finalAnswer);
  const asks = item.asksFinalAnswer;
  // One of the app's own boxes keeps the answer as its parts; its text, which the bar and the preview show, is made from them.
  const editor = isStructured(item.answerEditor) ? item.answerEditor : null;
  // The box opens on what was saved, or empty; it is first saved only once the learner changes it, so opening a problem writes nothing.
  const [opened] = useState<AnswerRecord | null>(() => (editor === null ? null : item.work.finalRecord?.kind === editor.kind ? item.work.finalRecord : emptyAnswer(editor)));
  const [record, setRecord] = useState(opened);
  const boxed = editor !== null && record !== null;
  // A final answer that is a drawing: one page of the pad on the Final answer tab, or a picture the learner added and chose.
  const drawingRecord = record?.kind === "drawing" ? record : null;
  // The figures of the problem's statement (ItemView.tsx gives every figure the item has): a page of the pad can be drawn over each, as on a
  // printed sheet. A figure of the worked solution, which is shown only after the work is handed in, is never offered (the agent, 2026-12-18).
  const held = useFigures();
  const inStatement = new Set(figureMarks(item.statement ?? "").map((m) => m.id));
  const padFigures: PadFigure[] = (held?.figures ?? []).flatMap((f) => (f.state === "drawn" && f.svg !== undefined && inStatement.has(f.id) ? [{ id: f.id, shows: f.shows, svg: f.svg }] : []));
  const underFigures = useUnderFigures(padFigures);
  // A page handed in is drawn over its figure even when the pad has not loaded the figure's picture yet: it is loaded then (the agent, 2026-12-18).
  const figureById = async (figure: string): Promise<UnderFigure | null> => underFigures.get(figure) ?? (await loadUnderFigure(padFigures.find((f) => f.id === figure)?.svg ?? ""));
  // The problem's set of parts, when it has one: the pad offers them, and their pictures are drawn on its pages and in the judge's pictures.
  const partPictures = usePartPictures(item.partSet);
  const final = boxed ? answerText(record, editor) : typedFinal;
  const boxFirst = useRef<HTMLInputElement>(null);
  const boxFormula = useRef<MathFieldHandle | null>(null);
  /** Made again when Use as final answer fills the box, so the box opens on what it was given (a formula field takes its text only when made). */
  const [boxMade, setBoxMade] = useState(0);
  /** What Use as final answer took from the work when it did not fit the answer box; null otherwise. */
  const [unfit, setUnfit] = useState<string | null>(null);
  /** Preview pressed on or off, for the work and for the final answer; until then each shows while its text holds a formula or a table. */
  const [previewChoice, setPreviewChoice] = useLasting<boolean | null>(`practice-box/${id}/preview`, null);
  const preview = previewChoice ?? (holdsFormula(answer) || holdsTable(answer));
  const [finalPreviewChoice, setFinalPreviewChoice] = useLasting<boolean | null>(`practice-box/${id}/final-preview`, null);
  const finalPreview = finalPreviewChoice ?? (holdsFormula(final) || holdsTable(final));
  const previewBox = useRef<HTMLDivElement>(null);
  // While the learner writes at the end of the work, the end of the preview stays in view, so the newest formula shows as it is typed.
  useEffect(() => {
    const box = previewBox.current;
    const el = area.current;
    if (box !== null && el !== null && el.selectionEnd >= el.value.length - 1) box.scrollTop = box.scrollHeight;
  }, [answer, preview]);
  const [ink, setInk] = useState<InkDoc>(() => item.work.ink ?? emptyInk());
  // A picture chosen as the answer and then taken off the Upload tab is no longer the answer.
  useEffect(() => {
    if (drawingRecord?.upload != null && !photos.images.some((im) => im.id === drawingRecord.upload)) setRecord({ ...drawingRecord, upload: null });
  }, [drawingRecord, photos.images]);
  const inkWritten = hasInk(ink);
  const hasWork = answer.trim() !== "" || photos.images.length > 0 || inkWritten;
  const finalGiven = boxed ? answerGiven(record, editor) : final.trim() !== "";
  /** Nothing is added to a design that offers ticks: the one button finishes (the reference is shown) instead of submitting. */
  const finishing = item.offersTicks && !hasWork && !finalGiven;
  // Why Submit cannot be pressed yet, in the words its tooltip gives; null when it can.
  const notYet = asks
    ? !finalGiven
      ? "Give your final answer first."
      : item.marksWork && !hasWork
        ? "Show your work too: this problem is marked on how you got the answer."
        : null
    : hasWork
      ? null
      : `Type, handwrite or upload your ${paper ? "work" : "answer"} first.`;
  // An item opens on Final answer when its answer alone is marked; otherwise on the tab that holds its work (handwriting first, then files),
  // and on the text box when it has none yet. The tab chosen after that is kept by the app, so coming back to the problem shows it again.
  const workTab = (): Tab => (item.work.ink !== null && hasInk(item.work.ink) ? "write" : photos.images.length > 0 && item.work.code.trim() === "" ? "upload" : "text");
  const [tab, setTab] = useLasting<Tab>(`practice-box/${id}/tab`, asks && !item.marksWork ? "final" : workTab());

  /** Opens Final answer with its box ready to type in (the bar's answer, pressed). */
  function toFinal(): void {
    setTab("final");
    requestAnimationFrame(() => (boxFormula.current ?? boxFirst.current ?? finalBox.current)?.focus());
  }

  /** Use as final answer: the part of the work it takes (final-from-work.ts) goes into Final answer, which then opens. */
  function takeAsFinal(): void {
    const el = area.current;
    if (el === null) return;
    const picked = pickedFromWork(el.value, el.selectionStart, el.selectionEnd);
    if (picked === null) return;
    if (!boxed) {
      setFinal(picked);
      setUnfit(null);
      toFinal();
      return;
    }
    const fitted = recordFromWork(editor, picked);
    if (fitted === null) {
      setUnfit(picked);
      return;
    }
    setUnfit(null);
    setRecord(fitted);
    setBoxMade((n) => n + 1);
    toFinal();
  }

  /** Use as final answer on the Handwrite tab: the page on screen, over the figure it was drawn over, becomes the drawn answer. */
  function takePageAsFinal(sheet: InkSheet): void {
    setRecord(drawingFrom(sheet.marks, sheet.under));
    setBoxMade((n) => n + 1);
    setTab("final");
  }

  const keepAnswer = useKept(answer, item.work.code, (v) => window.otto.savePracticeWork(id, { code: v }));
  const keepTyped = useKept(typedFinal, item.work.finalAnswer, (v) => window.otto.savePracticeWork(id, { finalAnswer: v }));
  const keepRecord = useKept(record === null ? "" : JSON.stringify(record), opened === null ? "" : JSON.stringify(opened), (v) => (v === "" ? undefined : window.otto.savePracticeWork(id, { finalRecord: JSON.parse(v) as AnswerRecord })));
  const keepFinal = (): Promise<unknown> => (boxed ? keepRecord() : keepTyped());
  useKept(JSON.stringify(ink), JSON.stringify(item.work.ink ?? emptyInk()), (v) => window.otto.savePracticeWork(id, { ink: JSON.parse(v) as InkDoc }));
  // A hint and Give up read the saved work: the words typed a moment ago, the final answer, and the pad's pages drawn into pictures as they
  // stand now, are saved first.
  useSaveBeforeRead(id, async () => {
    await Promise.all([keepAnswer(), keepFinal(), photos.settled()]);
    return savePages();
  });

  /**
   * The pages drawn into pictures and saved with the item, so the judge reads the latest of them; an empty pad takes them off. A final answer
   * drawn on the pad is drawn into its own picture the same way; a picture the learner chose instead, or an empty page, takes it off.
   */
  async function savePages(): Promise<string | null> {
    await window.otto.savePracticeWork(id, { ink });
    const result = await window.otto.savePracticeInkPages(id, inkWritten ? await renderInkPages(ink, figureById, false, partPictures) : []);
    if (!result.ok) return result.reason;
    if (editor?.kind !== "drawing") return null;
    // A drawing typed in its notation: the app draws its picture from the saved answer (none for a netlist).
    if (drawingRecord?.typed?.used === true && editor.notation != null) {
      const typed = await window.otto.savePracticeTypedPicture(id);
      return typed.ok ? null : typed.reason;
    }
    const picture = drawingRecord !== null && drawingRecord.upload === null && drawn(drawingRecord) ? ((await renderInkPages(drawingRecord.ink, figureById, true, partPictures))[0] ?? null) : null;
    const answer = await window.otto.savePracticeAnswerPicture(id, picture);
    return answer.ok ? null : answer.reason;
  }

  async function submit(how: "submit" | "again" | "nothing"): Promise<void> {
    setProblem(null);
    press.press(how);
    setBusy(true);
    // The latest words, answer, files and pages reach the record before the work is judged.
    await Promise.all([window.otto.savePracticeWork(id, { code: answer, ...(boxed ? { finalRecord: record } : asks ? { finalAnswer: final } : {}) }), photos.settled()]);
    const pagesProblem = await savePages();
    if (pagesProblem !== null) {
      setBusy(false);
      setProblem({ reason: pagesProblem, how: "submit" });
      return;
    }
    const result = how === "submit" ? await window.otto.submitPracticeAnswer(id) : await window.otto.retryPracticeJudge(id, how);
    if (result.ok) {
      answerJudged(id, result.attemptId);
      return;
    }
    setBusy(false);
    if (result.saved) setStuckJudge(result.reason);
    else setProblem({ reason: result.reason, how: "submit" });
  }

  /** Alt+= opens Formula's window, as in a word processor; not while a word is being composed with an input method. */
  function formulaKey(e: KeyboardEvent<WritingField>, which: { current: WritingActions | null }): void {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "=" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      which.current?.formula();
    }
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
      <div className="writing-tools">
        {mic.control}
        <WritingTools field={workBox} workBox={workBox} disabled={busy} preview={preview} onPreview={setPreviewChoice} actions={tools} symbolGroups={item.symbols} />
      </div>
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
        onChange={(e) => {
          setAnswer(e.target.value);
          setUnfit(null);
        }}
        onKeyDown={(e) => formulaKey(e, tools)}
      />
      {/* Under the box at the right, where the pad has it under its page. */}
      {asks && drawingRecord === null && (
        <div className="item-text-foot">
          <button
            type="button"
            className="ink-page-link ink-take-final"
            disabled={busy || answer.trim() === ""}
            title="Puts the text you selected, or the formula, table or line at the cursor, into Final answer"
            // The selection stays as it is, so the button takes what was selected.
            onMouseDown={(e) => e.preventDefault()}
            onClick={takeAsFinal}
          >
            <Goal {...ICON} size={15} />
            Use as final answer
          </button>
        </div>
      )}
      {unfit !== null && (
        <p className="practice-problem item-unfit" role="alert">
          “<FormulaText text={shortAnswer(unfit)} inline />” does not fit this problem's answer box. Select just the answer.
        </p>
      )}
      {preview && answer.trim() !== "" && (
        <div ref={previewBox} className="work-preview lesson-prose" aria-label="Your work, with its formulas drawn">
          <FormulaText text={answer} />
        </div>
      )}
    </>
  );

  // The final answer's own box: several lines, with the writing tools over it. Enter starts a new line, as in every box of several lines in
  // the app, so an answer half written is never handed in by mistake; Ctrl+Enter hands it in when it may be (answer-keys.ts).
  const blocked = busy || mic.busy || hinting !== null;
  const submitByKey = (): void => {
    if (notYet === null && !blocked) void submit("submit");
  };
  // A box's preview draws what the learner typed as formulas: shown once a matrix cell holds more than a plain number, or a table's cell
  // or a list's value holds a formula. A given heading, unit or value name is drawn in the box already, so it never brings one up.
  const boxPreview =
    boxed &&
    (record.kind === "grid"
      ? editor.kind === "grid" && editor.look === "matrix"
        ? record.cells.flat().some((c) => /[\\^_{}]/.test(c))
        : record.cells.slice(record.headings && editor.kind === "grid" && editor.headings !== null ? 1 : 0).flat().some(holdsFormula)
      : record.kind === "values" && record.values.some(holdsFormula));
  const finalPanel = (
    <>
      {drawingRecord !== null ? (
        drawingRecord.typed?.used === true && editor?.kind === "drawing" && editor.notation != null ? (
          <TypedDrawing
            itemId={id}
            notation={editor.notation}
            text={drawingRecord.typed.text}
            disabled={busy}
            onText={(text) => setRecord((r) => (r?.kind === "drawing" ? { ...r, typed: { text, used: true } } : r))}
            onDraw={() => setRecord((r) => (r?.kind === "drawing" ? { ...r, typed: { text: r.typed?.text ?? "", used: false } } : r))}
          />
        ) : drawingRecord.upload !== null ? (
          <div className="item-final-picture">
            <AnswerPicture itemId={id} imageId={drawingRecord.upload} alt="The picture you chose as your final answer" />
            <button type="button" className="quiet" disabled={busy} onClick={() => setRecord({ ...drawingRecord, upload: null })}>
              Draw it instead
            </button>
          </div>
        ) : (
          <InkPad
            key={boxMade}
            initial={drawingRecord.ink}
            single
            figures={padFigures}
            partSet={item.partSet}
            ground={editor?.kind === "drawing" ? (item.partSet?.parts.find((p) => p.id === editor.ground) ?? null) : null}
            pictures={partPictures}
            disabled={busy}
            onChange={(doc) => setRecord((r) => (r?.kind === "drawing" ? { ...r, ink: doc } : r))}
            typeIn={editor?.kind === "drawing" && editor.notation != null ? { label: NOTATIONS[editor.notation].label, onPress: () => setRecord((r) => (r?.kind === "drawing" ? { ...r, upload: null, typed: { text: r.typed?.text ?? "", used: true } } : r)) } : undefined}
          />
        )
      ) : boxed ? (
        <>
          <AnswerBox key={boxMade} editor={editor} record={record} answerExample={item.answerExample} onChange={setRecord} disabled={busy} onSubmitKey={submitByKey} first={boxFirst} formula={boxFormula} focusOnMade={boxMade > 0} />
          {boxPreview && (
            <div className="work-preview lesson-prose" aria-label="Your final answer, with its formulas drawn">
              <FormulaText text={final} />
            </div>
          )}
        </>
      ) : (
        <>
      <div className="writing-tools">
        <WritingTools field={finalField} workBox={finalField} disabled={busy} preview={finalPreview} onPreview={setFinalPreviewChoice} actions={finalTools} symbolGroups={item.symbols} />
      </div>
      <textarea
        id="item-final"
        ref={finalBox}
        className="written item-final-box"
        rows={Math.min(8, Math.max(2, final.split("\n").length + 1))}
        value={final}
        placeholder={item.answerExample ?? undefined}
        aria-label="Your final answer"
        autoComplete="off"
        spellCheck={false}
        disabled={busy}
        onChange={(e) => setFinal(e.target.value)}
        onKeyDown={(e) => {
          formulaKey(e, finalTools);
          if (e.key === "Enter" && e.ctrlKey && !e.altKey && !e.metaKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submitByKey();
          }
        }}
      />
      {finalPreview && final.trim() !== "" && (
        <div className="work-preview lesson-prose" aria-label="Your final answer, with its formulas drawn">
          <FormulaText text={final} />
        </div>
      )}
        </>
      )}
      {answer.trim() !== "" && (
        <details className="item-final-work" open={item.marksWork}>
          <FoldSummary>Your work</FoldSummary>
          <div className="lesson-prose">
            <FormulaText text={answer} />
          </div>
        </details>
      )}
    </>
  );

  // What the work beside a final answer is for: optional, unless the item marks a part of how the answer was reached.
  const workLine = item.marksWork
    ? item.showWork !== null
      ? `Show your work: ${item.showWork}`
      : "Show your work: it is marked as well as your final answer."
    : "Showing your work is optional. If your answer is wrong, the judge reads it to find where it went wrong.";

  const tabs: { id: Tab; name: string; holds: string }[] = [
    { id: "text", name: "Text box", holds: count(wordsIn(answer)) },
    { id: "write", name: "Handwrite", holds: count(ink.pages.filter((pg) => pg.length > 0).length) },
    { id: "upload", name: "Upload", holds: count(photos.images.length) },
  ];

  const uploadFailed = photos.problem !== null && tab !== "upload";
  const tabRow = useRef<HTMLDivElement>(null);
  useOneLine(tabRow, [finalGiven, uploadFailed, ...tabs.map((t) => t.holds)].join("/"));

  function moveTab(e: KeyboardEvent<HTMLDivElement>): void {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const order: Tab[] = tabs.map((t) => t.id);
    if (asks) order.unshift("final");
    const at = order.indexOf(tab);
    const next = order[(at + (e.key === "ArrowRight" ? 1 : -1) + order.length) % order.length] ?? tab;
    setTab(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`#item-tab-${next}`)?.focus();
  }

  return (
    <KeptScroll as="section" keep place={`practice/work/${id}/${tab}`} className={`item-answer item-written ${paper ? "on-paper" : "typed"}`} aria-label={paper || asks ? "Your work" : "Your answer"} onPaste={busy ? undefined : photos.onPaste} onDrop={busy ? undefined : photos.onDrop} onDragOver={(e) => e.preventDefault()}>
      <div ref={tabRow} className="item-work-tabs" role="tablist" onKeyDown={moveTab} aria-label={`How you hand in your ${paper || asks ? "work" : "answer"}`}>
        {asks && (
          <button type="button" role="tab" id="item-tab-final" aria-controls="item-panel-final" aria-selected={tab === "final"} tabIndex={tab === "final" ? 0 : -1} className="item-work-tab item-final-tab" onClick={() => setTab("final")}>
            <Goal {...ICON} size={16} />
            <span className="item-work-name">Final answer</span>
            {!finalGiven && <RowState tone="wait" about="No final answer yet">Empty</RowState>}
          </button>
        )}
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`item-tab-${t.id}`} aria-controls={`item-panel-${t.id}`} aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} className="item-work-tab" onClick={() => setTab(t.id)}>
            <span className="item-work-name">{t.name}</span> {t.holds && <span className="item-work-count">{t.holds}</span>}
            {t.id === "upload" && uploadFailed && (
              <span className="plan-tab-failed" role="img" aria-label="An upload failed" title="An upload failed">
                <TriangleAlert {...ICON} size={15} />
              </span>
            )}
          </button>
        ))}
      </div>
      {asks && tab !== "final" && <p className="item-work-line muted">{workLine}</p>}
      {asks && (
        <div role="tabpanel" id="item-panel-final" aria-labelledby="item-tab-final" className="item-tab-panel item-tab-final" hidden={tab !== "final"}>
          {finalPanel}
        </div>
      )}
      <div role="tabpanel" id="item-panel-text" aria-labelledby="item-tab-text" className="item-tab-panel item-tab-text" hidden={tab !== "text"}>
        {textBox}
      </div>
      <div role="tabpanel" id="item-panel-write" aria-labelledby="item-tab-write" className="item-tab-panel" hidden={tab !== "write"}>
        <InkPad initial={ink} pageKey={`practice-box/${id}/sheet`} disabled={busy} onChange={setInk} figures={padFigures} partSet={item.partSet} pictures={partPictures} onUseAsFinal={drawingRecord !== null ? takePageAsFinal : undefined} />
      </div>
      <div role="tabpanel" id="item-panel-upload" aria-labelledby="item-tab-upload" className="item-tab-panel item-tab-upload" hidden={tab !== "upload"}>
        <PhotoList
          itemId={id}
          photos={photos}
          visible={tab === "upload"}
          files
          disabled={busy}
          hint="Photos of paper or a whiteboard, screenshots, Excel workbooks (formulas included), PDFs, PowerPoint decks and text files."
          onUseAsFinal={
            drawingRecord === null
              ? undefined
              : (im) => {
                  // The picture becomes the one answer: a drawing typed in the box's notation is kept, but no longer used.
                  setRecord({ ...drawingRecord, upload: im.id, ...(drawingRecord.typed === undefined ? {} : { typed: { ...drawingRecord.typed, used: false } }) });
                  setTab("final");
                }
          }
          finalId={drawingRecord?.upload ?? null}
        />
      </div>
      {/* At the right end of the bar at the bottom: the final answer given, while another tab is open (pressed, it opens Final answer),
          then the one button. */}
      <InBottomBar>
        {finishing && <span className="item-sketch-line">{SKETCH_LINE}</span>}
        {asks && tab !== "final" && finalGiven && (
          <button type="button" className="item-final-chip" onClick={toFinal}>
            <span className="item-final-name">Final answer</span>
            <span className="item-final-short">
              <FormulaText text={(boxed ? shortRecord(record, editor) : null) ?? shortAnswer(final)} inline />
            </span>
          </button>
        )}
        {finishing ? (
          <button type="button" className="primary" disabled={blocked} title="Shows the reference, so you can check your work against it yourself. It counts for nothing." onClick={() => void done()}>
            {busy ? "Opening…" : "Finish"}
          </button>
        ) : (
          <WorkButton className="primary" working={press.working("submit")} workingLabel="Checking…" tick={false} disabled={blocked || notYet !== null} title={notYet ?? (hinting !== null ? "A hint is being written." : undefined)} onClick={() => void submit("submit")}>
            Submit
          </WorkButton>
        )}
        {problem !== null && <WorkError onRetry={blocked || (finishing ? problem.how !== "done" : problem.how !== "submit" || notYet !== null) ? undefined : () => void (finishing ? done() : submit("submit"))}>{problem.reason}</WorkError>}
        {stuckJudge !== null && (
          <CheckFailure
            busy={blocked}
            retryDisabled={notYet !== null}
            retrying={press.working("again")}
            leaving={press.working("nothing")}
            onRetry={() => void submit("again")}
            onLeave={() => void submit("nothing")}
          >
            Your work is saved, but the check failed. {stuckJudge}
          </CheckFailure>
        )}
      </InBottomBar>
    </KeptScroll>
  );
}
