// A lesson as one page to scroll (M22.2). It stops at each inline question: the blocks
// after it appear once the question is done (right, out of tries, or "I don't know"). There is no Continue
// button between blocks. The page has no top bar: beside the reading column, a left margin
// holds the way back and an outline of the lesson so far, and a right margin holds the
// progress. Both margins stay in view as the lesson scrolls. When the panel is too narrow
// for them, they fold into a slim row at the top of the column. Every lesson page has this one
// layout (LessonFrame): a Learn lesson, a refresher, and each unit of a re-teach.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useFocusAfterAnswer } from "../answer-keys.ts";
import type { Byline as BylineValue } from "../../shared/byline.ts";
import { allAnswered, questionsOf, triesOf, visibleBlockCount, type Answers, type Lesson, type LessonBlock, type SavedAnswer } from "../../shared/lesson.ts";
import { Byline } from "../Byline.tsx";
import { FoldSummary } from "../Fold.tsx";
import { ExampleBlockView, ExcerptBlockView, HeadingBlockView, RevealBlockView, TextBlockView } from "./blocks.tsx";
import { LessonSources } from "./Cites.tsx";
import { buildCiteIndex, type CiteIndex } from "./citations.ts";
import { FINISH_ANCHOR, blockAnchor, foldMargins, lessonLandmarks, meterFraction, progressText, questionProgress, type Landmark, type QuestionProgress } from "./outline.ts";
import { QuestionBlockView } from "./QuestionBlock.tsx";
import { lessonFigures } from "../../shared/figures.ts";
import { FiguresOf } from "../figures/FiguresOf.tsx";

interface BodyProps {
  lesson: Lesson;
  answers: Answers;
  onAnswer: (questionId: string, answer: SavedAnswer) => void;
  /** The app's name for this lesson, such as "lesson/412": a pick the user has not checked yet is kept under it and its question's id. */
  name?: string | undefined;
}

function BlockView({ block, lesson, index, answers, onAnswer, name }: BodyProps & { block: LessonBlock; index: CiteIndex }) {
  switch (block.kind) {
    case "heading":
      return <HeadingBlockView block={block} />;
    case "text":
      return <TextBlockView block={block} index={index} />;
    case "example":
      return <ExampleBlockView block={block} index={index} />;
    case "reveal":
      return <RevealBlockView block={block} index={index} />;
    case "excerpt":
      return <ExcerptBlockView claim={block.ref} index={index} />;
    case "question": {
      const questions = questionsOf(lesson);
      return (
        <QuestionBlockView
          question={block.question}
          response={answers[block.question.id]}
          onAnswer={(r) => onAnswer(block.question.id, r)}
          index={index}
          number={questions.findIndex((q) => q.id === block.question.id) + 1}
          total={questions.length}
          name={name === undefined ? undefined : `${name}/${block.question.id}`}
        />
      );
    }
  }
}

/** The class of the slot that holds a block: headings carry their own spacing, so a heading sits close to what it opens. */
function slotClass(block: LessonBlock): string {
  if (block.kind !== "heading") return "lesson-slot";
  return block.level === 2 ? "lesson-slot subheading-slot" : "lesson-slot heading-slot";
}

/** The blocks the page shows now: up to and including the first question not yet done. */
export function LessonBody(props: BodyProps) {
  const { lesson, answers } = props;
  const shown = lesson.blocks.slice(0, visibleBlockCount(lesson.blocks, answers));
  // The numbers go by the whole lesson, so a source keeps its number as more of the page appears.
  const index = useMemo(() => buildCiteIndex(lesson), [lesson]);
  return (
    <div className="lesson-body">
      {shown.map((block, i) => (
        <div key={i} id={blockAnchor(i)} className={slotClass(block)}>
          <BlockView block={block} index={index} {...props} />
        </div>
      ))}
      {shown.length === lesson.blocks.length && <LessonSources index={index} />}
    </div>
  );
}

/** The lesson's title block. Its title is the page's one title, on a lesson page and on a re-teach alike. */
export function LessonHeader({ lesson, byline }: { lesson: Lesson; byline: BylineValue }) {
  return (
    <header className="lesson-head">
      <h1>{lesson.conceptTitle}</h1>
      <Byline byline={byline} />
      <p className="label lesson-subject">{lesson.subject}</p>
      <p className="lesson-win">{lesson.win}</p>
      {lesson.goalLine !== null && <p className="lesson-goal">For your goal: {lesson.goalLine}</p>}
    </header>
  );
}

