// Doing a Practice item (PD-24, PD-25, PD-27, PD-28): what the item screen asks of the core. It keeps the user's work as they go (typed
// text, photos of paper work), makes the live calls (a hint, the judge) on the user's press, counts the outcomes by the rules (rules.ts),
// reveals the reference of a design kept on paper for the user's own ticks, sets a broken problem aside and asks for its replacement at
// once, and tells the app when an item is finished so a backup can follow (PD-34).
//
// An item's work and report are saved before any call (PD-33): when the judge cannot run, the report stays, the screen says why, and the
// user may try again, skip the approach check (a site's verdict then counts alone), or count nothing.
import { systemClock, timestamp } from "../clock.ts";
import { logEvent } from "../events.ts";
import { answerGiven, answerText, fitAnswer, isStructured, typedDrawing, type AnswerRecord } from "../../shared/answer-record.ts";
import { NOTATIONS, drawsPicture, type NotationName } from "../../shared/notations.ts";
import type { NotationPicture } from "../notations/draw.ts";
import { answersWithCode } from "../../shared/practice-lists.ts";
import { reportWorkWords, type AddImageResult, type CodeBoxStatus, type ItemScreen, type JudgeRecord, type OpenItemResult, type PointView, type PracticeOk, type ReportResult, type ResultOpenResult, type RevealResult, type RunTestsResult, type WorkPatch as WorkPatchInput } from "../../shared/practice-item.ts";
import type { CodeTestsRecord } from "../containers/code-tests.ts";
import type { ContestResult } from "../../shared/practice-conversation.ts";
import { codeBoxStatus, hasTests, runItemTests, testsView, type CodeRunDeps } from "./code-item.ts";
import { contestVerdict } from "./contest.ts";
import { asksFinalAnswer, compareFinal } from "./answer-key.ts";
import { askHint, showNudge, type DoingDeps, type HintOutcome } from "./hints.ts";
import { deleteImage, imageTypeOf, readImage, saveImage } from "./images.ts";
import { isWritten, itemContext, type ItemContext, answerPictureIn } from "./item-context.ts";
import { saveWorkFile } from "./work-files.ts";
import { itemScreen, offersTicks, resultView } from "./item-screen.ts";
import { attemptById, itemById, patchItemContent, referenceByline } from "./items.ts";
import { judgedPass, methodShown, runJudge } from "./judge.ts";
import { backToRung, chooseAfterHints, PracticeRefused, recordResult, setItemAside, type ResultEffect } from "./rules.ts";
import { checkingHolders, bankRowOf, entryById, markSourceBroken, setBankStatement } from "./store.ts";
import { answerPictureOf, hasShownWork, imageViews, isPicture, pagesOf, patchWork, photosOf, workOf, type ImageRef, type WorkRow } from "./work.ts";
import type { PracticeWriter } from "./writer-queue.ts";

export interface DoingOptions extends DoingDeps {
  /** The item writer, which writes an entry's next item when the user leaves the result screen and a broken problem's replacement at once. */
  writer: Pick<PracticeWriter, "afterResult" | "writeNow">;
  /** Something the window shows changed (a hint came, an item was finished). */
  onChange?: () => void;
  /** An item was finished: the app takes a backup (PD-34). */
  onFinished?: (info: { attemptId: number; entryId: number }) => void;
  /** What draws a drawing the learner typed in its box's notation (stage F2 of "Answers that fit the problem"); without it nothing is drawn. */
  notations?: { drawNotation?(kind: NotationName, text: string): Promise<NotationPicture> };
}

const failed = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const gone = "That problem is not there any more.";
/** The verdict of an answer that does not match the key. */
const KEY_MISS = "Not yet: the answer does not match the key";
/** The verdicts of a final answer the judge decided (fair judging, the user, 2026-12-18). */
const FINAL_WRONG = "Not yet: the answer is wrong";
const FINAL_RIGHT = "Passed: the answer is right";

/**
 * True when the report holds what the approach is judged from: the code or a screenshot of it for a coding item, and for any other
 * item (an answer in words, numbers or a worked solution) its answer, its words or a screenshot.
 */
const hasEvidence = (w: WorkRow, codeAnswer: boolean): boolean => w.code.trim() !== "" || w.images.length > 0 || (!codeAnswer && w.words.trim() !== "");
/** True when the work holds anything the judge can read. */
const hasAnyWork = (w: WorkRow): boolean => w.code.trim() !== "" || w.images.length > 0 || w.words.trim() !== "";
/** True when the work shown beside a final answer holds anything the judge can read: typed text, photos, files or handwritten pages. */

export class PracticeDoing {
  private readonly o: DoingOptions;

  constructor(options: DoingOptions) {
    this.o = options;
  }

  private get clock() {
    return this.o.clock ?? systemClock;
  }

  private changed(): void {
    this.o.onChange?.();
  }

  /** What running the item's tests needs: the study record and the checking containers the call layer was given. */
  private codeDeps(): CodeRunDeps {
    return { db: this.o.db, ...(this.o.clock === undefined ? {} : { clock: this.o.clock }), ...(this.o.call?.codeChecking === undefined ? {} : { codeChecking: this.o.call.codeChecking }) };
  }

