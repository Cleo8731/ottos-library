import { MoreVertical } from "lucide-react";
import { useEffect, useRef, useState, type ComponentType } from "react";
import type { View } from "../shared/api.ts";
import type { OpenReviewOptions } from "../shared/review-session.ts";
import type { FirstRunState } from "../shared/first-run.ts";
import { CourseFromSettings } from "./courses/course-links.ts";
import type { CoursePageKind } from "./courses/course-needs.ts";
import { DockerStartNotice } from "./DockerStart.tsx";
import { FirstRun } from "./firstrun/FirstRun.tsx";
import { GoalsScreen } from "./goals/GoalsScreen.tsx";
import { LibraryScreen } from "./library/LibraryScreen.tsx";
import { LibrarySettings } from "./library/LibrarySettings.tsx";
import { pointSettingsAt, showLibraryPage } from "./library/library-state.ts";
import { NoteWindowHost } from "./library/NoteWindowHost.tsx";
import { LearnScreen } from "./learn/LearnScreen.tsx";
import { LifetimeScreen } from "./lifetime/LifetimeScreen.tsx";
import { useTimeCount } from "./lifetime/time-count.ts";
import { HomeAttention } from "./home/HomeAttention.tsx";
import { HomeGrid } from "./home/HomeGrid.tsx";
import { ProgressLines } from "./home/ProgressLines.tsx";
import { PracticeScreen } from "./practice/PracticeScreen.tsx";
import { PracticeSettings } from "./practice/PracticeSettings.tsx";
import { ReviewSettings } from "./review/DailyReviewTime.tsx";
import { ReviewScreen } from "./review/ReviewScreen.tsx";
import { SettingsScreen } from "./settings/SettingsScreen.tsx";
import { ThemeScreen } from "./theme/ThemeScreen.tsx";
import { BackupNotice } from "./BackupNotice.tsx";
import { ApplyingWindow } from "./applying.tsx";
import { DropHost } from "./inbox/DropHost.tsx";
import { FrameButtons } from "./FrameButtons.tsx";
import { ICON, VIEW_ICON } from "./icons.tsx";
import { PageTitle } from "./ModeMark.tsx";
import { onHistoryMove, openView, useNav } from "./nav.ts";
import { watchPageRoom } from "./page-room.ts";
import { PageMessage } from "./PageMessage.tsx";
import { useSidebarCollapsed } from "./sidebar-store.ts";
import { SIDEBAR_FOOT, SIDEBAR_MODES, SIDEBAR_UPPER, VIEW_INFO } from "./views.ts";
import { KeptScroll } from "./KeptScroll.tsx";

/**
 * The pages that have settings of their own, each with its settings window's body. Their settings are never on the page itself:
 * three dots beside the page in the side bar open them in a window over the app (the user, 2026-12-05).
 */
const PAGE_SETTINGS: Partial<Record<View, ComponentType>> = {
  library: LibrarySettings,
  review: ReviewSettings,
  practice: PracticeSettings,
};

/**
 * The side bar's places, one button each, as the list items of one group. `coloured` gives each its mode's colour (the middle
 * group); the other groups are plain. A place with settings of its own gets three dots at its right, shown on hover, that open
 * them. While the side bar is collapsed a row is its icon alone, so the place's name is its tooltip.
 */
function navItems(places: readonly View[], coloured: boolean, current: View, collapsed: boolean, goTo: (v: View) => void, openSettings: (v: View) => void) {
  return places.map((v) => {
    const Icon = VIEW_ICON[v];
    const label = VIEW_INFO[v].label;
    return (
      <li key={v} className="nav-entry">
        <button
          type="button"
          className="nav-item"
          data-arrow-item
          data-mode={coloured ? v : undefined}
          aria-current={v === current ? "page" : undefined}
          aria-label={collapsed ? label : undefined}
          title={collapsed ? label : undefined}
          onClick={() => goTo(v)}
        >
          <span className="nav-icon">
            <Icon {...ICON} />
          </span>
          <span className="nav-label">{label}</span>
        </button>
        {PAGE_SETTINGS[v] !== undefined && (
          <button type="button" className="nav-settings" data-mode={coloured ? v : undefined} aria-label={`${label} settings`} title={`${label} settings`} onClick={() => openSettings(v)}>
            <MoreVertical {...ICON} size={15} />
          </button>
        )}
      </li>
    );
  });
}

