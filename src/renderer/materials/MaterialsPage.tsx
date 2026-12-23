// A course's Materials (milestone 5b, step 4): one list of what the course is built from. The page is a row of tabs over one box
// (TabsBox.tsx): the learner's own files, what extra reading added to the course's notes (AdditionsTab.tsx), the web pages the app saved
// for the notes, and the sites Practice finds problems on. A tab with no row is not drawn, apart from the files, which hold the place to give more.
//
// The files are a table, one line a file: what it is (words a model wrote), what the app may use it for (corrected in a menu of
// tick boxes), and what it gave (how many notes cite it, how many problems were read from it). A zip or a folder is a group's row
// with its files under it. A tag after a name marks a changed copy or a failure. What waits for the user, and what failed for
// several files at once, is answered in banners over the tabs, so it is seen from every tab. Under the tabs everything a tab holds
// scrolls together: the place to give files goes away with the rows, and the table's head stays.
//
// Everything shown is the main process's (materials-bridge.ts): this page keeps only the tab shown and which groups are collapsed,
// both under the app's own stores, so coming back shows the same thing.
import { ChevronRight, Ellipsis, TriangleAlert, X } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { MaterialFile, MaterialIntake, MaterialPage, MaterialSite, MaterialTaking, MaterialsView, MaterialUse, SolutionAsk } from "../../shared/materials.ts";
import { intakeFailures, MATERIAL_USES, USE_WORDS } from "../../shared/materials.ts";
import { useDestination } from "../banner-target.ts";
import { intakeText, readText } from "../courses/course-needs.ts";
import { CourseFailure } from "../courses/RetryBanner.tsx";
import { setFolds, useFold, useOpenCount } from "../Fold.tsx";
import { FloatTip, HoverNote } from "../HoverNote.tsx";
import { ICON } from "../icons.tsx";
import { DropArea } from "../inbox/DropArea.tsx";
import { WorkView, useLasting } from "../lasting.ts";
import { useNextQuestion } from "../next-question.ts";
import { usePageNarrowerThan } from "../page-room.ts";
import { PageMessage } from "../PageMessage.tsx";
import { ColumnName, RowButton, RowState, type RowTone } from "../TableParts.tsx";
import { TabsBox, type TabSpec } from "../TabsBox.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { AdditionsTab } from "./AdditionsTab.tsx";
import { Popover } from "./Popover.tsx";
import { useMaterials } from "./useMaterials.ts";
import { UsesMenu } from "./UsesMenu.tsx";
import "./materials.css";

type TabId = "files" | "additions" | "pages" | "sites";

/** The key under which the app keeps one thing of this page: the tab shown, a collapsed group, an expanded list of left-out files. */
const pageKey = (subject: string, kind: "tab" | "collapsed" | "left-out", key = ""): string => `materials/${subject}/${kind}/${key}`;

/** "1 file" or "2 files". */
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export const needsSorting = (file: MaterialFile) => file.sortedBy === null && file.copyOf === null && !file.sorting;