  /** A refusal of the rules, in plain words; anything else is a bug and goes on. */
  private refusal(e: unknown): { ok: false; reason: string } {
    if (e instanceof PracticeRefused) return failed(e.message);
    throw e;
  }

  // ---- Opening and keeping the work --------------------------------------------------------------------

  /** The item screen for an item the writer opened. */
  screenOf(itemId: number): OpenItemResult {
    const item = itemById(this.o.db, itemId);
    const entry = item === null ? null : entryById(this.o.db, item.entryId);
    return item === null || entry === null ? failed(gone) : { ok: true, item: itemScreen(this.o.db, entry, item) };
  }

  private open(itemId: number): ItemContext | null {
    const ctx = itemContext(this.o.db, itemId);
    return ctx === null || ["finished", "set_aside", "withdrawn"].includes(ctx.item.state) ? null : ctx;
  }

  /** A statement the user pasted, saved at once on the item and on its bank problem; no call is made (P-15). */
  saveStatement(itemId: number, text: string): PracticeOk {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    if (ctx.item.content.workspace !== "outside_site") return failed("Only a problem on an outside site is pasted.");
    const statement = text.trim() === "" ? null : text;
    patchItemContent(this.o.db, itemId, { statement });
    const row = bankRowOf(this.o.db, ctx.entry.subject ?? "", ctx.item.spec, ctx.item.content.url);
    if (row !== null && statement !== null) setBankStatement(this.o.db, row.id, statement);
    patchWork(this.o.db, itemId, {}, this.o.clock);
    return { ok: true };
  }

  /** What the user typed or chose, saved as they go. The timer's first moments do not start the item. */
  saveWork(itemId: number, patch: WorkPatchInput): PracticeOk {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    const onlyTimer = Object.keys(patch).length === 1 && patch.seconds !== undefined;
    // A guard against a broken message: the timer only counts up, so a smaller or negative reading is not kept.
    const seconds = patch.seconds === undefined ? undefined : Math.max(ctx.work?.seconds ?? 0, Math.max(0, patch.seconds));
    const { seconds: _timer, finalRecord: sent, ...rest } = patch;
    // A final answer given in one of the app's own boxes is kept as its parts, held to the item's box, with its text made from them, so
    // the two never disagree.
    let final: { finalRecord?: AnswerRecord; finalAnswer?: string } = {};
    if (sent !== undefined) {
      const editor = ctx.item.content.answerEditor;
      const record = isStructured(editor) ? fitAnswer(sent, editor) : null;
      if (record === null || !isStructured(editor)) return failed("That answer could not be read.");
      final = { finalRecord: record, finalAnswer: answerText(record, editor) };
    }
    patchWork(this.o.db, itemId, { ...rest, ...final, ...(seconds === undefined ? {} : { seconds }) }, this.o.clock, !onlyTimer || (seconds ?? 0) >= 60);
    return { ok: true };
  }

  /**
   * A screenshot of a site's result (PD-34), or for a written item any file of the work the app can read (a photo, a PDF, a spreadsheet;
   * work-files.ts), saved as given under `sources/practice/` with the item.
   */
  addImage(itemId: number, name: string, bytes: Uint8Array): AddImageResult {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    const images = ctx.work?.images ?? [];
    const id = images.reduce((top, i) => Math.max(top, i.id), 0) + 1;
    const saved = isWritten(ctx.item.content.workspace) ? saveWorkFile(this.o.studyDir, itemId, id, name, bytes, this.o.clock) : saveImage(this.o.studyDir, itemId, id, name, bytes, this.o.clock);
    if (!saved.ok) return failed(saved.reason);
    const next = [...images, { id, ...saved.ref }];
    patchWork(this.o.db, itemId, { images: next }, this.o.clock);
    return { ok: true, images: imageViews(next) };
  }

  /**
   * The user's handwritten pages as pictures (PD-27): they replace every picture of the item's earlier pages, in page order, named
   * "Handwritten page 1", "Handwritten page 2", and so on, and are saved like any photo, so backups and the model's scaled copy work the
   * same. Photos the user added are untouched. An empty list takes the pages off. Pages that are the same pictures as the ones kept change
   * nothing, so pressing Submit again never throws a kept judge answer away. The window calls this just before Submit and Finish.
   */
  saveInkPages(itemId: number, pages: readonly Uint8Array[]): AddImageResult {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    if (!isWritten(ctx.item.content.workspace)) return failed("Handwriting is only for a written answer, not for code.");
    const images = ctx.work?.images ?? [];
    const old = pagesOf(images);
    const same = old.length === pages.length && old.every((ref, i) => readImage(this.o.studyDir, ref.file)?.equals(pages[i] as Uint8Array) === true);
    if (same) return { ok: true, images: imageViews(images) };
    // The new pictures take ids above every id in use, so a new file never overwrites an old page's until the old ones are deleted below.
    let id = images.reduce((top, i) => Math.max(top, i.id), 0);
    const made: ImageRef[] = [];
    for (const [i, bytes] of pages.entries()) {
      id += 1;
      const saved = saveImage(this.o.studyDir, itemId, id, `Handwritten page ${i + 1}`, bytes, this.o.clock);
      if (!saved.ok) {
        for (const ref of made) deleteImage(this.o.studyDir, ref.file);
        return failed(saved.reason);
      }
      made.push({ id, ...saved.ref, page: i + 1 });
    }
    const next = [...images.filter((i) => i.page === undefined), ...made];
    // A kept judge answer stays: the pages are drawn from the saved ink, and a change to the ink already takes the kept answer away
    // (patchWork), so new pictures of the same ink never throw it away.
    const kept = ctx.work?.judge;
    patchWork(this.o.db, itemId, kept == null ? { images: next } : { images: next, judge: kept }, this.o.clock);
    for (const ref of old) deleteImage(this.o.studyDir, ref.file);
    return { ok: true, images: imageViews(next) };
  }

