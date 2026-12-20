// The Practice plan's yes page (PD-15): how each skill of a course is practised, for the user's yes. Nothing is made until the
// yes. The course's own yes already took the settings (the ways to practise, the links, the files), so this page holds only what
// the planner then decided: a way for each skill, the sites it found, the problems it read from the course's files, and the
// capstones.
//
// The page is built like a course plan's yes page (docs/design-rules.md, section 0): a row of tabs, one box under it that holds
// the chosen tab and is as long as its content, and under the box the buttons. The whole page scrolls, and the tabs, a table's
// head, the group the user is in and the buttons stay in view. The tabs are the parts of the plan: Skills (a table with a row for
// each section and, inside it, a row for each skill with the menu that changes its way), Sites and Files (each with a box that
// leaves a source out), Capstones, the Settings the plan was made from, and Refine. A tab that would hold no row is not drawn,
// but for Capstones, which then holds the button that asks for some.
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { RefineArea } from "../courses/RefineArea.tsx";
import { setFolds, useFold, useOpenCount } from "../Fold.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { HoverNote } from "../HoverNote.tsx";
import { ICON } from "../icons.tsx";
import { useLasting } from "../lasting.ts";
import { ColumnName, RowButton, RowState } from "../TableParts.tsx";
import { TabsBox, type TabSpec } from "../TabsBox.tsx";
import { TickBox } from "../TickBox.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import type { CapstoneYesView, FileProblemView, PracticeFileView, PracticeYesView, SkillYesView, SourceView, SubjectPracticeView } from "../../shared/practice.ts";
import { PracticeSetup } from "./PracticeSetup.tsx";
import "../courses/plan-yes.css";
import "./practice.css";

interface Props {
  subject: string;
  practice: SubjectPracticeView;
  yes: PracticeYesView;
}

/** The key under which the app keeps one thing of this page for as long as it runs: the tab shown, a collapsed section, an expanded file. */
function pageKey(subject: string, kind: "tab" | "collapsed" | "file", key = ""): string {
  return `practice-yes/${subject}/${kind}/${key}`;
}

/** True while any of the files is waiting to be read or being read: a plan made now would not see it. */
export function filesBusy(practice: Pick<SubjectPracticeView, "files">): boolean {
  return practice.files.some((f) => f.status === "waiting" || f.status === "reading");
}

type TabId = "skills" | "sites" | "files" | "capstones" | "settings" | "refine";

