// The Practice mode (PD-22): three lists side by side (New, In progress, Due for upkeep), two tiers in each, a filter by course, chapter and section, and
// All mastered skills. The Practice settings are in a window of their own, which the three dots beside Practice in the side bar open
// (PracticeSettings.tsx); the page has no button to them. Opening a row shows the item screen (ItemView), and finishing an item shows the result screen (ResultScreen)
// at once. From a result, Find what went wrong or Teach me opens the probing conversation and the re-teach (PracticeConversationScreen);
// one left waiting is marked on its skill's row, and pressing the row opens it again. The schedule cards (ScheduleDeck.tsx) sit in the
// title row: the card in view picks the schedule shown on the lists, which lifts its next skill to the top of its list with a soft glow in
// the schedule's colour (Schedules.tsx). The lists keep one order, the best next first (the Sort menu is set aside for now, the user
// 2026-12-07).
import { readForWork, useLasting, WorkView } from "../lasting.ts";
import { ChevronDown, ChevronRight, CirclePause, Hourglass, ListFilter, LoaderCircle, MessageCircle, TriangleAlert } from "lucide-react";
import { chapterRuns } from "../../shared/courses.ts";
import { ICON } from "../icons.tsx";
import { PageTitle } from "../ModeMark.tsx";
import { placeIsOver, usePlace } from "../nav.ts";
import { PageMessage } from "../PageMessage.tsx";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { FloatTip } from "../HoverNote.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { classWaitText, StartTopic } from "./ClassWait.tsx";
import { filterState, hasNoLadder, heldLine, notOpenReason, rowOpens, tickFilter, type GoalGroup, type PracticeFilter, type PracticeList, type PracticePageView, type PracticeRow, type RowState } from "../../shared/practice-lists.ts";
import type { ItemScreen, ResultView } from "../../shared/practice-item.ts";
import type { PracticeConversationView } from "../../shared/practice-conversation.ts";
import { ItemView } from "./ItemView.tsx";
import { ScheduleArchive, SchedulesPage, useSchedules } from "./Schedules.tsx";
import { ScheduleDeck } from "./ScheduleDeck.tsx";
import { useJudgedAway } from "./judged.ts";
import { PracticeConversationScreen } from "./PracticeConversation.tsx";
import { RetryBanner } from "../courses/RetryBanner.tsx";
import { FailedSections, PLAN_IT_NOW_ABOUT } from "./PracticeLadders.tsx";
import { ResultScreen } from "./ResultScreen.tsx";
import { ResumeNowButton } from "../ResumeNow.tsx";
import { KeptScroll } from "../KeptScroll.tsx";
import "./practice-page.css";

// ---- What the user last picked, kept in the window's storage (a convenience: storage may be missing) ----------------

const SUBJECTS_KEY = "otto.practice.subjects";
const SECTIONS_KEY = "otto.practice.sections";
const ALL_COURSES: PracticeFilter = { subjects: [], sections: [] };
const isFiltered = (f: PracticeFilter): boolean => f.subjects.length > 0 || f.sections.length > 0;

/** The filter as it was left: the courses ticked whole, and the sections ticked on their own. */
function loadFilter(): PracticeFilter {
  const list = (key: string): string[] => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) ?? "[]") as unknown;
      return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string") : [];
    } catch {
      return [];
    }
  };
  return { subjects: list(SUBJECTS_KEY), sections: list(SECTIONS_KEY) };
}

function save(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The choice is a convenience; without storage the page starts as it does for a new user.
  }
}

/** True when this window's preload has the Practice page (a window opened before this build does not). */
const hasPage = (): boolean => typeof window.otto?.getPracticePage === "function";

// ---- Dates ------------------------------------------------------------------------------------------------------------

function shortDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) return day;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// ---- The screen -------------------------------------------------------------------------------------------------------

interface Props {
  /** What Home's Practice card opened: an entry to open at once, or the conversation that waits. */
  open?: { entryId?: number; conversation?: boolean } | undefined;
  /** Opens Learn on a lesson: a schedule's next step may be a lesson. */
  onStartLesson?: ((noteId: string, title: string, courseCode?: string) => void) | undefined;
}

/** The shown schedule's next skill: lifted to the top of its list, with the rungs up to `targetRung` pulsing. */
interface NextUp {
  entryId: number;
  targetRung: number;
}

/** What the page shows under its head. */
type Page = "lists" | "mastered" | "waiting" | "schedules" | "archive";

// Practice's places in the app's list of places (nav.ts): "" is the three lists; one of the other pages; a skill being practised
// (its problem, then its result); the conversation or re-teach that waits.
const PAGE_PLACE = "page:";
const ITEM_PLACE = "item:";
const TALK_PLACE = "talk";

/** A notice after "I know this": its Undo is for a few moments, then the notice goes. */
interface KnowNotice {
  wordId: number;
  title: string;
  nextDue: string | null;
}