  /**
   * The picture of a final answer drawn on the pad (stage E of "Answers that fit the problem"): it replaces the one kept before, is saved
   * like any photo, and is named "Final answer, drawn". Null takes it off. The same picture as the one kept changes nothing, so a kept judge
   * answer stays, as for the pages.
   */
  saveAnswerPicture(itemId: number, picture: Uint8Array | null, name = "Final answer, drawn"): AddImageResult {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    if (!isWritten(ctx.item.content.workspace)) return failed("A drawn answer is only for a written answer, not for code.");
    const images = ctx.work?.images ?? [];
    const old = answerPictureOf(images);
    if (old === undefined && picture === null) return { ok: true, images: imageViews(images) };
    if (old !== undefined && picture !== null && readImage(this.o.studyDir, old.file)?.equals(picture) === true) return { ok: true, images: imageViews(images) };
    const rest = images.filter((i) => i !== old);
    let next = rest;
    if (picture !== null) {
      const id = images.reduce((top, i) => Math.max(top, i.id), 0) + 1;
      const saved = saveImage(this.o.studyDir, itemId, id, name, picture, this.o.clock);
      if (!saved.ok) return failed(saved.reason);
      next = [...rest, { id, ...saved.ref, answer: true }];
    }
    const kept = ctx.work?.judge;
    patchWork(this.o.db, itemId, kept == null ? { images: next } : { images: next, judge: kept }, this.o.clock);
    if (old !== undefined) deleteImage(this.o.studyDir, old.file);
    return { ok: true, images: imageViews(next) };
  }

  /**
   * The picture of a drawing typed in its box's notation (FEN, SMILES, ABC, DOT), for the window to show under what was typed: drawn in the
   * drawing tools, as a data address. A netlist is read, not drawn.
   */
  async drawNotation(itemId: number, text: string): Promise<{ ok: true; picture: string } | { ok: false; reason: string; unavailable: boolean }> {
    const ctx = this.open(itemId);
    const editor = ctx?.item.content.answerEditor;
    if (ctx === null || editor?.kind !== "drawing" || editor.notation == null || !drawsPicture(editor.notation)) return { ok: false, reason: gone, unavailable: false };
    const notations = this.o.notations;
    if (notations?.drawNotation === undefined) return { ok: false, reason: "This copy of the app does not draw typed notations.", unavailable: true };
    const drawn = await notations.drawNotation(editor.notation, text);
    if (!drawn.ok) return { ok: false, reason: drawn.problems.join(" "), unavailable: drawn.unavailable === true };
    return { ok: true, picture: `data:image/png;base64,${Buffer.from(drawn.picture.data).toString("base64")}` };
  }

  /**
   * Before a typed drawing is read: its picture becomes the final answer's picture, named for its notation, in place of a drawn one. A
   * netlist, or text the tools could not draw, leaves no picture, and the judge reads the text alone (a failure of the tools never stops
   * an answer). An answer that is not typed changes nothing here.
   */
  async saveTypedPicture(itemId: number): Promise<AddImageResult> {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    const editor = ctx.item.content.answerEditor;
    const record = ctx.work?.finalRecord ?? null;
    const typed = record !== null && isStructured(editor) ? typedDrawing(record, editor) : null;
    if (typed === null) return { ok: true, images: imageViews(ctx.work?.images ?? []) };
    const drawn = drawsPicture(typed.notation) && typed.text.trim() !== "" ? await this.o.notations?.drawNotation?.(typed.notation, typed.text) : undefined;
    return this.saveAnswerPicture(itemId, drawn?.ok === true ? drawn.picture.data : null, `Final answer, typed in ${NOTATIONS[typed.notation].label}`);
  }

  removeImage(itemId: number, imageId: number): AddImageResult {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    const images = ctx.work?.images ?? [];
    const gonePicture = images.find((i) => i.id === imageId);
    if (gonePicture !== undefined) deleteImage(this.o.studyDir, gonePicture.file);
    const next = images.filter((i) => i.id !== imageId);
    patchWork(this.o.db, itemId, { images: next }, this.o.clock);
    return { ok: true, images: imageViews(next) };
  }