function day(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// ---- A row's state, said in a tag after its name ----------------------------------------------------

type State = "copy" | "failed" | "unread";

/** Each state's words, and what it asks of the user (the colour of its tag). */
const STATES: Record<State, { label: string; tone: RowTone }> = {
  copy: { label: "Changed copy", tone: "changed" },
  failed: { label: "Failed", tone: "bad" },
  unread: { label: "No readable text", tone: "wait" },
};

/** A file's state: a copy that waits for the user's word first, then a read that failed. */
export function stateOf(file: MaterialFile): State | null {
  if (file.copyOf !== null) return "copy";
  if (file.read?.state === "failed") return "failed";
  return file.unread ? "unread" : null;
}

/**
 * A file nothing uses: one a newer version replaced, or one sorted to no use. Its column "Used for" says so in words, so the row
 * carries no tag for it: only its name is quieter.
 */
function notUsed(file: MaterialFile): boolean {
  return file.replacedBy !== null || (file.uses.length === 0 && file.sortedBy !== null);
}

function hasRows(intake: MaterialIntake, files: readonly MaterialFile[]): boolean {
  return files.length > 0 || intake.failed.length > 0 || intake.leftOut.length > 0;
}

/** A group shows its own failure or, when collapsed, a decision or failure hidden inside it. */
function groupState(intake: MaterialIntake, files: readonly MaterialFile[], collapsed: boolean): State | null {
  if (intake.notes.length > 0) return "failed";
  if (!collapsed) return null;
  if (files.some((f) => stateOf(f) === "copy")) return "copy";
  return intake.failed.length > 0 || files.some((f) => stateOf(f) === "failed") ? "failed" : null;
}

/** The tag after a row's name; nothing for a row with no state. */
export function StateTag({ state }: { state: State | null }) {
  return state === null ? null : <RowState tone={STATES[state].tone}>{STATES[state].label}</RowState>;
}

// ---- The page -------------------------------------------------------------------------------------

/** What the table lists at its first level, newest first: a file given alone, or a zip, a folder or a file that could not be read. */
type Entry = { at: string; file: MaterialFile; intake?: undefined } | { at: string; intake: MaterialIntake; files: MaterialFile[]; file?: undefined };

function entriesOf(view: MaterialsView): Entry[] {
  const inGroup = new Map<number, MaterialFile[]>();
  const alone: Entry[] = [];
  for (const file of view.files) {
    if (file.intake === null) alone.push({ at: file.takenAt, file });
    else inGroup.set(file.intake, [...(inGroup.get(file.intake) ?? []), file]);
  }
  const groups: Entry[] = view.intakes.map((intake) => ({ at: intake.at, intake, files: inGroup.get(intake.id) ?? [] }));
  return [...alone, ...groups].sort((a, b) => b.at.localeCompare(a.at));
}

/** Files of the course wait for the user's look before a plan is made from them (courses/FilesStep.tsx): what to say, and the way there. */
export interface FilesLook {
  text: string;
  onOpen: () => void;
}

export function MaterialsPage({ subject, look = null }: { subject: string; look?: FilesLook | null }): ReactElement {
  const view = useMaterials(subject);
  return view === null ? <p className="working">Loading the materials…</p> : <MaterialsContent subject={subject} view={view} look={look} />;
}

export function MaterialsContent({ subject, view, look = null }: { subject: string; view: MaterialsView; look?: FilesLook | null }) {
  const [chosen, setChosen] = useLasting<TabId>(pageKey(subject, "tab"), "files");

  const root = useDestination<HTMLDivElement>(`materials/${subject}`, ({ kind, id }) => {
    if (kind === "source" && view.pages.some((p) => p.id === id)) {
      setChosen("pages");
      return;
    }
    if (kind === "additions") {
      setChosen("additions");
      return;
    }
    setChosen("files");
    const expand = (group: number) => setFolds([pageKey(subject, "collapsed", String(group))], false);
    if (kind === "intake") {
      const group = view.intakes.find((i) => i.failed.length > 0);
      if (group) expand(group.id);
    }
    if (kind === "source" || kind === "read") {
      const file = view.files.find((f) => kind === "source" ? f.id === id : f.read?.state === "failed");
      if (file?.intake != null) expand(file.intake);
    }
  });

  const entries = entriesOf(view);
  const working = view.sorting || view.taking.length > 0 || view.files.some((f) => f.read?.state === "reading");
  const tabs: TabSpec<TabId>[] = [
    {
      id: "files",
      label: "Files",
      count: view.files.length,
      mark: working ? <span className="spinner" role="img" aria-label="at work" /> : undefined,
      body: <FilesTab subject={subject} view={view} entries={entries} />,
    },
    ...(view.additions.length > 0 ? [{ id: "additions" as const, label: "Added to notes", count: view.additions.length, body: <AdditionsTab subject={subject} view={view} /> }] : []),
    ...(view.pages.length > 0 ? [{ id: "pages" as const, label: "Saved pages", count: view.pages.length, body: <PageTable pages={view.pages} /> }] : []),
    ...(view.sites.length > 0 ? [{ id: "sites" as const, label: "Practice sites", count: view.sites.length, body: <SiteTable sites={view.sites} /> }] : []),
  ];
  const shown = tabs.some((t) => t.id === chosen) ? chosen : "files";

  return (
    <WorkView value={view}>
      <div className="materials" ref={root}>
        <Asks subject={subject} view={view} look={look} />
        <TabsBox unboxed tabs={tabs} shown={shown} onShow={setChosen} label="Kinds of material" place={`materials/${subject}`} />
      </div>
    </WorkView>
  );
}

// ---- What waits for the user, over the tabs ---------------------------------------------------------

/**
 * The questions about the course's files and what went wrong with them, each where it is answered: a changed copy (a new version,
 * or keep both), a solution whose problem is not clear, files that could not be read, a sorting that did not work out. Last, as an
 * offer the user may leave, the button that sorts the files nobody has sorted.
 */
function Asks({ subject, view, look }: { subject: string; view: MaterialsView; look: FilesLook | null }) {
  const sort = useWork(`materials-sort/${subject}`);
  const copies = view.files.filter((f) => f.copyOf !== null);
  const unsorted = view.files.filter(needsSorting).length;
  const sorting = view.sorting || sort.working;
  const reads = view.files.filter((f) => f.read?.state === "failed").length;
  const failed = view.intakes.reduce((n, i) => n + intakeFailures(i.failed, i.notes), 0);
  const retryable = view.intakes.reduce((n, i) => n + (i.canRetry ? intakeFailures(i.failed, i.notes) : 0), 0);
  const sortButton = (
    <WorkButton className="quiet" working={sorting} workingLabel="Sorting…" tick={false} onClick={() => void sort.run(() => window.otto.sortMaterials(subject))}>
      {unsorted === 1 && view.sortProblem === null ? "Sort it" : "Sort them"}
    </WorkButton>
  );
  // A manual choice can sort the last file without another automatic sort.
  const sortFailed = unsorted === 0 ? null : view.sortProblem ?? sort.error;
  if (look === null && copies.length === 0 && view.solutionAsks.length === 0 && sortFailed === null && (unsorted === 0 || view.sorting) && reads < 2 && (failed < 2 || !retryable)) return null;
  return (
    <div className="banners materials-asks" data-design-rules>
      {look !== null && (
        <section className="banner" aria-label={look.text}>
          <p className="banner-question">{look.text}</p>
          <div className="banner-actions">
            <button type="button" className="quiet" onClick={look.onOpen}>
              Open
            </button>
          </div>
        </section>
      )}
      {copies.length > 0 && <CopyAsks subject={subject} copies={copies} />}
      {view.solutionAsks.length > 0 && <SolutionAsks subject={subject} asks={view.solutionAsks} />}
      {failed > 1 && retryable > 0 && <CourseFailure subject={subject} retry={{ action: "intake", count: retryable, text: intakeText(failed) }} />}
      {reads > 1 && <CourseFailure subject={subject} retry={{ action: "read", count: reads, text: readText(reads) }} />}
      {sortFailed !== null && (
        <section className="banner is-trouble" data-destination="sort" aria-label="Sorting did not work out">
          <p className="banner-question">
            <TriangleAlert {...ICON} size={15} className="banner-mark" />
            {sortFailed}
          </p>
          <div className="banner-actions">{sortButton}</div>
        </section>
      )}
      {sortFailed === null && unsorted > 0 && !view.sorting && (
        <section className="banner is-offer" data-destination="sort" aria-label="Files not sorted yet">
          <p className="banner-question with-tip">
            {count(unsorted, "file is", "files are")} not sorted yet
            <FloatTip label="About: sorting files" tip="Sorting identifies each file and suggests uses for it. You can change them afterwards. Until then, unsorted files count as course material." />
          </p>
          <div className="banner-actions">{sortButton}</div>
        </section>
      )}
    </div>
  );
}

/**
 * The files with the name of one the course has and other words in them, one at a time: the user says whether the file replaces that
 * one. The next one shows when this one is answered.
 */
export function CopyAsks({ subject, copies }: { subject: string; copies: readonly MaterialFile[] }) {
  const file = copies[0];
  const answer = useWork(`materials-copy/${subject}/${file?.id}`);
  const presses = useNextQuestion(file?.id);
  const older = file?.copyOf ?? null;
  if (file === undefined || older === null) return null;
  const say = (what: "version" | "both"): void => void answer.run(() => window.otto.answerCopy(subject, file.id, what));
  return (
    <section className="banner" data-destination="copy" aria-label={`A changed copy of ${older.name}`}>
      <p className="banner-question with-tip">
        Does “{file.name}” replace the copy from {day(older.takenAt)}?
        {copies.length > 1 && <span className="plan-count">({copies.length} to answer)</span>}
        <FloatTip
          label="About: a new version"
          tip="A file that replaces another keeps its uses. Notes that cite the older file still open it. If you keep both, the new file is sorted by itself."
        />
      </p>
      <div className="banner-actions" {...presses}>
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say("both")}>
          Keep both
        </button>
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say("version")}>
          Replace it
        </button>
      </div>
      {answer.error !== null && <WorkError>{answer.error}</WorkError>}
    </section>
  );
}