export function PracticeScreen({ open, onStartLesson }: Props = {}): ReactElement {
  const [loaded, setLoaded] = useState<{ view: PracticePageView; filter: PracticeFilter } | null>(null);
  const [filter, setFilter] = useState<PracticeFilter>(loadFilter);
  /** What the page shows under its head: the three lists, All mastered skills, those waiting to join New, the schedules or their archive. */
  const [page, setPage] = useState<Page>("lists");
  /** How the schedules page was opened: on the card pressed, or with the form for a new one. */
  const [schedulesOpen, setSchedulesOpen] = useLasting<{ goalId: number | null; making: boolean }>("practice/schedules", { goalId: null, making: false });
  // A schedule may include a skill hidden by the columns' filter. Its Start needs that skill's actual state.
  const query = page === "schedules" && isFiltered(filter) ? ALL_COURSES : filter;
  const view = loaded?.view ?? null;
  const schedules = useSchedules();
  const [opened, setOpened] = useState<ItemScreen | null>(null);
  const [result, setResult] = useState<ResultView | null>(null);
  /** The probing conversation or re-teach on show; `started` is the view a press just made (it is asked for again when opened from the page). */
  const [talking, setTalking] = useState<{ started?: PracticeConversationView } | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [know, setKnow] = useState<KnowNotice | null>(null);
  /** A line after "This problem is broken": the problem is set aside and another is being written. */
  const [broken, setBroken] = useState<string | null>(null);
  // The latest choices, for a load that was started before they changed.
  const latest = useRef(query);
  latest.current = query;
  // The entry whose result screen is open: leaving the screen any other way (the sidebar) still asks for the entry's next item (PD-17).
  const resultEntry = useRef<number | null>(null);
  resultEntry.current = result === null ? null : result.entryId;
  useEffect(
    () => () => {
      if (resultEntry.current !== null) void window.otto.leavePracticeResult(resultEntry.current);
    },
    [],
  );

  const load = useCallback((): void => {
    if (!hasPage()) return;
    const f = latest.current;
    void readForWork(window.otto.getPracticePage(pageQuery(f))).then((v) => {
      // A load for choices that have changed since is not shown.
      if (latest.current === f) setLoaded({ view: v, filter: f });
    });
  }, []);

  useEffect(() => {
    load();
    if (!hasPage()) return undefined;
    // The page is worked out again when something changed, when the window is looked at again, and now and then so a new morning shows.
    const stopListening = window.otto.onPracticeChanged(load);
    const again = (): void => load();
    window.addEventListener("focus", again);
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => {
      stopListening();
      window.removeEventListener("focus", again);
      clearInterval(timer);
    };
  }, [load, query]);

  // Every row's state, for a press that names an entry (the schedule's Start, Home's card): a row that does not open is not opened.
  const states = useRef(new Map<number, RowState>());
  states.current = rowStates(view);
  // A row whose item is not written (or is held by the usage stop) does not open: the press does nothing. Before the rows are read (Home's
  // card opened Practice on an entry), a press may still wait for its item; the item then opens only while the user still waits for it:
  // another row, the schedules, a conversation or leaving Practice drops the wait (the item is still written, for later).
  const openTicket = useRef(0);
  useEffect(
    () => () => {
      openTicket.current += 1;
    },
    [],
  );
  /**
   * Opens a row's item, and says whether it opened. `waits` is for the result's Next item: the next item is written only once the result
   * is left, so the row is not ready yet, and the press waits for it (the main process writes it, past the usage stop, as for any press).
   */
  const openRow = useCallback(async (entryId: number, waits = false): Promise<boolean> => {
    const state = states.current.get(entryId);
    if (!waits && state !== undefined && !rowOpens(state)) return false;
    const ticket = ++openTicket.current;
    setProblem(null);
    setOpening(entryId);
    const opened = await window.otto.openPracticeEntry(entryId);
    if (ticket !== openTicket.current) return false;
    setOpening(null);
    if (opened.ok) {
      setResult(null);
      setOpened(opened.item);
    } else setProblem(opened.reason);
    return opened.ok;
  }, []);

  /** Another place on the page: a row still being opened does not open over it later. */
  function goPage(next: Page): void {
    openTicket.current += 1;
    setOpening(null);
    setPage(next);
  }

  /** The schedules page, on the card pressed or with the form for a new schedule open. */
  function openSchedules(goalId: number | null, making: boolean): void {
    setSchedulesOpen({ goalId, making });
    goPage("schedules");
  }

  /** An item was finished: its result opens at once (PD-28). */
  const showResult = useCallback(async (attemptId: number): Promise<void> => {
    const shown = await window.otto.getPracticeResult(attemptId);
    setOpened(null);
    if (shown.ok) setResult(shown.result);
    else setProblem(shown.reason);
    load();
  }, [load]);

  /** The user leaves the result screen: the entry's next item is written, and the lists are worked out again. */
  function leaveResult(then?: () => void): void {
    const entryId = result?.entryId;
    setResult(null);
    if (entryId !== undefined) void window.otto.leavePracticeResult(entryId);
    load();
    then?.();
  }

  // Home's card opened an entry, or the conversation that waits: it opens at once.
  useEffect(() => {
    if (open === undefined || !hasPage()) return;
    if (open.conversation === true) setTalking({});
    else if (open.entryId !== undefined) void openRow(open.entryId);
  }, [open, openRow]);

  // An answer judged while its problem was not on the page: its result opens when the lists are shown, never over another problem, a
  // result or a conversation. The first drawing waits, so what Home's card asked to open comes first.
  const [settled, setSettled] = useState(false);
  useEffect(() => setSettled(true), []);
  useJudgedAway(settled && page === "lists" && opened === null && result === null && talking === null && opening === null, (attemptId) => void showResult(attemptId));

  /** A conversation was started from a result: the result is left (the next item of another entry may be written now), and the conversation opens. */
  function showConversation(started: PracticeConversationView): void {
    const entryId = result?.entryId;
    setResult(null);
    if (entryId !== undefined) void window.otto.leavePracticeResult(entryId);
    setTalking({ started });
    load();
  }

  function changeFilter(next: PracticeFilter): void {
    setFilter(next);
    save(SUBJECTS_KEY, JSON.stringify(next.subjects));
    save(SECTIONS_KEY, JSON.stringify(next.sections));
  }

  /** I know this, from an opened item: a notice with Undo follows. */
  async function knowThis(entryId: number, title: string): Promise<void> {
    setProblem(null);
    const result = await window.otto.practiceKnowThis(entryId);
    if (result.ok) setKnow({ wordId: result.wordId, title, nextDue: result.nextDue });
    else setProblem(result.reason);
    setOpened(null);
    load();
  }

  async function undoKnow(wordId: number): Promise<void> {
    const result = await window.otto.undoPracticeKnowThis(wordId);
    if (!result.ok) setProblem(result.reason);
    setKnow(null);
    load();
  }

  // Back and forward in the title strip lead through what Practice has shown. Whatever is open is left first, the way its own
  // closing button leaves it. Forward opens a skill's problem only where its row would: one that is written.
  const at =
    talking !== null ? TALK_PLACE : result !== null ? `${ITEM_PLACE}${result.entryId}` : opened !== null ? `${ITEM_PLACE}${opened.entryId}` : page === "lists" ? "" : `${PAGE_PLACE}${page}`;
  usePlace("practice", at, (to) => {
    setTalking(null);
    setOpened(null);
    setProblem(null);
    if (result !== null) leaveResult();
    else load();
    if (to === TALK_PLACE) {
      // The conversation is one that waits; with none waiting there is nothing to show.
      if (view?.saved == null) return false;
      openTicket.current += 1;
      setOpening(null);
      setTalking({});
      return true;
    }
    if (to.startsWith(ITEM_PLACE)) {
      const entryId = Number(to.slice(ITEM_PLACE.length));
      // A side bar press that comes back to an item asks before the rows are read: they are read first, so a row whose item is not
      // written is not opened (opening it would ask for one to be written).
      return (async () => {
        const state = view === null ? rowStates(await window.otto.getPracticePage(pageQuery(latest.current))).get(entryId) : states.current.get(entryId);
        return state !== undefined && rowOpens(state) && openRow(entryId);
      })();
    }
    goPage(to === "" ? "lists" : (to.slice(PAGE_PLACE.length) as Page));
    return true;
  });

  // A result is not a place to come back to: its problem is answered. The lists, or the conversation it starts, take its entry.
  const resultShown = result !== null;
  useEffect(() => placeIsOver(resultShown), [resultShown]);

  if (!hasPage()) {
    return (
      <main className="screen practice-page">
        <div className="panel panel-pad glass">
          <h1>Practice</h1>
          <p className="muted">Practice needs the app to be closed and opened once more, because this window was opened before its newest part was added.</p>
        </div>
      </main>
    );
  }

  if (talking !== null) {
    return (
      <main className="screen practice-page" key="conversation">
        <PracticeConversationScreen
          initial={talking.started}
          onChanged={load}
          onDone={() => {
            setTalking(null);
            load();
          }}
          onNext={(entryId) => {
            setTalking(null);
            void openRow(entryId);
          }}
        />
      </main>
    );
  }

  if (result !== null) {
    return (
      <main className="screen practice-page" key="result">
        <div className="panel panel-pad glass" data-design-rules>
          <ResultScreen result={result} onChange={setResult} onConversation={showConversation} onDone={() => leaveResult()} onNext={() => leaveResult(() => void openRow(result.entryId, true))} />
        </div>
      </main>
    );
  }

  if (opened !== null) {
    return (
      <main className="screen practice-page" key="item">
        <div className="panel panel-pad glass item-panel" data-design-rules>
          {problem !== null && (
            <p className="practice-problem" role="alert">
              {problem}
            </p>
          )}
          <ItemView
            key={opened.itemId}
            item={opened}
            onFinished={(attemptId) => void showResult(attemptId)}
            onBroken={() => {
              setBroken(`${opened.name ?? "That problem"} is marked broken and will not be used again. Another problem for this rung is being written.`);
              setOpened(null);
              setProblem(null);
              load();
            }}
            onKnow={() => void knowThis(opened.entryId, opened.title)}
            onTooEasy={() =>
              void window.otto.practiceTooEasy(opened.entryId).then((r) => {
                setProblem(r.ok ? null : r.reason);
                if (r.ok) setOpened(null);
                load();
              })
            }
          />
        </div>
      </main>
    );
  }

  const shown = schedules.view?.schedules.find((s) => s.shown);
  const rowActions: RowActions = {
    opening,
    // The row of a skill whose conversation waits opens the conversation where it was left (the user, 2026-12-08, in place of a notice
    // at the top of the page); any other row opens its item.
    onOpen: (r: PracticeRow) => {
      if (r.state !== "in_conversation") return void openRow(r.entryId);
      openTicket.current += 1;
      setOpening(null);
      setTalking({});
    },
    talkTag: view?.saved?.step === "reteach" ? "Re-teach waiting" : "Conversation waiting",
  };
  const nextUp: NextUp | null = shown?.next?.kind === "practice" ? { entryId: shown.next.entryId, targetRung: shown.next.targetRung } : null;
  const lesson = (noteId: string, title: string, courseCode?: string): void => onStartLesson?.(noteId, title, courseCode);
  // Why a schedule's Start is off for an entry: its problem is being written, or the usage stop holds it.
  const blocked = (entryId: number): string | null => {
    if (loaded?.filter !== query) return "Checking availability…";
    if (opening === entryId) return "Opening the problem…";
    const state = states.current.get(entryId);
    return state === undefined ? null : notOpenReason(state);
  };
  const schedulePlace = schedulesOpen.making ? "make" : schedulesOpen.goalId ?? schedules.view?.schedules[0]?.goalId;
  const place = page === "schedules" ? `practice/schedules/${schedulePlace}` : `practice/${page}`;
  const loading = (page === "schedules" || page === "archive") && schedules.view === null;
  return (
    <main className="screen practice-page" data-sched={shown?.color}>
      <KeptScroll place={loading || !view ? null : place} keep={page === "schedules" && !schedulesOpen.making} className="panel panel-pad glass" data-design-rules="">
        {/* The title at the left, the filter at the right, and on the lists the schedule cards between them (the user, 2026-12-08). */}
        <header className="practice-head">
          <PageTitle mode="practice">Practice</PageTitle>
          {view !== null && page === "lists" && schedules.view !== null && (schedules.view.schedules.length > 0 || schedules.view.goalsWithout.length > 0 || schedules.view.archived.length > 0) && (
            <ScheduleDeck view={schedules.view} onOpen={(goalId) => openSchedules(goalId, false)} onCreate={() => openSchedules(null, true)} onArchive={() => goPage("archive")} />
          )}
          {view !== null && page !== "schedules" && page !== "archive" && (
            <div className="practice-head-tools">
              <PageFilter view={view} filter={filter} onChange={changeFilter} />
            </div>
          )}
        </header>
        {view === null || loading ? (
          <p className="muted">Loading…</p>
        ) : (
          <WorkView value={view}>
            {view.held !== null && (
              <div className="practice-notice paused" role="status">
                <CirclePause {...ICON} size={16} className="practice-notice-icon" />
                <p>
                  <b>{heldLine(view.held)}</b> {view.held.text}
                </p>
                <ResumeNowButton />
              </div>
            )}
            {(page === "lists" || page === "mastered") && <PracticeFailures view={view} mastered={page === "mastered"} />}
            {problem !== null && (
              <p className="practice-problem" role="alert">
                {problem}
              </p>
            )}
            {broken !== null && (
              <div className="practice-notice" role="status">
                <p>{broken}</p>
                <button type="button" className="quiet small" onClick={() => setBroken(null)}>
                  Close
                </button>
              </div>
            )}
            {know !== null && (
              <div className="practice-notice" role="status">
                <p>
                  {know.title} is pushed out{know.nextDue === null ? "." : `: its next upkeep is ${shortDay(know.nextDue)}.`}
                </p>
                <button type="button" className="quiet small" onClick={() => void undoKnow(know.wordId)}>
                  Undo
                </button>
                <button type="button" className="quiet small" onClick={() => setKnow(null)}>
                  Close
                </button>
              </div>
            )}
            {page === "schedules" && schedules.view !== null ? (
              <WorkView value={schedules.view}>
                <SchedulesPage
                  view={schedules.view}
                  openOn={schedulesOpen.goalId}
                  startMaking={schedulesOpen.making}
                  onSelect={openSchedules}
                  onPractise={(id) => void openRow(id)}
                  blocked={blocked}
                  onLesson={lesson}
                />
              </WorkView>
            ) : page === "archive" && schedules.view !== null ? (
              <ScheduleArchive view={schedules.view} />
            ) : page === "mastered" ? (
              <MasteredList view={view} filtered={isFiltered(filter)} actions={rowActions} />
            ) : page === "waiting" ? (
              <WaitingList view={view} filtered={isFiltered(filter)} onLesson={lesson} />
            ) : (
              <PracticeColumns view={view} filtered={isFiltered(filter)} actions={rowActions} next={nextUp} onMastered={() => goPage("mastered")} onWaiting={() => goPage("waiting")} />
            )}
          </WorkView>
        )}
      </KeptScroll>
    </main>
  );
}