  /** A saved picture as a data address the window can show; null when the file is gone or is not a picture (the window shows a file's name). */
  imageData(itemId: number, imageId: number): string | null {
    const ref = workOf(this.o.db, itemId)?.images.find((i) => i.id === imageId);
    const bytes = ref === undefined || !isPicture(ref) ? null : readImage(this.o.studyDir, ref.file);
    return ref === undefined || bytes === null ? null : `data:${ref.mediaType};base64,${bytes.toString("base64")}`;
  }

  /** The picture of the page that holds an item's figure as a data address the window can show; null when the item has none or the file is gone. */
  figureData(itemId: number): string | null {
    const file = itemById(this.o.db, itemId)?.content.figure;
    const bytes = file == null ? null : readImage(this.o.studyDir, file);
    return bytes === null ? null : `data:${imageTypeOf(bytes) ?? "image/jpeg"};base64,${bytes.toString("base64")}`;
  }

  // ---- The code box (PD-26) -----------------------------------------------------------------------------------

  /** Whether the code box can run this item's code now (Docker running, the language's checking container there), and if not why. */
  async codeBox(itemId: number): Promise<CodeBoxStatus> {
    const ctx = this.open(itemId);
    const language = ctx?.item.content.code?.language;
    if (ctx === null || language === undefined) return { ready: false, reason: "no_container", text: gone };
    return codeBoxStatus(this.codeDeps(), checkingHolders(this.o.db, ctx.entry), language);
  }

  /**
   * Run: the example tests on the code as saved, in one sealed container start, in the subject's checking container for the item's language.
   * It counts for nothing: no attempt, no hint, no result. Each test's result and any error come back, and the user's own output apart.
   */
  async runTests(itemId: number): Promise<RunTestsResult> {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    const c = ctx.item.content;
    if (!hasTests(c) || c.code === null) return failed("This problem has no tests to run.");
    const code = ctx.work?.code ?? "";
    if (code.trim() === "") return failed("Write your code first.");
    const out = await runItemTests(this.codeDeps(), checkingHolders(this.o.db, ctx.entry), c.code, code, "examples");
    if (out.kind === "unavailable") return { ok: false, reason: out.status.text, box: out.status };
    if (out.kind === "failed") return failed(out.reason);
    return { ok: true, run: testsView(out.record) };
  }

  // ---- Helps ---------------------------------------------------------------------------------------------------

  async hint(itemId: number, stuck: string): Promise<HintOutcome> {
    const result = await askHint(this.o, itemId, stuck);
    this.changed();
    return result;
  }

  async nudge(itemId: number): Promise<HintOutcome> {
    const result = await showNudge(this.o, itemId);
    this.changed();
    return result;
  }

  /** Study opens the skill's note beside the item, with no call; a pass after it counts as study (P-14). */
  study(itemId: number): PracticeOk {
    if (this.open(itemId) === null) return failed(gone);
    patchWork(this.o.db, itemId, { studied: true }, this.o.clock);
    return { ok: true };
  }

  /**
   * "This problem is broken" (PD-24): the item is set aside with its reason and nothing counts; the bank problem or outside link is marked
   * broken, so the item writer and every later section call are given it and never pick it; and a replacement for the same rung is written
   * at once, past the usage stop (the user pressed), without holding the window.
   */
  broken(itemId: number, reason: string): PracticeOk {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    const why = reason.trim() === "" ? "marked broken" : reason.trim();
    try {
      setItemAside({ db: this.o.db, ...(this.o.clock === undefined ? {} : { clock: this.o.clock }) }, itemId, why);
    } catch (e) {
      return this.refusal(e);
    }
    markSourceBroken(this.o.db, ctx.entry.subject ?? "", ctx.item.spec, ctx.item.content, why, this.clock);
    logEvent(this.o.db, "practice_item_broken", { itemId, entryId: ctx.entry.id, reason: why }, this.clock);
    void this.o.writer
      .writeNow([ctx.entry.id])
      .catch((e: unknown) => logEvent(this.o.db, "practice_writer_failed", { error: e instanceof Error ? e.message : String(e) }, this.clock))
      .finally(() => this.changed());
    this.changed();
    return { ok: true };
  }

  // ---- Finishing an item -----------------------------------------------------------------------------------------

  /** The minutes the attempt records: what the user wrote, else the timer's, rounded up to a whole minute. */
  private minutesOf(w: WorkRow | null): number | null {
    if (w === null) return null;
    return w.minutes ?? (w.seconds > 0 ? Math.max(1, Math.round(w.seconds / 60)) : null);
  }