/**
 * The solutions whose problem is not clear, one at a time: the solution and the problem it may answer side by side, since the
 * answer turns on reading both. The next one shows when this one is answered.
 */
function SolutionAsks({ subject, asks }: { subject: string; asks: readonly SolutionAsk[] }) {
  const answer = useWork(`materials-solution/${subject}`);
  const ask = asks[0];
  const presses = useNextQuestion(ask?.id);
  if (ask === undefined) return null;
  const say = (answers: boolean): void => void answer.run(() => window.otto.answerSolution(subject, ask.id, answers));
  return (
    <section className="banner materials-solution" data-destination="solution" aria-label="A solution whose problem is not clear">
      <p className="banner-question with-tip">
        Does this solution answer this problem?
        {asks.length > 1 && <span className="plan-count">({asks.length} to answer)</span>}
        <FloatTip label="About: a solution's problem" tip="Yes: the problem gets this solution as its answer key. No: the solution is kept, in case a later file brings its problem." />
      </p>
      <div className="banner-actions" {...presses}>
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say(false)}>
          No
        </button>
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say(true)}>
          Yes
        </button>
      </div>
      <div className="materials-pair">
        <div>
          <p className="label">
            Solution{ask.label === "" ? "" : ` ${ask.label}`}, {ask.fromFile}
          </p>
          <p className="materials-quote">{ask.solution}</p>
        </div>
        <div>
          <p className="label">
            {ask.problem.title}
            {ask.problem.where === "" ? "" : `, ${ask.problem.where}`}
          </p>
          <p className="materials-quote">{ask.problem.statement}</p>
        </div>
      </div>
      {answer.error !== null && <WorkError>{answer.error}</WorkError>}
    </section>
  );
}