export function PracticeYes({ subject, practice, yes }: Props) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const planAgain = useWork(`practice-yes-again/${subject}`);
  const again = (): void => void planAgain.run(() => window.otto.setUpPractice(subject));
  const waitingOnFiles = filesBusy(practice);
  const kept = yes.capstones.filter((c) => !c.dropped).length;

  async function approve(): Promise<void> {
    setSending(true);
    setProblem(null);
    const result = await window.otto.approvePractice(subject);
    if (!result.ok) {
      setProblem(result.reason);
      setSending(false);
    }
  }

  const tabs: TabSpec<TabId>[] = [
    { id: "skills", label: "Skills", count: yes.skills.length, body: <SkillTable subject={subject} yes={yes} /> },
    ...(yes.sources.length > 0 ? [{ id: "sites" as const, label: "Sites", count: yes.sources.length, body: <SiteTable subject={subject} sites={yes.sources} /> }] : []),
    ...(practice.files.length > 0
      ? [
          {
            id: "files" as const,
            label: "Files",
            count: practice.files.length,
            mark: waitingOnFiles ? <span className="spinner" role="img" aria-label="being read" /> : practice.files.some((f) => f.status === "failed") ? <span className="plan-tab-failed">failed</span> : undefined,
            body: <FileTable subject={subject} files={practice.files} />,
          },
        ]
      : []),
    { id: "capstones", label: "Capstones", count: kept, body: <Capstones subject={subject} practice={practice} yes={yes} /> },
    {
      id: "settings",
      label: "Settings",
      mark: practice.settings.changed ? <span className="plan-tab-note">changed</span> : undefined,
      body: (
        <div className="plan-form">
          {practice.settings.changed && (
            <p className="setup-note" role="status">
              The plan was made before these settings changed. Plan again to use them.
            </p>
          )}
          {/* The files have a tab of their own here, with the problems read from each. */}
          <PracticeSetup subject={subject} settings={practice.settings} files={false} />
        </div>
      ),
    },
    {
      id: "refine",
      label: "Refine",
      mark: practice.refining ? <span className="spinner" role="img" aria-label="at work" /> : undefined,
      body: (
        <RefineArea
          subject={subject}
          part="course"
          tab
          refine={{ stage: practice.refining ? "refining" : "idle", note: null, blocked: waitingOnFiles ? "The course's files that hold problems are still being read." : null, files: [], addsOnly: false }}
          practice={{
            send: (text) => window.otto.refinePractice(subject, text),
            help: "The app reworks this plan with your words and keeps the changes you made where they still apply. Nothing is made until you confirm.",
            placeholder: "For example: use only free sites, or practise everything in the app",
          }}
        />
      ),
      // Refine is not held to the design rules' check yet: its form is an older part.
      rules: false,
    },
  ];
  // The tab shown is the app's to keep, so the page is as the user left it when they come back to it.
  const [chosen, setChosen] = useLasting<TabId>(pageKey(subject, "tab"), "skills");
  const shown = tabs.some((t) => t.id === chosen) ? chosen : "skills";

  return (
    <div className="plan practice-yes">
      {practice.note !== null && !practice.refining && (
        <p className="problem" role="alert">
          {practice.note}
        </p>
      )}
      {yes.toolsNote !== null && <p className="practice-yes-note">{yes.toolsNote}</p>}
      <TabsBox tabs={tabs} shown={shown} onShow={setChosen} label="Parts of the Practice plan" place={`practice-yes/${subject}`} />
      <div className="plan-end bottom-bar" data-design-rules>
        <footer className="plan-foot action-row">
          {waitingOnFiles && (
            <p className="gate" role="status">
              The course's files that hold problems are still being read.
            </p>
          )}
          <WorkButton className="quiet" working={planAgain.working} workingLabel="Planning again…" tick={false} disabled={practice.refining || waitingOnFiles} onClick={again}>
            Plan again
          </WorkButton>
          <WorkButton className="primary" working={sending || practice.refining} workingLabel={practice.refining ? "Refining…" : "Setting up Practice…"} tick={false} onClick={() => void approve()}>
            Yes, set up Practice
          </WorkButton>
          <HelpTip place="above-end" label="What happens after you confirm" tip="A skill opens for Practice when you have learned it. Matching skills can share their progress and upkeep." />
        </footer>
        {planAgain.error !== null && <WorkError onRetry={again}>{planAgain.error}</WorkError>}
        {problem !== null && <WorkError onRetry={() => void approve()}>{problem}</WorkError>}
      </div>
    </div>
  );
}

// ---- The skills: a way for each, by section -------------------------------------------------------------