  private finish(ctx: ItemContext, how: { outcome: "pass" | "miss" | "gave_up" | "nothing"; verdict: string; score?: number | null; judge?: unknown; keyMatched?: boolean; finalBy?: "code" | "judge"; ticks?: PointView[]; tests?: CodeTestsRecord }): ReportResult {
    const w = ctx.work;
    let effect: ResultEffect;
    try {
      effect = recordResult(
        { db: this.o.db, ...(this.o.clock === undefined ? {} : { clock: this.o.clock }) },
        {
          itemId: ctx.item.id,
          outcome: how.outcome,
          hints: (w?.hints.length ?? 0) > 0,
          studied: w?.studied === true,
          score: how.score ?? null,
          verdict: how.verdict,
          minutes: this.minutesOf(w),
          work: w === null ? null : { code: w.code, words: w.words, images: w.images.map((i) => i.file), ...(asksFinalAnswer(ctx.item.content) ? { finalAnswer: w.finalAnswer, ...(w.finalRecord === null ? {} : { finalRecord: w.finalRecord }) } : {}), ...(how.keyMatched === undefined ? {} : { keyMatched: how.keyMatched }), ...(how.finalBy === undefined ? {} : { finalBy: how.finalBy }), ...(how.ticks === undefined ? {} : { ticks: how.ticks }) },
          hintRecords: w?.hints ?? [],
          outcomeReported: w?.outcome ?? null,
          ...(how.judge === undefined ? {} : { judge: how.judge }),
          ...(how.tests === undefined ? {} : { tests: how.tests }),
          // The skills the judge named weak in a capstone's work (PD-39).
          ...((how.judge as JudgeRecord | undefined)?.weak === undefined ? {} : { weak: (how.judge as JudgeRecord).weak }),
        },
      );
    } catch (e) {
      const refused = this.refusal(e);
      return { ...refused, saved: true };
    }
    if (w !== null && w.judgeFailure !== null) patchWork(this.o.db, ctx.item.id, { judgeFailure: null }, this.o.clock, false);
    logEvent(this.o.db, "practice_item_finished", { itemId: ctx.item.id, entryId: ctx.entry.id, attemptId: effect.attemptId, countedAs: effect.countedAs, ...(effect.weakEntryIds.length === 0 ? {} : { weak: effect.weakEntryIds }) }, this.clock);
    // The skills a capstone's work was found weak in have their waiting items written again, aimed at what was found (PD-17, PD-39).
    for (const id of effect.weakEntryIds) this.o.writer.afterResult(id);
    this.o.onFinished?.({ attemptId: effect.attemptId, entryId: ctx.entry.id });
    this.changed();
    return { ok: true, attemptId: effect.attemptId };
  }

  /** Give up (PD-24): the item counts as not yet, like a miss, and the result screen opens with the reference solution. */
  giveUp(itemId: number): ReportResult {
    const ctx = this.open(itemId);
    if (ctx === null) return { ...failed(gone), saved: false };
    return this.finish(ctx, { outcome: "gave_up", verdict: "gave up" });
  }

  /** Report back (PD-25): the report is saved first, then the judge reads the work when there is work to read. */
  async report(itemId: number): Promise<ReportResult> {
    const ctx = this.open(itemId);
    if (ctx === null) return { ...failed(gone), saved: false };
    if (ctx.item.content.workspace !== "outside_site") return { ...failed("This problem is answered in the app, not reported back."), saved: false };
    const w = ctx.work;
    if (w === null || w.outcome === null) return { ...failed("Say how it went first."), saved: false };
    // The work and the report are saved before any call, so the judge can run later after an outage (PD-33).
    patchWork(this.o.db, itemId, { reportedAt: timestamp(this.clock()), judgeFailure: null }, this.o.clock);
    return this.settle(itemId, "again");
  }

  /**
   * Submit, for an item answered in the app: the work (typed text, handwritten pages, photos and files) is saved before any call. An item with an
   * answer key asks for a final answer, compared alone with the key by code (all or nothing); the work is then the work shown, which
   * the judge reads for where it first went wrong when the answer is wrong, and for key points when the item's checks list the judge
   * (PD-5, PD-27). A code box item with tests has them run on its code, every test, hidden ones too: a test
   * that fails is "not yet" at once, with no model asked; with every test passed, the judge reads the approach when the item's checks list
   * it, and otherwise it is a pass (PD-26). A code box item with no tests (an older one) is read by the judge alone.
   */
  async submit(itemId: number): Promise<ReportResult> {
    const ctx = this.open(itemId);
    if (ctx === null) return { ...failed(gone), saved: false };
    const c = ctx.item.content;
    if (c.workspace === "outside_site") return { ...failed("This problem is reported back from its site."), saved: false };
    const w = ctx.work;
    if (w?.revealedAt != null) return { ...failed("You have seen the reference, so a verdict cannot be given on this problem. Finish your ticks."), saved: false };
    const typed = (w?.code ?? "").trim() !== "";
    const photos = isWritten(c.workspace) && (w?.images.length ?? 0) > 0;
    if (asksFinalAnswer(c)) {
      // In one of the app's own boxes, what the problem gives (a unit, a heading, a given cell) is no answer of the learner's.
      const editor = c.answerEditor;
      const given = w?.finalRecord != null && isStructured(editor) ? answerGiven(w.finalRecord, editor) : (w?.finalAnswer ?? "").trim() !== "";
      if (!given) return { ...failed("Give your final answer first, on the Final answer tab."), saved: false };
      // A problem marked on how the answer was reached needs the way shown; one marked on its answer alone may be submitted with no work.
      if (c.checks.includes("judge") && !typed && !photos) return { ...failed(c.showWork != null ? `Show your work too: this problem marks ${c.showWork.replace(/[.]$/, "")}.` : "Show your work too: this problem is marked on how you got the answer as well as the answer."), saved: false };
    } else if (!typed && !photos) return { ...failed(c.workspace === "paper" ? "Write your work on the pad, type it or upload a photo or file of it first." : c.workspace === "text_box" ? "Type your answer, write it on the pad or upload a photo or file of it first." : "Type your answer first."), saved: false };
    if (hasTests(c) && !typed) return { ...failed("Write your code first."), saved: false };
    patchWork(this.o.db, itemId, { reportedAt: timestamp(this.clock()), judgeFailure: null }, this.o.clock);
    return this.settleInApp(itemId, "again");
  }