// ---- The files ------------------------------------------------------------------------------------

/** What each use means in a few words, for the "?" in the head of the column. The menu in a row says more beside each tick box. */
const USES_IN_SHORT: Record<MaterialUse, string> = {
  teach: "sets what the course covers",
  gaps: "adds to the ideas your other files teach",
  problems: "go into Practice",
  solutions: "the answers to problems",
  needed: "data, starter code or a recording",
  marking: "how answers are marked",
  facts: "topics, dates and exams",
};
export const USES_TIP = MATERIAL_USES.map((use) => (
  <span key={use} className="tip-line">
    <b>{USE_WORDS[use].name}:</b> {USES_IN_SHORT[use]}
  </span>
));

/**
 * True while the page is too narrow for a column of kinds beside the names. The table then has no Kind column, and a file's
 * kind stands under its name.
 */
export const useNarrow = (): boolean => usePageNarrowerThan(1000);

/** How many cells a row's words run across when they take the place of the kind, the uses and the two counts. */
const wordsSpan = (narrow: boolean): number => (narrow ? 3 : 4);

function FilesTab({ subject, view, entries }: { subject: string; view: MaterialsView; entries: readonly Entry[] }) {
  const groupIds = entries.flatMap((e) => (e.intake !== undefined && e.intake.what !== "file" && hasRows(e.intake, e.files) ? [pageKey(subject, "collapsed", String(e.intake.id))] : []));
  const expanded = useOpenCount(groupIds) < groupIds.length;
  const grouped = groupIds.length > 0;
  const narrow = useNarrow();
  const nothing = entries.length === 0 && view.taking.length === 0;
  return (
    <>
      <div className="materials-drop" data-destination="files">
        <DropArea subject={subject} />
      </div>
      {nothing ? (
        <PageMessage title="This course has no files yet." />
      ) : (
        <div className="table-box">
          <table className={`plan-table materials-table${grouped ? " grouped" : ""}${narrow ? " is-narrow" : ""}`}>
            <thead>
              <tr>
                <th scope="col" className="plan-col-name">
                  {groupIds.length > 1 && (
                    <button type="button" className="plan-all-chev" aria-expanded={expanded} aria-label={expanded ? "Collapse all zips and folders" : "Expand all zips and folders"} title={expanded ? "Collapse all" : "Expand all"} onClick={() => setFolds(groupIds, expanded)}>
                      <ChevronRight {...ICON} size={16} className="chev" />
                    </button>
                  )}
                  File
                </th>
                {!narrow && (
                  <th scope="col" className="mat-col-kind">
                    Kind
                  </th>
                )}
                <th scope="col" className="mat-col-uses">
                  <ColumnName name="Used for" tip={USES_TIP} />
                </th>
                <th scope="col" className="mat-col-count">
                  <ColumnName name="Notes" tip="How many of the course's notes cite the file." />
                </th>
                <th scope="col" className="mat-col-count">
                  <ColumnName name="Problems" tip="How many problems Practice found in the file." />
                </th>
                <th scope="col" className="mat-col-menu">
                  <span className="visually-hidden">More</span>
                </th>
              </tr>
            </thead>
            {view.taking.length > 0 && (
              <tbody>
                {view.taking.map((t) => (
                  <TakingRow key={t.id} taking={t} />
                ))}
              </tbody>
            )}
            {entries.map((e) =>
              e.file !== undefined ? (
                <tbody key={e.file.id}>
                  <FileRow subject={subject} file={e.file} />
                </tbody>
              ) : e.intake.what === "file" ? (
                <tbody key={`intake-${e.intake.id}`}>
                  <FailedRow subject={subject} intake={e.intake} />
                </tbody>
              ) : (
                <GroupRows key={`intake-${e.intake.id}`} subject={subject} intake={e.intake} files={e.files} />
              ),
            )}
          </table>
        </div>
      )}
    </>
  );
}