// ---- Controls -----------------------------------------------------------------------------------------------------------

/**
 * The filter: a Filter button that opens a small panel with a tick box for each course that has Practice. A course with more than
 * one section expands to its chapters and sections, each with a box of its own (the user, 2026-12-12): a chapter's box ticks its
 * sections, and a course's box all of the course. Any number may be ticked at once, and none ticked shows everything. What is
 * ticked is shown only in the panel; the button carries a dot while anything is ticked, so a narrowed page is never forgotten. The
 * panel holds the boxes and no line on what ticking does (the user, 2026-12-13). A press outside the panel, or Escape, closes it.
 */
function PageFilter({ view, filter, onChange }: { view: PracticePageView; filter: PracticeFilter; onChange: (next: PracticeFilter) => void }) {
  const [open, setOpen] = useState(false);
  // A course whose sections are ticked only in part starts expanded, so the ticks can be seen.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(view.subjects.filter((s) => filterState(filter, s) === "some").map((s) => s.code)));
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const choices = view.subjects.filter((s) => s.hasPractice);
  // With one course of one section there is nothing to choose between.
  if (choices.length === 0 || (choices.length === 1 && (choices[0]?.sections.length ?? 0) <= 1)) return null;
  const narrowed = isFiltered(filter);
  const toggle = (code: string): void => setExpanded((e) => new Set(e.has(code) ? [...e].filter((c) => c !== code) : [...e, code]));
  return (
    <div className="practice-filter" ref={box} onBlur={(e) => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }}>
      <button ref={trigger} type="button" className="quiet practice-filter-button" aria-expanded={open} aria-controls="practice-filter-panel" data-changed={narrowed} onClick={() => setOpen((o) => !o)}>
        <ListFilter {...ICON} size={16} />
        Filter
        {narrowed && <span className="practice-filter-dot" aria-label="(only part is shown)" />}
      </button>
      {open && (
        <fieldset id="practice-filter-panel" className="practice-filter-panel" data-arrow-nav="vertical">
          <legend>Courses</legend>
          {choices.map((course) => {
            const all = course.sections.map((s) => s.title);
            const isOpen = expanded.has(course.code);
            const sectionBox = (title: string) => (
              <FilterBox key={title} kind="section" name={title} state={filterState(filter, course, [title])} onChange={(on) => onChange(tickFilter(filter, course, [title], on))} />
            );
            return (
              <div key={course.code} className="practice-filter-course">
                <div className="practice-filter-row">
                  {all.length > 1 ? (
                    <button type="button" className="practice-filter-open" aria-expanded={isOpen} aria-label={`${isOpen ? "Collapse" : "Expand"} the sections of ${course.name}`} onClick={() => toggle(course.code)}>
                      {isOpen ? <ChevronDown {...ICON} size={16} /> : <ChevronRight {...ICON} size={16} />}
                    </button>
                  ) : (
                    choices.some((c) => c.sections.length > 1) && <span className="practice-filter-open" aria-hidden="true" />
                  )}
                  <FilterBox kind="course" name={course.name} state={filterState(filter, course)} onChange={(on) => onChange(tickFilter(filter, course, all, on))} />
                </div>
                {isOpen && all.length > 1 && (
                  <div className="practice-filter-sections">
                    {chapterRuns(course.sections).map((run) =>
                      run.chapter === null ? (
                        run.sections.map((s) => sectionBox(s.title))
                      ) : (
                        <div key={`chapter/${run.key}`} className="practice-filter-chapter">
                          <FilterBox
                            kind="chapter"
                            name={run.again ? `${run.chapter} (continued)` : run.chapter}
                            state={filterState(filter, course, run.sections.map((s) => s.title))}
                            onChange={(on) => onChange(tickFilter(filter, course, run.sections.map((s) => s.title), on))}
                          />
                          <div className="practice-filter-inside">{run.sections.map((s) => sectionBox(s.title))}</div>
                        </div>
                      ),
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}

/** One tick box of the filter: full, empty, or a dash when only some of what it stands for is ticked. */
function FilterBox({ kind, name, state, onChange }: { kind: "course" | "chapter" | "section"; name: string; state: "all" | "some" | "none"; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current !== null) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <label className={`practice-filter-choice practice-filter-${kind}-name`}>
      <input ref={ref} data-arrow-item="" type="checkbox" checked={state === "all"} aria-checked={state === "some" ? "mixed" : state === "all"} onChange={(e) => onChange(e.target.checked)} />
      {name}
    </label>
  );
}

// ---- The columns ------------------------------------------------------------------------------------------------------------

/**
 * The three lists, left to right, each with its heading, what it says when it is empty, and (behind a question mark) how a skill gets into it. They read in the order a skill moves through
 * them: New, then In progress, then Due for upkeep once it is mastered (the user, 2026-12-06).
 */
const COLUMNS: readonly { id: "progress" | "due" | "new"; label: string; empty: string; tip?: string }[] = [
  { id: "new", label: "New", empty: "Nothing is new.", tip: "A skill joins New once you have finished its lesson. In a course learned in class, it joins once its note is written, or once your class has covered its topic when the course has a timetable." },
  { id: "progress", label: "In progress", empty: "Nothing is in progress." },
  { id: "due", label: "Due for upkeep", empty: "Nothing is due for upkeep." },
];

interface RowActions {
  opening: number | null;
  onOpen: (row: PracticeRow) => void;
  /** The tag on the row of a skill whose conversation waits: "Conversation waiting", or "Re-teach waiting" once the talk is over. */
  talkTag: string;
}

/**
 * The three lists at once, side by side (they stack on a narrow window: practice-page.css). Each has its own heading with its count, which is
 * amber while anything is due. Each list is its own group for the arrow keys; Tab moves from one to the next.
 */
function PracticeColumns({ view, filtered, actions, next, onMastered, onWaiting }: { filtered: boolean; view: PracticePageView; actions: RowActions; next: NextUp | null; onMastered: () => void; onWaiting: () => void }) {
  const lists = { progress: view.inProgress, due: view.due, new: view.fresh };
  const waiting = waitingCount(view);
  // With no skill anywhere (none in a list, none mastered, none waiting), three empty lists would say "nothing" three times:
  // the page says it once, the way every page does.
  if (view.inProgress.count === 0 && view.due.count === 0 && view.fresh.count === 0 && view.mastered.length === 0 && waiting === 0) {
    if (filtered) return <PageMessage title="No skills match this filter." />;
    return (
      <PageMessage title="Nothing to practise yet.">
        <p>{view.subjects.some((course) => course.hasPractice)
          ? "Each skill comes here after its lesson, or once your class covers it."
          : "Skills come here from a course's Practice plan, once you finish their lessons."}</p>
      </PageMessage>
    );
  }
  return (
    <div className="practice-columns-box">
      <div className="practice-columns">
        {COLUMNS.map((c) => {
          const list = lists[c.id];
          return (
            <section key={c.id} className="practice-column" aria-labelledby={`practice-column-${c.id}`}>
              <h2 id={`practice-column-${c.id}`} className="practice-column-head">
                <span>
                  {c.label} <span className="count practice-count">({list.count})</span>
                </span>
                {c.tip !== undefined && <HelpTip label={`About: ${c.label}`} tip={c.tip} />}
              </h2>
              {/* The heading stands above its column's card, so it does not compete with the goal titles inside it. */}
              <div className="practice-column-body" data-arrow-nav="vertical">
                <ColumnBody
                  list={list}
                  empty={c.empty}
                  actions={actions}
                  next={next}
                  footer={
                    c.id === "due" ? (
                      <button type="button" className="practice-foot-link" onClick={onMastered}>
                        <span className="practice-foot-words">All mastered skills</span>
                        <span className="practice-foot-count">({view.mastered.length})</span>
                        <ChevronRight {...ICON} size={14} />
                      </button>
                    ) : c.id === "new" && waiting > 0 ? (
                      <button type="button" className="practice-foot-link" onClick={onWaiting}>
                        <span className="practice-foot-words">Waiting to join New</span>
                        <span className="practice-foot-count">({waiting})</span>
                        <ChevronRight {...ICON} size={14} />
                      </button>
                    ) : undefined
                  }
                />
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ---- A list ---------------------------------------------------------------------------------------------------------------

/**
 * A list's groups. When the shown schedule's next skill is in this list, its row is lifted out of its group to the top of the list, for as
 * long as it is next; the groups keep the rest in their order.
 */
function ColumnBody({ empty, list, footer, actions, next }: { empty: string; list: PracticeList; footer: ReactElement | undefined; actions: RowActions; next: NextUp | null }) {
  const lifted = next === null ? undefined : [...list.tier1.flatMap((g) => g.rows), ...list.tier2].find((r) => r.entryId === next.entryId);
  const keep = (r: PracticeRow): boolean => r.entryId !== lifted?.entryId;
  const tier1 = list.tier1.map((g) => ({ ...g, rows: g.rows.filter(keep) })).filter((g) => g.rows.length > 0);
  const tier2 = list.tier2.filter(keep);
  const hasTier1 = tier1.length > 0;
  return (
    <>
      {list.count === 0 && <p className="practice-empty muted">{empty}</p>}
      {lifted !== undefined && next !== null && (
        <ul className="practice-rows">
          <Row row={lifted} actions={actions} aim={next.targetRung} />
        </ul>
      )}
      {tier1.map((g) => (
        <GoalTier key={g.goalId} group={g} actions={actions} />
      ))}
      {tier2.length > 0 && (
        <div className="practice-tier">
          {hasTier1 && <h3 className="practice-goal practice-rest">The rest</h3>}
          <RowList rows={tier2} actions={actions} />
        </div>
      )}
      {footer !== undefined && <div className="practice-footer">{footer}</div>}
    </>
  );
}

function GoalTier({ group, actions }: { group: GoalGroup; actions: RowActions }) {
  return (
    <div className="practice-tier">
      <h3 className="practice-goal">
        <span className="practice-goal-name">{group.goalName}</span>
        <span className="practice-goal-date">{shortDay(group.dueDate)}</span>
      </h3>
      <RowList rows={group.rows} actions={actions} />
    </div>
  );
}

function RowList({ rows, actions }: { rows: readonly PracticeRow[]; actions: RowActions }) {
  return (
    <ul className="practice-rows">
      {rows.map((r) => (
        <Row key={r.entryId} row={r} actions={actions} />
      ))}
    </ul>
  );
}

/** What a capstone is: the capstone tag's tooltip. */
const CAPSTONE_MEANING = "Pulls several skills together.";

/**
 * A bar of segments, one for each rung, with the rungs reached filled in. It has no words on the page; its label is for a screen reader. A
 * mastered skill has every rung filled. With `aim` (the shown schedule's next skill), the filled rungs stay filled and only the unfilled
 * rungs up to `aim` pulse in the schedule's blue: the climb the schedule asks for now.
 */
export function Ladder({ rung, of, mastered, aim }: { rung: number; of: number; mastered: boolean; aim?: number | undefined }) {
  const reached = mastered ? of : rung;
  const label = mastered ? `All ${of} rungs passed` : aim === undefined ? `Rung ${rung} of ${of}` : `Rung ${rung} of ${of}; the schedule asks for rung ${aim} next`;
  return (
    <span className="ladder" role="img" aria-label={label}>
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={i < reached ? "on" : aim !== undefined && i < aim ? "aim" : undefined} />
      ))}
    </span>
  );
}

/** What the page is read with: the rows the filter keeps, best first. */
function pageQuery(f: PracticeFilter): Parameters<typeof window.otto.getPracticePage>[0] {
  return { sort: "best", subjects: f.subjects.length === 0 ? null : f.subjects, sections: f.sections.length === 0 ? null : f.sections };
}

/** Retry the failures in the lists on screen, including the current course and section filter. */
export function PracticeFailures({ view, mastered }: { view: PracticePageView; mastered: boolean }) {
  const rows = mastered ? view.mastered : [view.inProgress, view.due, view.fresh].flatMap((list) => [...list.tier1.flatMap((g) => g.rows), ...list.tier2]);
  const ids = rows.filter((r) => r.state === "write_failed").map((r) => r.entryId);
  const retry = useWork(`items-retry/${ids.join(",")}`);
  return (
    <>
      {ids.length > 1 && (
        <RetryBanner text={`${ids.length} problems could not be written`}>
          <WorkButton className="quiet" working={retry.working} workingLabel="Trying again…" tick={false}
            onClick={() => void retry.run(() => window.otto.retryPracticeItems(ids))}>
            Try all again
          </WorkButton>
          {retry.error !== null && <WorkError>{retry.error}</WorkError>}
        </RetryBanner>
      )}
      <FailedSections sections={rows.filter((r) => r.ladderFailed).map(({ subject, section }) => ({ subject, section }))} />
    </>
  );
}

/** Every row's state on the page, by entry. */
function rowStates(view: PracticePageView | null): Map<number, RowState> {
  const out = new Map<number, RowState>();
  if (view === null) return out;
  for (const list of [view.inProgress, view.due, view.fresh]) {
    for (const g of list.tier1) for (const r of g.rows) out.set(r.entryId, r.state);
    for (const r of list.tier2) out.set(r.entryId, r.state);
  }
  for (const r of view.mastered) out.set(r.entryId, r.state);
  return out;
}

/**
 * A row: line one is the title with its small tags, across the whole width so it rarely wraps. Line two is the subject, small and grey, and at
 * its right the rung bar and the time estimate (an estimate, not a timer). A mastered skill in upkeep has every rung passed, so it shows only
 * its time. The whole row is one button; "I know this" is only inside the opened item, not on the list. A row that cannot start keeps its course and explains the wait beside the action.
 */
export function Row({ row, actions, aim, upkeep }: { row: PracticeRow; upkeep?: string; actions: RowActions; /** Set on the shown schedule's next skill: the rung to climb to. */ aim?: number }) {
  const noLadder = hasNoLadder(row.state);
  const mastered = row.phase === "mastered";
  const plan = useWork(`plan-ladder/${row.entryId}`);
  const planIt = (): void => void plan.run(() => window.otto.planPracticeSection(row.subject, row.section, "missing"));
  const planLabel = plan.error === null && !row.ladderFailed ? "Plan it now" : "Try again";
  // The shown schedule's next skill glows; its goal's heading already marks the schedule's other rows.
  const rowClass = `practice-row${row.kind === "capstone" ? " capstone" : ""}${aim !== undefined ? " is-next" : ""}`;
  const title = (
    <span className="practice-row-title">
      <span className="practice-row-heading">
        <span className="practice-row-name">{row.title}</span>
        {row.kind === "capstone" && (
          <span className="chip" title={CAPSTONE_MEANING}>
            capstone
          </span>
        )}
        {aim !== undefined && <span className="schedule-next-label">Next on your schedule</span>}
        {row.state === "being_written" && (
          <span className="tag" data-tone="wait" title={notOpenReason("being_written") ?? undefined}>
            <LoaderCircle {...ICON} size={13} className="spin" />
            Being written
          </span>
        )}
        {row.state === "waiting_for_skill" && (
          <span className="tag" data-tone="wait" title={row.note ?? notOpenReason("waiting_for_skill") ?? undefined}>
            <Hourglass {...ICON} size={13} />
            Waits for a skill
          </span>
        )}
        {row.state === "paused" && (
          <span className="tag" data-tone="due" title={notOpenReason("paused") ?? undefined}>
            <CirclePause {...ICON} size={13} />
            Paused
          </span>
        )}
        {row.state === "in_conversation" && (
          <span className="tag" data-tone="due" title="You left this partway.">
            <MessageCircle {...ICON} size={13} />
            {actions.talkTag}
          </span>
        )}
        {actions.opening === row.entryId && row.state !== "write_failed" && (
          <span className="practice-row-opening" role="status">
            <span className="work-spinner" aria-hidden="true" />
            Opening the problem…
          </span>
        )}
      </span>
    </span>
  );
  const shownRungs = row.target != null && row.target < row.rungCount ? row.target : row.rungCount;
  const meta = upkeep !== undefined ? (
    <span className="practice-row-meta">{row.subjectName} · {upkeep}</span>
  ) : (
    <span className="practice-row-meta">
      <span className="practice-row-subject" title={row.subjectName}>{row.subjectName}</span>
      <span className="practice-row-gauge">
        {/* The ladder the shown courses need: a skill another course needs higher has rungs above, which this view leaves out. */}
        {row.rungCount > 0 && !mastered && <Ladder rung={Math.min(row.rung, shownRungs)} of={shownRungs} mastered={false} aim={aim === undefined ? undefined : Math.min(aim, shownRungs)} />}
        {/* The time's place is kept when there is none, so the bars of a column end at one line. */}
        <span className="practice-row-time">{row.minutes === null ? "" : `~${row.minutes} min`}</span>
      </span>
    </span>
  );
  if (noLadder) {
    return (
      <li className={rowClass}>
        <div className="practice-row-line">
          <div className="practice-row-body">
            <span className="practice-row-text">
              {title}
              <span className="practice-row-meta">{row.subjectName}{upkeep && ` · ${upkeep}`}</span>
              <span className="practice-row-meta practice-row-fix">
                {plan.error !== null ? (
                  <WorkError>{plan.error}</WorkError>
                ) : row.state === "ladder_planning" ? (
                  <span className="tag" data-tone="wait" title={notOpenReason("ladder_planning") ?? undefined}>
                    <LoaderCircle {...ICON} size={13} className="spin" />
                    Ladder being planned
                  </span>
                ) : row.state === "ladder_paused" ? (
                  <span className="tag" data-tone="due" title={row.note ?? notOpenReason("ladder_paused") ?? undefined}>
                    <CirclePause {...ICON} size={13} />
                    Ladder paused
                  </span>
                ) : (
                  <span className="tag" data-tone={row.ladderFailed ? "bad" : "wait"}>
                    {row.ladderFailed && <TriangleAlert {...ICON} size={13} />}
                    {row.ladderFailed ? "Ladder planning failed" : "Ladder not planned yet"}
                  </span>
                )}
                {row.state !== "ladder_planning" && (
                  <span className="practice-row-fix-act">
                    <WorkButton className="quiet small" data-arrow-item="" working={plan.working} workingLabel="Planning the ladder…" tick={false} onClick={planIt}>
                      {planLabel}
                    </WorkButton>
                    <FloatTip label={`About: ${planLabel}`} tip={PLAN_IT_NOW_ABOUT} />
                  </span>
                )}
              </span>
              {plan.error === null && row.ladderFailed && row.note && <WorkError>{row.note}</WorkError>}
            </span>
          </div>
        </div>
      </li>
    );
  }
  // A row whose problem is being written, or paused, is not a button: pressing it would only wait (the user, 2026-12-07). A row whose
  // problem could not be written says so in the shape of a ladder that failed: the state, the button that writes it, then the reason.
  const failed = row.state === "write_failed";
  if (failed || !rowOpens(row.state)) {
    return (
      <li className={rowClass}>
        <div className="practice-row-line">
          <div className="practice-row-body">
            <span className="practice-row-text">
              {title}
              {meta}
              {row.state === "waiting_for_skill" && row.note && <span className="practice-row-meta">{row.note}</span>}
              {failed && (
                <span className="practice-row-meta practice-row-fix">
                  <span className="tag" data-tone="bad">
                    <TriangleAlert {...ICON} size={13} />
                    Problem not written
                  </span>
                  <WorkButton className="quiet small" data-arrow-item="" working={actions.opening === row.entryId} workingLabel="Writing the problem…" tick={false} onClick={() => actions.onOpen(row)}>
                    Try again
                  </WorkButton>
                </span>
              )}
              {failed && <WorkError>{row.note ?? "The problem could not be written."}</WorkError>}
            </span>
            {/* The chevron's place is kept, so the bars of a column end at one line. */}
            <ChevronRight {...ICON} size={16} className="practice-row-chevron" aria-hidden="true" />
          </div>
        </div>
      </li>
    );
  }
  return (
    <li className={rowClass}>
      <div className="practice-row-line">
        <button type="button" className="practice-row-open" data-arrow-item="" disabled={actions.opening === row.entryId} onClick={() => actions.onOpen(row)}>
          <span className="practice-row-text">
            {title}
            {meta}
          </span>
          <ChevronRight {...ICON} size={16} className="practice-row-chevron" />
        </button>
      </div>
    </li>
  );
}

// ---- All mastered skills ----------------------------------------------------------------------------------------------

function MasteredList({ view, filtered, actions }: { filtered: boolean; view: PracticePageView; actions: RowActions }) {
  if (filtered && !view.mastered.length) return <PageMessage title="No mastered skills match this filter." />;
  return (
    <section className="practice-list" aria-label="All mastered skills">
      <h2 className="practice-list-title">
        All mastered skills <span className="count practice-count">({view.mastered.length})</span>
      </h2>
      {view.mastered.length === 0 ? (
        <PageMessage title="No skill is mastered yet.">
          <p>A skill is mastered when its top rung is passed.</p>
        </PageMessage>
      ) : (
        <ul className="practice-rows practice-well" data-arrow-nav="vertical">
          {view.mastered.map((r) => (
            <Row
              key={r.entryId}
              row={r}
              actions={actions}
              upkeep={r.inProgressFor !== undefined ? `in progress for ${r.inProgressFor}` : r.dueOn === null ? "no upkeep is scheduled" : r.dueOn <= view.today ? "due now" : `next upkeep ${shortDay(r.dueOn)}`}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

// ---- Waiting to join New --------------------------------------------------------------------------------------------

/** How many entries of the Practice plans wait to join New, on the subjects shown. */
function waitingCount(view: PracticePageView): number {
  return view.waiting.reduce((n, g) => n + g.rows.length, 0);
}

/**
 * The skills and capstones of the Practice plans that have not joined New, by section. A skill of a course the app teaches waits for its
 * lesson, so its row offers Take the lesson; a skill of a course learned in class waits only for its note, or for its class to cover its
 * topic, which the row can start now; a capstone names the skills it still waits for. The page says how a section studied before skips
 * its lessons.
 */
function WaitingList({ view, filtered, onLesson }: { filtered: boolean; view: PracticePageView; onLesson: (noteId: string, title: string) => void }) {
  const count = waitingCount(view);
  if (filtered && !count) return <PageMessage title="No skills are waiting to join New under this filter." />;
  return (
    <section className="practice-list" aria-label="Waiting to join New">
      <h2 className="practice-list-title">
        Waiting to join New <span className="count practice-count">({count})</span>
        {/* Each row says what it waits for; the tip holds only what no row says. */}
        <HelpTip label="About: Waiting to join New" tip="Skills marked Studied before skip their lessons and appear under In progress." />
      </h2>
      {count === 0 ? (
        <PageMessage title="No skill is waiting." label="Nothing is waiting to join New">
          <p>Every skill in your Practice plans has joined the lists.</p>
        </PageMessage>
      ) : (
        view.waiting.map((g) => (
          <div key={`${g.subject}\u0000${g.section}\u0000${g.subjectName}`} className="practice-tier">
            <h3 className="practice-goal top-bar">
              <span className="practice-goal-name">{g.section === "" ? "Other skills" : g.section}</span>
              <span className="practice-waiting-subject">{g.subjectName}</span>
            </h3>
            <ul className="practice-rows practice-well" data-arrow-nav="vertical">
              {g.rows.map((r) => (
                <li key={r.entryId} className={`practice-row practice-waiting-row${r.kind === "capstone" ? " capstone" : ""}`}>
                  <div className="practice-row-line">
                    <div className="practice-row-body">
                      <span className="practice-row-text">
                        <span className="practice-row-title">
                          <span className="practice-row-name">{r.title}</span>
                          {r.kind === "capstone" && (
                            <span className="chip" title={CAPSTONE_MEANING}>
                              capstone
                            </span>
                          )}
                        </span>
                        {(r.waitsFor !== "lesson" || r.noteId === null) && (
                          <span className="practice-row-meta">
                            {r.waitsFor === "lesson"
                              ? "Waiting for its lesson"
                              : r.waitsFor === "note"
                                ? "Waiting for its note"
                                : r.waitsFor === "class" && r.topic !== null
                                  ? classWaitText(r.topic)
                                  : r.needs.length === 0
                                    ? "Waiting for mastery of its skills"
                                    : `Skills to master: ${r.needs.join(", ")}`}
                          </span>
                        )}
                      </span>
                      {r.waitsFor === "lesson" && r.noteId !== null && (
                        <button type="button" className="quiet small" data-arrow-item="" onClick={() => onLesson(r.noteId as string, r.title)}>
                          Take the lesson
                        </button>
                      )}
                      {r.waitsFor === "class" && r.topic !== null && <StartTopic subject={r.topic.subject} topicId={r.topic.id} />}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