  // ---- A design kept on paper: the reveal and the user's ticks (PD-5 check 5, PD-27) -----------------------------

  /**
   * Finish on a design problem whose work stays on paper: the reference design is revealed with its key points. It is only for an item with
   * no typed work, no photo and no final answer; typed work or a photo gets the judge's verdict, which counts, so the user submits it instead. Nothing is
   * judged here, and what the ticks decide counts for nothing.
   */
  reveal(itemId: number): RevealResult {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    if (!offersTicks(ctx.item)) return failed("This problem is checked by a verdict, not by your own ticks.");
    const w = ctx.work;
    if (w !== null && ((w.code ?? "").trim() !== "" || w.finalAnswer.trim() !== "" || w.images.length > 0)) return failed("You added work, so Submit it for a verdict that counts. Take it off to check your work against the reference yourself.");
    if (w?.revealedAt == null) patchWork(this.o.db, itemId, { revealedAt: timestamp(this.clock()), ticks: [] }, this.o.clock);
    return { ok: true, reveal: { reference: ctx.item.content.reference as string, byline: referenceByline(ctx.item), keyPoints: ctx.item.content.keyPoints } };
  }

  /** The key points ticked so far, kept as the user goes (numbers counted from 0, each once, in order). */
  saveTicks(itemId: number, ticks: readonly number[]): PracticeOk {
    const ctx = this.open(itemId);
    if (ctx === null) return failed(gone);
    if (ctx.work?.revealedAt == null) return failed("Press Finish first, so the reference is shown.");
    const kept = [...new Set(ticks)].filter((n) => Number.isInteger(n) && n >= 0 && n < ctx.item.content.keyPoints.length).sort((a, b) => a - b);
    patchWork(this.o.db, itemId, { ticks: kept }, this.o.clock);
    return { ok: true };
  }

  /** The user has ticked what their sketch had: the item is finished and counts nothing; the ticks tell the item writer what the next item is for. */
  finishTicks(itemId: number): ReportResult {
    const ctx = this.open(itemId);
    if (ctx === null) return { ...failed(gone), saved: false };
    const w = ctx.work;
    if (w?.revealedAt == null || !offersTicks(ctx.item)) return { ...failed("Press Finish on your work first."), saved: false };
    const ticked = new Set(w.ticks ?? []);
    const points: PointView[] = ctx.item.content.keyPoints.map((text, i) => ({ text, covered: ticked.has(i), why: "" }));
    return this.finish(ctx, { outcome: "nothing", verdict: `Checked by your own ticks: ${points.filter((p) => p.covered).length} of ${points.length} key points`, ticks: points });
  }

  /** "Back to rung N" on a weak finding (PD-21, PD-39): the user's choice; the skill's next item is written for the rung it goes back to. */
  backToRung(findingId: number): PracticeOk {
    try {
      const effect = backToRung({ db: this.o.db, ...(this.o.clock === undefined ? {} : { clock: this.o.clock }) }, findingId);
      this.o.writer.afterResult(effect.entryId);
    } catch (e) {
      return this.refusal(e);
    }
    this.changed();
    return { ok: true };
  }

  private async settleInApp(itemId: number, how: "again" | "nothing"): Promise<ReportResult> {
    const ctx = this.open(itemId);
    const w = ctx?.work ?? null;
    if (ctx === null || w === null) return { ...failed(gone), saved: false };
    if (how === "nothing") return this.finish(ctx, { outcome: "nothing", verdict: "Counted for nothing" });
    const c = ctx.item.content;
    if (hasTests(c)) return this.settleCode(itemId, ctx, w);
    // An item that asks for a final answer (fair judging, the user, 2026-12-18): code settles it alone only when it is sure; otherwise the
    // judge decides it by meaning, reading the work beside it. Work the item marks is also read by its key points.
    if (asksFinalAnswer(c)) {
      const byCode = compareFinal(c, w.finalAnswer, hasShownWork(w, answerPictureIn(w)?.file), w.finalRecord);
      if (byCode === "wrong") return this.finish(ctx, { outcome: "miss", verdict: KEY_MISS, keyMatched: false, finalBy: "code" });
      if (byCode === "right" && !c.checks.includes("judge")) return this.finish(ctx, { outcome: "pass", verdict: "Passed: the answer matches the key", keyMatched: true, finalBy: "code" });
      return this.judgeAndFinish(itemId, ctx, w, byCode === "right" ? true : "decide");
    }
    // Any other item (an answer with no key, a code box with no tests) is read by the judge by its key points.
    return this.judgeAndFinish(itemId, ctx, w, undefined);
  }