/** A file that is being taken in now: its name and where the reading stands. */
function TakingRow({ taking }: { taking: MaterialTaking }) {
  const narrow = useNarrow();
  return (
    <tr>
      <th scope="row" className="plan-name">
        <span className="name">{taking.name}</span>
      </th>
      <td colSpan={wordsSpan(narrow)} className="plan-words-cell">
        <span className="mat-state">
          <span className="spinner" aria-hidden="true" />
          {taking.state}
        </span>
      </td>
      <td />
    </tr>
  );
}

/**
 * A file's name. One that came in a zip or a folder shows the folders it sat in while the pointer rests on the name. With no
 * name given, the name is the last part of the path.
 */
export function FileName({ name, path }: { name?: string; path: string | null }) {
  const cut = path === null ? -1 : path.lastIndexOf("/");
  const shown = name ?? (path === null ? "" : path.slice(cut + 1));
  return path === null || cut < 0 ? (
    <span className="name">{shown}</span>
  ) : (
    <HoverNote note={`In ${path.slice(0, cut)}`} className="name">
      {shown}
    </HoverNote>
  );
}

/**
 * What a file is, in the model's own words, on two lines at most so that a row stays a row. Words that do not fit are cut with
 * three dots and shown whole while the pointer rests on them.
 */
export function KindWords({ kind, className }: { kind: string; className?: string }) {
  const words = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = words.current;
    if (el === null) return;
    const measure = () => {
      if (el.clientWidth) setCut(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [kind, cut]);
  const shown = (
    <span ref={words} className={`mat-kind-words${className === undefined ? "" : ` ${className}`}`}>
      {kind}
    </span>
  );
  return cut ? <HoverNote note={kind}>{shown}</HoverNote> : shown;
}

/** One of the learner's files: its name, what it is, what it is used for, and what it gave. */
function FileRow({ subject, file, inGroup = false }: { subject: string; file: MaterialFile; inGroup?: boolean }) {
  const state = stateOf(file);
  const narrow = useNarrow();
  return (
    <tr data-destination={file.read?.state === "failed" ? "source read" : "source"} data-destination-id={file.id} className={`${inGroup ? "plan-item-row" : "mat-top-row"}${state === null && notUsed(file) ? " is-unused" : ""}`}>
      <th scope="row" className="plan-name">
        <FileName name={file.name} path={file.path} />
        <StateTag state={state} />
        {narrow && file.kind !== "" && <KindWords kind={file.kind} className="mat-kind-under" />}
      </th>
      {!narrow && (
        <td className="plan-words-cell mat-kind">
          <KindWords kind={file.kind} />
        </td>
      )}
      <td className="mat-uses">
        {file.copyOf !== null ? null : file.replacedBy !== null ? (
          <span className="mat-quiet">Replaced by {file.replacedBy}</span>
        ) : file.sorting ? (
          <span className="mat-state">
            <span className="spinner" aria-hidden="true" />
            Sorting
          </span>
        ) : (
          <UsesMenu subject={subject} file={file} />
        )}
      </td>
      <td className="mat-count">{file.notes > 0 ? file.notes : null}</td>
      <td className="mat-count">
        {file.read?.state === "failed" ? <ReadAgain subject={subject} file={file} reason={file.read.reason} /> : <ProblemsCell file={file} />}
      </td>
      <td className="mat-menu">
        <FileMenu subject={subject} file={file} />
      </td>
    </tr>
  );
}

/** A stopped read belongs to Problems, distinct from taking a file into the course. */
function ReadAgain({ subject, file, reason }: { subject: string; file: MaterialFile; reason: string }) {
  const row = file.practiceRow;
  const again = useWork(`read-again/${subject}/${row ?? file.id}`);
  return (
    <>
      <span className="mat-row-buttons">
        {row === null ? "Reading stopped" : (
          <WorkButton className="quiet small" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.readPracticeFileAgain(subject, row))}>
            Read again
          </WorkButton>
        )}
        <FloatTip label={`Why reading ${file.name} stopped`} tip={reason} />
      </span>
      {again.error !== null && <WorkError>{again.error}</WorkError>}
    </>
  );
}