/** The plan's own table: a sub-heading row for each section and, inside it, a row for each skill with the menu that sets how it is practised. */
function SkillTable({ subject, yes }: { subject: string; yes: PracticeYesView }) {
  const matches = yes.skills.filter((s) => s.same && !s.same.blocked);
  const sharing = matches.filter((s) => s.same?.share).length;
  const sections = [...new Set(yes.skills.map((s) => s.section))];
  const collapsedIds = sections.map((s) => pageKey(subject, "collapsed", s));
  const expanded = useOpenCount(collapsedIds) < collapsedIds.length;
  return (
    <table className={`plan-table grouped practice-skills${matches.length ? " with-matches" : ""}`}>
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            <button type="button" className="plan-all-chev" aria-expanded={expanded} aria-label={expanded ? "Collapse all sections" : "Expand all sections"} title={expanded ? "Collapse all" : "Expand all"} onClick={() => setFolds(collapsedIds, expanded)}>
              <ChevronRight {...ICON} size={16} className="chev" />
            </button>
            Section / Skill
          </th>
          <th scope="col" className="practice-col-way">
            <ColumnName name="How it is practised" tip="Where you do a skill's problems, and how your work is checked. The first line of each menu is the way the app planned." />
          </th>
          {matches.length > 0 && (
            <th scope="col" className="plan-col-tick">
              <ColumnName name="Shared progress" tip="A ticked skill has one ladder and one upkeep schedule in both courses. An unticked skill keeps its own progress in each." />
            </th>
          )}
        </tr>
      </thead>
      {sections.map((section) => (
        <SkillSection key={section} subject={subject} section={section} skills={yes.skills.filter((s) => s.section === section)} presets={yes.presets} matches={matches.length > 0} />
      ))}
      {matches.length > 0 && (
        <tfoot>
          <tr className="plan-all-row">
            <th scope="row" className="plan-name">All matching skills <span className="plan-count">({matches.length})</span></th>
            <td />
            <td className="plan-tick">
              <TickBox checked={sharing === matches.length} some={sharing > 0} label="Use the same progress for all matching skills" onChange={(on) => void window.otto.setPracticeShared(subject, null, on)} />
            </td>
          </tr>
        </tfoot>
      )}
    </table>
  );
}

function SkillSection({ subject, section, skills, presets, matches }: { subject: string; section: string; skills: readonly SkillYesView[]; presets: PracticeYesView["presets"]; matches: boolean }) {
  const [collapsed, toggle] = useFold(pageKey(subject, "collapsed", section));
  return (
    <tbody>
      <tr className="plan-section-row">
        <th scope="rowgroup" className="plan-name">
          <RowButton open={!collapsed} onToggle={toggle}>
            <span className="name">{section}</span>
            <span className="plan-count">({skills.length})</span>
            {/* A collapsed section stands for what it hides: a way the user chose for one of its skills. */}
            {collapsed && skills.some((s) => s.edited || (s.same && !s.same.blocked && !s.same.share)) && <RowState tone="changed">Changed</RowState>}
          </RowButton>
        </th>
        <td />
        {matches && <td />}
      </tr>
      {!collapsed &&
        skills.map((s) => (
          <tr key={s.key} className="plan-item-row">
            <th scope="row" className="plan-name">
              <HoverNote note={s.recipe.reason} className="name">
                {s.title}
              </HoverNote>
              {s.same?.blocked && <RowState tone="wait" about={`Your progress in ${s.same.course} stays separate.`}>Separate progress</RowState>}
              {s.same && !s.same.blocked && <RowState tone={s.same.share ? "wait" : "changed"}>{`Same as in ${s.same.course}`}</RowState>}
              {!s.same && s.edited && <RowState tone="changed">Changed</RowState>}
            </th>
            <td className="practice-way">
              {s.same?.share ? (
                <span title={s.recipeText}>{s.planned}</span>
              ) : (
                <select aria-label={`How ${s.title} is practised`} title={s.recipeText} value={s.presetId} onChange={(e) => void window.otto.setPracticeRecipe(subject, s.key, e.target.value)}>
                  <option value="planned">{s.planned}</option>
                  {s.presetId === "custom" && <option value="custom">Your choice</option>}
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              )}
            </td>
            {matches && (
              <td className="plan-tick">
                {s.same && !s.same.blocked && <TickBox checked={s.same.share} label={`Use the same progress as in ${s.same.course} for ${s.title}`} onChange={(on) => void window.otto.setPracticeShared(subject, s.key, on)} />}
              </td>
            )}
          </tr>
        ))}
    </tbody>
  );
}

// ---- The sites ----------------------------------------------------------------------------------------

const ACCOUNT_WORDS: Record<SourceView["account"], string> = { none: "None", sign_in: "Sign-in", paid: "Paid plan" };
const READ_WORDS: Record<SourceView["canRead"], string> = { yes: "Yes", no: "No", unknown: "Not known" };