  /**
   * A code box item with tests (PD-26): every test runs on the saved code in the sealed container. A failed test (a test that did not report
   * counts as failed, and so does a stop at the time limit) is a miss at once. When every test passed, the judge reads the approach if the
   * item's checks list it, and an approach slower than the reference's is not a pass yet; with the tests alone it is a pass. When the tests
   * cannot be run at all (Docker is stopped, the container is missing), no verdict is given and nothing counts.
   */
  private async settleCode(itemId: number, ctx: ItemContext, w: WorkRow): Promise<ReportResult> {
    const c = ctx.item.content;
    const out = await runItemTests(this.codeDeps(), checkingHolders(this.o.db, ctx.entry), c.code as NonNullable<typeof c.code>, w.code, "all");
    if (out.kind === "unavailable") return { ...failed(out.status.text), saved: false };
    if (out.kind === "failed") return { ...failed(out.reason), saved: false };
    const record = out.record;
    const passed = record.results.filter((r) => r.passed).length;
    if (!record.allPassed) return this.finish(ctx, { outcome: "miss", verdict: `Not yet: ${passed} of ${record.results.length} tests passed`, tests: record });
    if (!c.checks.includes("judge")) return this.finish(ctx, { outcome: "pass", verdict: `Passed: all ${record.results.length} tests`, tests: record });
    return this.judgeAndFinish(itemId, ctx, w, undefined, record);
  }

  /** The judge again after it could not run: try it, skip the approach check (the site's verdict counts alone), or count nothing. */
  async retryJudge(itemId: number, how: "again" | "skip" | "nothing"): Promise<ReportResult> {
    const ctx = this.open(itemId);
    if (ctx === null) return { ...failed(gone), saved: false };
    if (ctx.work?.reportedAt == null) return { ...failed("There is no report to judge yet."), saved: false };
    // Work done in the app is checked as Submit checks it, since it may have changed since the judge failed (a final answer taken out).
    if (ctx.item.content.workspace !== "outside_site") return how === "skip" ? { ...failed("There is no site verdict to count alone."), saved: true } : how === "again" ? this.submit(itemId) : this.settleInApp(itemId, how);
    return this.settle(itemId, how);
  }

  /** Counts the saved report: a miss at once, a site's pass alone when the check is skipped, or after the judge reads the work. */
  private async settle(itemId: number, how: "again" | "skip" | "nothing"): Promise<ReportResult> {
    const ctx = this.open(itemId);
    const w = ctx?.work ?? null;
    if (ctx === null || w === null || w.outcome === null) return { ...failed(gone), saved: false };
    // Count nothing is the user's own press, so it counts nothing whatever the report now says.
    if (how === "nothing") return this.finish(ctx, { outcome: "nothing", verdict: "Counted for nothing" });
    if (w.outcome === "after_solution") return this.finish(ctx, { outcome: "miss", verdict: "Passed after looking at the solution: not yet" });
    if (w.outcome === "not_solved") return this.finish(ctx, { outcome: "miss", verdict: "Not solved: not yet" });
    if (w.outcome === "site_pass") {
      if (how === "skip" || w.skipCheck) {
        patchWork(this.o.db, itemId, { skipCheck: true }, this.o.clock, false);
        return this.finish(ctx, { outcome: "pass", verdict: "Passed the site's check; the approach was not checked" });
      }
      const codeAnswer = answersWithCode(ctx.item.content);
      if (!hasEvidence(w, codeAnswer)) return { ...failed(reportWorkWords(codeAnswer).refusal), saved: true };
    } else if (!hasAnyWork(w)) {
      // Finish, on a site with no check, and nothing to read: the ticks pick the next item and nothing counts (PD-25).
      return this.finish(ctx, { outcome: "nothing", verdict: "Done with no work to read" });
    }
    return this.judgeAndFinish(itemId, ctx, w, undefined);
  }