/** What a file gave Practice: the number of problems read from it, or where reading it stands. */
function ProblemsCell({ file }: { file: MaterialFile }) {
  const { read } = file;
  // A file read for its problems shows how many it had, none included. A file of solutions or a marking guide is read too, and
  // has no problems of its own to count.
  if (read === null || read.state === "read") return <>{file.problems > 0 || (read !== null && file.uses.includes("problems")) ? file.problems : null}</>;
  if (read.state === "after-yes") {
    return (
      <HoverNote note="The app reads it for problems once you confirm the course plan." className="mat-quiet">
        Not read yet
      </HoverNote>
    );
  }
  if (read.state === "off") {
    return (
      <HoverNote note="Practice is off for this course. Set it up in the Practice settings to have it read." className="mat-quiet">
        Not read
      </HoverNote>
    );
  }
  if (read.state === "waiting") return <span className="mat-quiet">Waiting</span>;
  if (read.state === "reading") {
    return (
      <span className="mat-state">
        <span className="spinner" aria-hidden="true" />
        {read.part === null ? "Reading" : `Part ${read.part.at} of ${read.part.of}`}
      </span>
    );
  }
  return null;
}

/** A file's three dots: show it where it is kept, or take it out of the course while nothing has used it. */
export function FileMenu({ subject, file }: { subject: string; file: MaterialFile }) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  async function remove(): Promise<void> {
    const result = await window.otto.removeMaterial(subject, file.id);
    // On success the file leaves the list, and this row with it.
    if (result.ok) close();
    else setProblem(result.reason);
  }
  return (
    <>
      <button ref={button} type="button" className="lib-dots" aria-label={`More for ${file.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Ellipsis {...ICON} size={18} />
      </button>
      {open && (
        <Popover rowControls anchor={button} align="end" onClose={close} className="pop-menu" label={`More for ${file.name}`} role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              close();
              void window.otto.showMaterial(subject, file.id);
            }}
          >
            Show in folder
          </button>
          {file.removable && (
            <button type="button" role="menuitem" onClick={() => void remove()}>
              Remove from the course
            </button>
          )}
          {problem !== null && (
            <p className="uses-problem" role="alert">
              {problem}
            </p>
          )}
        </Popover>
      )}
    </>
  );
}

/** The buttons at the end of a row about something that was given: give it again from where it was, or take the line off the list. */
function IntakeButtons({ subject, intake, retry, dismiss }: { subject: string; intake: MaterialIntake; retry: boolean; dismiss: boolean }) {
  const again = useWork(`materials-retry/${subject}/${intake.id}`);
  return (
    <span className="mat-row-buttons">
      {retry && intake.canRetry && (
        <WorkButton className="quiet small" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.retryIntake(subject, intake.id))}>
          Try again
        </WorkButton>
      )}
      {again.error !== null && <WorkError>{again.error}</WorkError>}
      {dismiss && (
        <button type="button" className="lib-dots" aria-label={`Take ${intake.name} off the list`} title="Take off the list" onClick={() => void window.otto.dismissIntake(subject, intake.id)}>
          <X {...ICON} size={16} />
        </button>
      )}
    </span>
  );
}

/** A file given alone that could not be read: its name, why, and the two buttons. */
function FailedRow({ subject, intake }: { subject: string; intake: MaterialIntake }) {
  const narrow = useNarrow();
  const reason = intake.failed[0]?.reason ?? intake.notes[0] ?? "The file could not be read.";
  return (
    <tr className="mat-top-row" data-destination="intake">
      <th scope="row" className="plan-name">
        <span className="name">{intake.name}</span>
        <StateTag state="failed" />
      </th>
      <td colSpan={wordsSpan(narrow)} className="plan-words-cell mat-reason">
        {reason}
      </td>
      <td className="mat-menu">
        <IntakeButtons subject={subject} intake={intake} retry dismiss />
      </td>
    </tr>
  );
}

/** What a zip or folder brought besides the files listed under it, in a few words: "3 already here, 2 left out, 1 failed". */
function groupWords(intake: MaterialIntake): string {
  const parts: string[] = [];
  if (intake.already > 0) parts.push(`${intake.already} already here`);
  if (intake.leftOut.length > 0) parts.push(`${intake.leftOut.length} left out`);
  if (intake.failed.length > 0) parts.push(`${intake.failed.length} failed`);
  return [parts.join(", "), ...intake.notes].filter((p) => p !== "").join(". ");
}

/**
 * A zip or a folder: a sub-heading row with the number of its files, then its files, the ones that could not be read, and one row
 * that expands onto the files the app left out.
 */
function GroupRows({ subject, intake, files }: { subject: string; intake: MaterialIntake; files: readonly MaterialFile[] }) {
  const [collapsed, toggle] = useFold(pageKey(subject, "collapsed", String(intake.id)));
  const [leftOutShown, toggleLeftOut] = useFold(pageKey(subject, "left-out", String(intake.id)));
  const state = groupState(intake, files, collapsed);
  const span = wordsSpan(useNarrow());
  const troubled = intake.failed.length > 0 || intake.notes.length > 0;
  return (
    <tbody>
      <tr className="plan-section-row" data-destination={intake.notes.length > 0 ? "intake" : undefined}>
        <th scope="rowgroup" className="plan-name">
          {hasRows(intake, files) ? (
            <RowButton open={!collapsed} onToggle={toggle}>
              <span className="name">{intake.name}</span>
              <span className="plan-count">({files.length})</span>
              <StateTag state={state} />
            </RowButton>
          ) : (
            <>
              <span className="name">{intake.name}</span>
              <StateTag state={state} />
            </>
          )}
        </th>
        <td colSpan={span} className="plan-words-cell mat-quiet">
          {groupWords(intake)}
        </td>
        <td className="mat-menu">
          <IntakeButtons subject={subject} intake={intake} retry={troubled} dismiss={files.length === 0} />
        </td>
      </tr>
      {!collapsed && (
        <>
          {files.map((file) => (
            <FileRow key={file.id} subject={subject} file={file} inGroup />
          ))}
          {intake.failed.map((f) => (
            <tr key={`failed-${f.name}`} className="plan-item-row" data-destination="intake">
              <th scope="row" className="plan-name">
                <FileName path={f.name} />
                <StateTag state="failed" />
              </th>
              <td colSpan={span} className="plan-words-cell mat-reason">
                {f.reason}
              </td>
              <td />
            </tr>
          ))}
          {intake.leftOut.length > 0 && (
            <tr className="plan-item-row mat-sub-row">
              <th scope="row" className="plan-name" colSpan={span + 2}>
                <RowButton open={leftOutShown} onToggle={toggleLeftOut}>
                  <span className="name">Left out</span>
                  <span className="plan-count">({intake.leftOut.length})</span>
                </RowButton>
              </th>
            </tr>
          )}
          {leftOutShown &&
            intake.leftOut.map((f) => (
              <tr key={`left-${f.path}`} className="plan-item-row mat-deep-row is-unused">
                <th scope="row" className="plan-name">
                  <FileName path={f.path} />
                </th>
                <td colSpan={span} className="plan-words-cell mat-reason">
                  {f.reason}
                </td>
                <td />
              </tr>
            ))}
        </>
      )}
    </tbody>
  );
}

// ---- The saved pages and the practice sites ---------------------------------------------------------

/** A link to a page on the web, by its title; it opens in the computer's browser. */
function WebLink({ url, children }: { url: string; children: ReactNode }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" title={url}>
      {children}
    </a>
  );
}

/** The web pages the app saved for the course's notes: each one's title, which opens it, the short name notes cite it by, and how many notes cite it. */
function PageTable({ pages }: { pages: readonly MaterialPage[] }) {
  return (
    <div className="table-box">
      <table className="plan-table materials-table is-links">
        <thead>
          <tr>
            <th scope="col" className="plan-col-name">
              Page
            </th>
            <th scope="col">
              <ColumnName name="Cited as" tip="The short name a note's list of sources gives the page." />
            </th>
            <th scope="col" className="mat-col-count">
              <ColumnName name="Notes" tip="How many of the course's notes cite the page." />
            </th>
          </tr>
        </thead>
        <tbody>
          {pages.map((p) => (
            <tr key={p.id} data-destination="source" data-destination-id={p.id}>
              <th scope="row" className="plan-name">
                <WebLink url={p.url}>{p.title === "" ? p.url : p.title}</WebLink>
              </th>
              <td className="plan-words-cell">{p.short}</td>
              <td className="mat-count">{p.notes > 0 ? p.notes : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The sites and links Practice finds problems on: each one's name, which opens it, who found it, and how many problems came from it. */
function SiteTable({ sites }: { sites: readonly MaterialSite[] }) {
  return (
    <div className="table-box">
      <table className="plan-table materials-table is-links">
        <thead>
          <tr>
            <th scope="col" className="plan-col-name">
              Site
            </th>
            <th scope="col">Found by</th>
            <th scope="col" className="mat-col-count">
              <ColumnName name="Problems" tip="How many problems Practice found on the site." />
            </th>
          </tr>
        </thead>
        <tbody>
          {sites.map((s) => (
            <tr key={s.id}>
              <th scope="row" className="plan-name">
                <WebLink url={s.url}>{s.title}</WebLink>
              </th>
              <td className="plan-words-cell">{s.yours ? "You" : "The app"}</td>
              <td className="mat-count">{s.problems > 0 ? s.problems : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