/** The practice sites and problem lists of the plan, the user's links among them: what each offers, and the box that leaves it out. */
function SiteTable({ subject, sites }: { subject: string; sites: readonly SourceView[] }) {
  return (
    <table className="plan-table practice-sites">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            Site
          </th>
          <th scope="col">What it offers</th>
          <th scope="col" className="practice-col-fact">
            <ColumnName name="Checks answers?" about="About: Checks answers" tip="A site that checks your answer itself gives the verdict you report back to the app." />
          </th>
          <th scope="col" className="practice-col-fact">
            Account
          </th>
          <th scope="col" className="practice-col-fact">
            <ColumnName name="App reads it?" about="About: App reads it" tip="Where the app cannot read a site's pages, you paste each problem when you work on it." />
          </th>
          <th scope="col" className="plan-col-tick">
            Use?
          </th>
        </tr>
      </thead>
      <tbody>
        {sites.map((s) => (
          <tr key={s.url} className={`plan-pick-row${s.ticked ? "" : " is-dropped"}`}>
            <th scope="row" className="plan-name">
              <a href={s.url} target="_blank" rel="noreferrer" className="name">
                {s.title}
              </a>
              {s.origin === "user" && <RowState tone="wait">Your link</RowState>}
            </th>
            <td className="plan-words-cell">{s.offers}</td>
            <td className="practice-fact">{s.checksAnswers ? "Yes" : "No"}</td>
            <td className="practice-fact">{ACCOUNT_WORDS[s.account]}</td>
            <td className="practice-fact">{READ_WORDS[s.canRead]}</td>
            <td className="plan-tick">
              <TickBox checked={s.ticked} label={`Use ${s.title}`} onChange={(checked) => void window.otto.setPracticeSourceTicked(subject, s.url, checked)} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---- The files ----------------------------------------------------------------------------------------

/** What is true of one problem besides its place and its skills, as the note at its name. */
function problemNote(p: FileProblemView): string {
  const parts = [
    p.difficulty === null ? "" : `Difficulty ${p.difficulty} of 5.`,
    p.hasSolution ? "The file has its solution." : "The file has no solution for it, so the app writes one.",
    p.needsFigure ? (p.figureKept ? "Its figure is kept." : "Its figure could not be kept, so it is only a model for new problems.") : "",
  ];
  return parts.filter((part) => part !== "").join(" ");
}

/**
 * The course's files that hold problems: a row for each file, which expands onto the problems read from it, and the box that
 * leaves the file's problems out. The box is the file's use "Problems", so the course's Materials shows the same.
 */
function FileTable({ subject, files }: { subject: string; files: readonly PracticeFileView[] }) {
  return (
    <table className="plan-table grouped practice-files">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            File / Problem
          </th>
          <th scope="col" className="practice-col-where">
            Where
          </th>
          <th scope="col">Skills</th>
          <th scope="col" className="plan-col-tick">
            Use?
          </th>
        </tr>
      </thead>
      {files.map((f) => (
        <FileRows key={f.id} subject={subject} file={f} />
      ))}
    </table>
  );
}

function FileRows({ subject, file }: { subject: string; file: PracticeFileView }) {
  const [open, toggle] = useFold(pageKey(subject, "file", String(file.id)));
  // The read is handed to the main process and goes on in the background; the press and its failure are kept by the file (lasting.ts).
  const read = useWork(`read-again/${subject}/${file.id}`);
  const again = (): void => void read.run(() => window.otto.readPracticeFileAgain(subject, file.id));
  const count = file.problems.length;
  const name = (
    <>
      <span className="name">{file.name}</span>
      {file.status === "read" && <span className="plan-count">({count})</span>}
      {file.status === "failed" && <RowState tone="bad">Reading stopped</RowState>}
      {file.status === "read" && file.afterPlan && <RowState tone="due">Not in this plan</RowState>}
    </>
  );
  return (
    <tbody>
      <tr className={`plan-section-row${file.ticked ? "" : " is-dropped"}`}>
        <th scope="rowgroup" className="plan-name">
          {count > 0 ? (
            <RowButton open={open} onToggle={toggle}>
              {name}
            </RowButton>
          ) : (
            <span className="practice-file-name">{name}</span>
          )}
        </th>
        <td colSpan={2} className="plan-words-cell practice-file-state">
          {(file.status === "waiting" || file.status === "reading") && (
            <span className="mat-state">
              <span className="spinner" aria-hidden="true" />
              {file.status === "waiting" ? "Waiting to be read" : "Being read"}
            </span>
          )}
          {file.status === "failed" && (
            <>
              <span>{file.note ?? "Reading this file did not work out."}</span>
              <WorkButton className="quiet small" working={read.working} workingLabel="Starting…" tick={false} onClick={again}>
                Read again
              </WorkButton>
              {read.error !== null && <WorkError onRetry={again}>{read.error}</WorkError>}
            </>
          )}
          {file.status === "read" && file.note !== null && <span>{file.note}</span>}
        </td>
        <td className="plan-tick">{file.status === "read" && count > 0 && <TickBox checked={file.ticked} label={`Use the problems of ${file.name}`} onChange={(checked) => void window.otto.setPracticeFileTicked(subject, file.id, checked)} />}</td>
      </tr>
      {open &&
        file.problems.map((p) => (
          <tr key={p.key} className="plan-item-row">
            <th scope="row" className="plan-name">
              <HoverNote note={problemNote(p)} className="name">
                {p.title}
              </HoverNote>
            </th>
            <td className="plan-words-cell">{p.where}</td>
            <td className="plan-words-cell">{p.skills.join(", ")}</td>
            <td />
          </tr>
        ))}
    </tbody>
  );
}

// ---- The capstones ------------------------------------------------------------------------------------

/** The capstones the plan proposes, each with the box that keeps it; or, when the plan has none, the planner's reason and the button that asks for some. */
function Capstones({ subject, practice, yes }: { subject: string; practice: SubjectPracticeView; yes: PracticeYesView }) {
  // Ask for capstones is a call that goes on when the user leaves the page: the app keeps it, and why it failed, by the course (lasting.ts).
  const ask = useWork(`capstones-ask/${subject}`);
  const askForCapstones = (): void => void ask.run(() => window.otto.askForCapstones(subject));
  if (yes.capstones.length === 0) {
    return (
      <div className="plan-form">
        <p className="setup-none">This course has no capstones. {yes.noCapstones}</p>
        <div className="button-row">
          <WorkButton className="quiet" working={ask.working} workingLabel="Asking for capstones…" failed={ask.error !== null} disabled={practice.refining} onClick={askForCapstones}>
            Ask for capstones
          </WorkButton>
          <HelpTip label="About: capstones" tip="A capstone is a whole problem that uses several skills at once. It opens once you have mastered every skill it needs." />
        </div>
        {ask.error !== null && <WorkError onRetry={askForCapstones}>{ask.error}</WorkError>}
      </div>
    );
  }
  return (
    <table className="plan-table practice-capstones">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            <ColumnName name="Capstone" tip="A whole problem that uses several skills at once. It opens once you have mastered every skill it needs." />
          </th>
          <th scope="col">Skills it needs</th>
          <th scope="col">How it is practised</th>
          <th scope="col" className="plan-col-tick">
            Keep?
          </th>
        </tr>
      </thead>
      <tbody>
        {yes.capstones.map((c) => (
          <CapstoneRow key={c.key} subject={subject} capstone={c} />
        ))}
      </tbody>
    </table>
  );
}

function CapstoneRow({ subject, capstone: c }: { subject: string; capstone: CapstoneYesView }) {
  return (
    <tr className={`plan-pick-row${c.dropped ? " is-dropped" : ""}`}>
      <th scope="row" className="plan-name">
        <HoverNote note={c.why} className="name">
          {c.title}
        </HoverNote>
        {c.dropped && <RowState tone="bad">Dropped</RowState>}
      </th>
      <td className="plan-words-cell">{c.needs.join(", ")}</td>
      <td className="plan-words-cell">{c.way}</td>
      <td className="plan-tick">
        <TickBox checked={!c.dropped} label={`Keep ${c.title}`} onChange={(checked) => void window.otto.setCapstoneDropped(subject, c.key, !checked)} />
      </td>
    </tr>
  );
}