  /**
   * Reads the work with the judge (or uses the answer it already gave for this very work) and counts it. `final` is what is known of the
   * final answer: true when code found it right, "decide" when the judge decides it, undefined for an item that asks for none.
   */
  private async judgeAndFinish(itemId: number, ctx: ItemContext, w: WorkRow, final: true | "decide" | undefined, tests?: CodeTestsRecord): Promise<ReportResult> {
    // An answer the judge already gave for this very work is used again, never asked for twice; one kept from before the judge decided
    // final answers has no decision to read, so it is asked again.
    let kept = w.judge;
    if (kept !== null && final === "decide" && kept.record?.final === undefined) kept = null;
    if (kept === null) {
      const judged = await runJudge(this.o, itemId, "judge", tests ?? null);
      this.changed();
      if (!judged.ok) {
        patchWork(this.o.db, itemId, { judgeFailure: judged.reason }, this.o.clock, false);
        return { ok: false, reason: judged.reason, saved: true };
      }
      kept = { record: judged.record, score: judged.score };
      patchWork(this.o.db, itemId, { judge: kept }, this.o.clock, false);
    }
    const record = kept.record;
    const score = kept.score ?? 0;
    // A wrong final answer is a miss whatever the work scored: the judge only says where the work went wrong. A right one passes on its
    // own unless the item marks the work, which then needs its key points too; working the item does not mark never fails a right answer.
    const right = final === "decide" ? record?.final?.verdict === "right" : final;
    const marked = final === undefined || ctx.item.content.checks.includes("judge");
    // An item whose problem requires a method passes only when the work covers the key point that names it.
    const method = record === null || methodShown(ctx.item.content, (n) => record.points[n - 1]?.covered === true);
    const byPoints = record !== null && judgedPass(score, record.slower, method);
    const pass = right !== false && (marked ? byPoints : right === true);
    const hit = record?.points.filter((p) => p.covered).length ?? 0;
    const total = record?.points.length ?? 0;
    const after = tests === undefined ? "" : "every test passed, but ";
    const verdict =
      right === false ? FINAL_WRONG : !marked ? FINAL_RIGHT : pass ? `Passed: ${tests === undefined ? "" : "every test, and "}${hit} of ${total} key points` : record?.slower === true ? `Not yet: ${after}a slower approach than the reference` : `Not yet: ${after}${hit} of ${total} key points${method ? "" : ", without the method the problem asks for"}`;
    // The context is read again: the judge may have written the reference onto the item.
    // Work the item does not mark has no score: its ticks, if any were kept from before, count for nothing.
    return this.finish(itemContext(this.o.db, itemId) ?? ctx, { outcome: pass ? "pass" : "miss", verdict, score: marked ? score : null, judge: record, ...(right === undefined ? {} : { keyMatched: right, finalBy: final === "decide" ? "judge" : "code" }), ...(tests === undefined ? {} : { tests }) });
  }

  // ---- The result screen -----------------------------------------------------------------------------------------

  result(attemptId: number): ResultOpenResult {
    const view = resultView(this.o.db, attemptId);
    return view === null ? failed("That result is not there any more.") : { ok: true, result: view };
  }

  /** After a pass with hints: another item on the same rung, or move up (PD-11). */
  choose(attemptId: number, choice: "same" | "up"): PracticeOk {
    try {
      chooseAfterHints({ db: this.o.db, ...(this.o.clock === undefined ? {} : { clock: this.o.clock }) }, attemptId, choice);
    } catch (e) {
      return this.refusal(e);
    }
    this.changed();
    return { ok: true };
  }

  /**
   * One call writes the reference of a pasted problem the user gave up on or missed: its solution, key points and cost. A problem whose
   * statement was never pasted has nothing to write it from, so the user pastes it first (`saveResultStatement`).
   */
  async writeReference(attemptId: number): Promise<ResultOpenResult> {
    const attempt = attemptById(this.o.db, attemptId);
    if (attempt === null) return failed("That result is not there any more.");
    const item = itemById(this.o.db, attempt.itemId);
    if (item === null) return failed(gone);
    if (item.content.reference === null) {
      const judged = await runJudge(this.o, item.id, "reference_only");
      if (!judged.ok) return failed(judged.reason);
      this.changed();
    }
    return this.result(attemptId);
  }

  /** A statement pasted on the result screen, for a problem whose statement was never pasted. */
  saveResultStatement(attemptId: number, text: string): ResultOpenResult {
    const attempt = attemptById(this.o.db, attemptId);
    const item = attempt === null ? null : itemById(this.o.db, attempt.itemId);
    const entry = item === null ? null : entryById(this.o.db, item.entryId);
    if (item === null || entry === null) return failed(gone);
    if (item.content.workspace !== "outside_site" || text.trim() === "") return failed("Paste the problem's statement.");
    patchItemContent(this.o.db, item.id, { statement: text });
    const row = bankRowOf(this.o.db, entry.subject ?? "", item.spec, item.content.url);
    if (row !== null) setBankStatement(this.o.db, row.id, text);
    return this.result(attemptId);
  }

  /**
   * The user leaves the result screen: the entry's next item is written, in the background (PD-17). An entry with a probing conversation open
   * waits for it: its next item is written when the conversation and the re-teach end (PD-19), and the writer knows that.
   */
  leaveResult(entryId: number): void {
    this.o.writer.afterResult(entryId);
  }

  /** Contests the verdict of a result (PD-28): one live call reads the argument and the item; a changed verdict works the entry out again. */
  contest(attemptId: number, argument: string): Promise<ContestResult> {
    return contestVerdict(this.o, attemptId, argument);
  }
}