/** Scrolls to a landmark, without the animation when the user asks the system for less motion. */
function scrollToAnchor(anchor: string): void {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(anchor)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

/**
 * The landmark nearest the top of the scrolling panel: of the landmarks touching its top
 * third, the last in lesson order. While none touches it (plain text between two landmarks),
 * the last one found stays marked.
 */
function useActiveAnchor(panel: RefObject<HTMLElement | null>, landmarks: readonly Landmark[]): [string | null, (anchor: string) => void] {
  const [active, setActive] = useState<string | null>(null);
  const key = landmarks.map((l) => l.anchor).join("|");
  useEffect(() => {
    const root = panel.current;
    if (root === null || typeof IntersectionObserver === "undefined") return;
    const anchors = key === "" ? [] : key.split("|");
    const touching = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) touching.add(entry.target.id);
          else touching.delete(entry.target.id);
        }
        const last = anchors.filter((a) => touching.has(a)).at(-1);
        if (last !== undefined) setActive(last);
      },
      { root, rootMargin: "0px 0px -66% 0px" },
    );
    for (const anchor of anchors) {
      const el = document.getElementById(anchor);
      if (el !== null) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [panel, key]);
  return [active, setActive];
}

/** True when the panel is too narrow for both margins beside the column; measured again whenever the panel or the column's width changes. */
function useFoldedMargins(panel: RefObject<HTMLElement | null>, probe: RefObject<HTMLElement | null>): boolean {
  const [folded, setFolded] = useState(false);
  useLayoutEffect(() => {
    const panelEl = panel.current;
    const probeEl = probe.current;
    if (panelEl === null || probeEl === null) return;
    // The probe is as wide as the reading column is when the margins stand beside it.
    const measure = (): void => setFolded(foldMargins(panelEl.clientWidth, probeEl.offsetWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panelEl);
    observer.observe(probeEl);
    return () => observer.disconnect();
  }, [panel, probe]);
  return folded;
}

function Outline({ landmarks, active, onGo }: { landmarks: readonly Landmark[]; active: string | null; onGo: (anchor: string) => void }) {
  if (landmarks.length === 0) return <p className="lesson-outline-empty">The outline fills as you read.</p>;
  return (
    <nav aria-label="Lesson outline">
      <ol className="lesson-outline">
        {landmarks.map((mark) => (
          <li key={mark.anchor} className={`level-${mark.level}`}>
            <button type="button" className={`lesson-outline-item ${mark.kind} level-${mark.level}`} aria-current={mark.anchor === active ? "location" : undefined} onClick={() => onGo(mark.anchor)}>
              {mark.label}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function Progress({ progress, fraction }: { progress: QuestionProgress; fraction: number }) {
  return (
    <>
      <p className="lesson-progress" aria-live="polite">
        {progressText(progress)}
      </p>
      <span className="lesson-meter" aria-hidden="true">
        <span style={{ width: `${fraction * 100}%` }} />
      </span>
    </>
  );
}

interface FrameProps {
  /** The app's name for this lesson, such as "lesson/412" (lasting.ts). */
  name: string;
  lesson: Lesson;
  /** Who wrote the lesson and when. */
  byline: BylineValue;
  answers: Answers;
  onAnswer: (questionId: string, answer: SavedAnswer) => void;
  /** The line above the title that says where the user is, for a lesson that is part of a task (a re-teach). */
  where?: ReactNode;
  /** What closes the lesson: shown once the last block is in view and every question is answered. */
  end: ReactNode;
  /** What the outline calls that end, when it is not Finish (a re-teach's "Next lesson"). */
  endName?: string | undefined;
  /** What follows the lesson on this mode's page, after everything else in the column. */
  foot?: ReactNode;
}

/**
 * The one layout of every lesson page (a Learn lesson, a refresher, a unit of a re-teach): the panel with the reading column in its
 * middle, the outline in the left margin, and the progress in the right margin. The margins fold into a slim row at the top of the
 * column when the panel is too narrow for them. The way out of a lesson is the title strip's back button.
 */
export function LessonFrame({ name, lesson, byline, answers, onAnswer, where, end, endName, foot }: FrameProps) {
  const reached = visibleBlockCount(lesson.blocks, answers);
  const complete = allAnswered(lesson, answers);
  const endShown = reached === lesson.blocks.length && complete;
  const progress = questionProgress(lesson, answers);
  const landmarks = useMemo(() => lessonLandmarks(lesson.blocks, reached, lesson.citations, endShown, endName), [lesson, reached, endShown, endName]);

  const panel = useRef<HTMLDivElement | null>(null);
  const probe = useRef<HTMLSpanElement | null>(null);
  // After each try the focus goes to the first question still open (the same one after a wrong try), or to the button that ends
  // the lesson.
  const triesGiven = Object.values(answers).reduce((n, a) => n + triesOf(a).length, 0);
  useFocusAfterAnswer(panel, triesGiven, '.question-block.open input:not(:disabled), .question-block.open [tabindex="0"], .lesson-end .primary:not(:disabled)');
  const folded = useFoldedMargins(panel, probe);
  const [active, setActive] = useActiveAnchor(panel, landmarks);
  const go = (anchor: string): void => {
    setActive(anchor);
    scrollToAnchor(anchor);
  };

  const meter = <Progress progress={progress} fraction={meterFraction(progress, reached, lesson.blocks.length)} />;

  return (
    <div className="panel glass lesson-page" ref={panel} data-design-rules>
      <div className={folded ? "lesson-layout folded" : "lesson-layout"}>
        {/* Its width is the reading measure, so the page can tell when the margins no longer fit. */}
        <span className="lesson-probe" ref={probe} aria-hidden="true" />
        {!folded && (
          <aside className="lesson-margin lesson-margin-left">
            <h2 className="label label-block">Outline</h2>
            <Outline landmarks={landmarks} active={active} onGo={go} />
          </aside>
        )}
        <div className="lesson-column">
          {folded && (
            <div className="lesson-fold">
              <div className="lesson-fold-progress">{meter}</div>
              <details className="lesson-fold-outline">
                <FoldSummary>Outline</FoldSummary>
                <Outline landmarks={landmarks} active={active} onGo={go} />
              </details>
            </div>
          )}
          {where}
          <LessonHeader lesson={lesson} byline={byline} />
          <LessonBody name={name} lesson={lesson} answers={answers} onAnswer={onAnswer} />
          {endShown && (
            <div className="lesson-end" id={FINISH_ANCHOR}>
              {end}
            </div>
          )}
          {!complete && <p className="lesson-wait">Answer the question above to go on.</p>}
          {foot}
        </div>
        {!folded && (
          <aside className="lesson-margin lesson-margin-right">
            <h2 className="label label-block">Progress</h2>
            {meter}
          </aside>
        )}
      </div>
    </div>
  );
}

interface PageProps {
  lessonId: number;
  lesson: Lesson;
  /** Who wrote the lesson and when. */
  byline: BylineValue;
  /** What the user answered before; a reopened lesson continues from here. */
  initialAnswers: Answers;
  onFinish: () => void;
  finishing: boolean;
  /** Why finishing failed, when it did. */
  problem: string | null;
}

/** A Learn lesson: the lesson's page, with its answers saved as they are given and Finish at its end. */
export function LessonPage({ lessonId, lesson, byline, initialAnswers, onFinish, finishing, problem }: PageProps) {
  const [answers, setAnswers] = useState<Answers>(initialAnswers);

  function answer(questionId: string, given: SavedAnswer): void {
    const next = { ...answers, [questionId]: given };
    setAnswers(next);
    void window.otto.saveLessonAnswers(lessonId, next);
  }

  return (
    <FiguresOf owner={lessonFigures(lessonId)}>
      <LessonFrame
        name={`lesson/${lessonId}`}
        lesson={lesson}
        byline={byline}
        answers={answers}
        onAnswer={answer}
        end={
          <div className="lesson-finish">
            <p>That is the end of the lesson.</p>
            <div className="action-row">
              <button type="button" className="lesson-button primary" disabled={finishing} onClick={onFinish}>
                {finishing ? "Finishing…" : "Finish the lesson"}
              </button>
            </div>
            {problem !== null && <p className="lesson-problem">{problem}</p>}
          </div>
        }
      />
    </FiguresOf>
  );
}