export function App() {
  // The page shown is the place the user is at in the list of places they have been (nav.ts).
  const { view } = useNav();
  const collapsed = useSidebarCollapsed();
  // What opened Review (Home's Keep going), and a lesson Home's Start opens in Learn.
  const [reviewIntent, setReviewIntent] = useState<OpenReviewOptions | undefined>(undefined);
  const [lessonStart, setLessonStart] = useState<{ noteId: string; title: string; courseCode?: string | undefined } | undefined>(undefined);
  // The Practice entry Home's card opened.
  const [practiceEntry, setPracticeEntry] = useState<{ entryId?: number; conversation?: boolean } | undefined>(undefined);
  const [firstRun, setFirstRun] = useState<FirstRunState | undefined>(undefined);
  // The page whose settings window is open, if any.
  const [settingsFor, setSettingsFor] = useState<View | null>(null);

  useEffect(() => {
    void window.otto.getFirstRun().then(setFirstRun);
  }, []);

  // The main process is told each page that opens after the first, whichever way the user got there.
  // Stats count the time spent on a lesson, a Review quiz or a Practice problem, while the page that shows it is in front.
  useTimeCount();
  const told = useRef<View>(view);
  useEffect(() => {
    if (told.current === view) return;
    told.current = view;
    void window.otto.viewOpened(view);
  }, [view]);

  /** Any purpose an earlier way in carried (Keep going, a lesson) is forgotten. */
  function forgetPurpose(): void {
    setReviewIntent(undefined);
    setLessonStart(undefined);
    setPracticeEntry(undefined);
  }

  // Back and forward lead to a place as it was, not to what a button on another page once asked of it.
  useEffect(() => onHistoryMove(forgetPurpose), []);

  /** Opens a page on what a button chose (a lesson, a problem, a course's page): the page shows that, not where it was left. */
  const open = (view: View): void => openView(view, "target");

  /** A place chosen from the side bar: the page comes back as it was left. */
  function goTo(next: View): void {
    forgetPurpose();
    openView(next, "return");
  }

  function openReview(intent?: OpenReviewOptions): void {
    setReviewIntent(intent);
    open("review");
  }

  function openPractice(entryId?: number): void {
    setPracticeEntry(entryId === undefined ? undefined : { entryId });
    open("practice");
  }

  /** Home's "Continue" on a waiting Practice conversation or re-teach. */
  function openPracticeConversation(): void {
    setPracticeEntry({ conversation: true });
    open("practice");
  }

  function startLesson(noteId: string, title: string, courseCode?: string): void {
    setLessonStart({ noteId, title, courseCode });
    open("learn");
  }

  /** Opens the Goals page. Review's and Home's "Goals" links call it. */
  function openGoals(): void {
    open("goals");
  }

  /** Home's course banner: opens the Library on the page of the course that answers what waits (its plan's yes, its tools). */
  function openCourse(code: string, page: CoursePageKind): void {
    if (page === "writing") return openCourseSettings(code);
    showLibraryPage({ kind: "course", code, what: page });
    open("library");
  }

  /** Opens the Library settings window on a course's settings: a course's three dots. */
  function openCourseSettings(code: string): void {
    pointSettingsAt(code);
    setSettingsFor("library");
  }

  const current = VIEW_INFO[view];
  const Settings = settingsFor === null ? undefined : PAGE_SETTINGS[settingsFor];
  // The first time the app opens, nothing else shows until About me and the first goal are saved.
  if (firstRun === undefined) return null;
  if (!firstRun.done) return <FirstRun state={firstRun} onDone={() => setFirstRun({ ...firstRun, done: true })} />;
  return (
    <div className="app">
      {/* Collapse the side bar, back and forward: at the left end of the title strip, over every page. */}
      <FrameButtons />
      <nav className="sidebar glass" aria-label="Main" data-arrow-nav="vertical" ref={watchPageRoom}>
        {/* The app's name on two lines, or its mark alone while the side bar is collapsed. */}
        <div className="brand" role="img" aria-label="Otto's Library">
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-name" aria-hidden="true">
            <span>Otto's</span>
            <span>Library</span>
          </span>
        </div>
        {/* The upper group: Home, with the Library right under it. */}
        <ul className="nav-group">{navItems(SIDEBAR_UPPER, false, view, collapsed, goTo, setSettingsFor)}</ul>
        {/* The four modes, Learn first: their group stands in the middle, halfway between the Library and the foot (styles.css). */}
        <ul className="nav-group nav-modes">{navItems(SIDEBAR_MODES, true, view, collapsed, goTo, setSettingsFor)}</ul>
        {/* The foot: Goals, Theme and Settings. */}
        <ul className="nav-group">{navItems(SIDEBAR_FOOT, false, view, collapsed, goTo, setSettingsFor)}</ul>
      </nav>
      <DockerStartNotice />
      {view === "library" ? (
        <LibraryScreen onCourseSettings={openCourseSettings} />
      ) : view === "learn" ? (
        <LearnScreen start={lessonStart} />
      ) : view === "review" ? (
        <ReviewScreen intent={reviewIntent} onHome={() => goTo("home")} />
      ) : view === "practice" ? (
        <PracticeScreen open={practiceEntry} onStartLesson={startLesson} />
      ) : view === "goals" ? (
        <GoalsScreen />
      ) : view === "lifetime" ? (
        <LifetimeScreen />
      ) : view === "theme" ? (
        <ThemeScreen />
      ) : view === "settings" ? (
        <SettingsScreen />
      ) : (
        <main className="screen">
          <KeptScroll place={view} className="panel panel-pad glass" key={view} data-design-rules="">
            <PageTitle mode={view}>{current.label}</PageTitle>
            {/* Home, top to bottom: "Needs you", with the questions about goals whose date has passed and a banner for each course that needs the user (they ask something, so they come first), the four boxes (HOME_BOXES' order), then the rest. */}
            {view === "home" && <HomeAttention onOpenCourse={openCourse} />}
            {view === "home" && (
              <HomeGrid
                onOpenReview={() => openReview()}
                onKeepGoing={(count) => openReview({ keepGoing: count })}
                onOpenGoals={openGoals}
                onOpenPractice={openPractice}
                onOpenConversation={openPracticeConversation}
                onStartLesson={startLesson}
              />
            )}
            {view === "home" && <ProgressLines onOpenGoals={openGoals} />}
            {view !== "home" && (
              <PageMessage title={`${current.label} is not built yet.`}>
                <p>{current.blurb}</p>
              </PageMessage>
            )}
            {view === "home" && <BackupNotice />}
          </KeptScroll>
        </main>
      )}
      {settingsFor !== null && Settings !== undefined && (
        // A page's settings wait for Apply at the window's foot, and closing it with a change not applied asks first (applying.tsx).
        <ApplyingWindow title={`${VIEW_INFO[settingsFor].label} settings`} onClose={() => setSettingsFor(null)}>
          <CourseFromSettings value={(code, page) => {
            setSettingsFor(null);
            openCourse(code, page);
          }}>
            <Settings />
          </CourseFromSettings>
        </ApplyingWindow>
      )}
      {/* Files dropped anywhere on the window are given to a course; the app asks which one when the place does not say. */}
      <DropHost />
      {/* The Library's note in a window of its own stays open from page to page, so the app draws it, not the Library. */}
      <NoteWindowHost />
    </div>
  );
}
