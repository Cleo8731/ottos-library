// How a course is practised, as the user sets it (PD-12): the ways they can practise, their own words to the planner, the links
// they want used, and the course's files that hold problems. It is one part for every place that shows these settings, so they
// look the same wherever they are set: the Practice tab of a course plan's yes page (before the course's yes), the Settings tab
// of the Practice plan's yes page, and the course's Practice part (PracticeCard.tsx).
//
// Every change is saved as it is made. The Practice planner reads the settings when it plans, so what is set before the
// course's yes is in the first Practice plan.
//
// The part is a form: each of its parts is named by a label, as the fields of Refine are, with what needs explaining behind a
// "?". The links and the files are tables, drawn with the parts of a plan's table and of the course's Materials. Each "?" places
// its words against the window (FloatTip), since the form stands in boxes that clip and in a narrow window that scrolls.
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FloatTip } from "../HoverNote.tsx";
import { ICON } from "../icons.tsx";
import { useLibraryPage } from "../library/library-state.ts";
import { FileName, KindWords } from "../materials/MaterialsPage.tsx";
import { UsesMenu } from "../materials/UsesMenu.tsx";
import { ColumnName, RowState } from "../TableParts.tsx";
import { TickBox } from "../TickBox.tsx";
import { REFINE_MAX } from "../../shared/input-caps.ts";
import { mayRead, type MaterialFile, type MaterialsView } from "../../shared/materials.ts";
import type { LinkView, PracticeSettingsView } from "../../shared/practice.ts";
import "./practice.css";

/** The four ways of working the user can allow, each with the line that says what it is. */
const WAYS = [
  { key: "outsideSites", name: "Outside sites", tip: "You work on a practice site and tell the app how it went." },
  { key: "codeBox", name: "The code box", tip: "You write code in the app, and the app runs it against tests." },
  { key: "paper", name: "Paper with photos", tip: "You work on paper, then add a photo of the work." },
  { key: "microphone", name: "The microphone", tip: "You speak an answer instead of typing it." },
] as const;

interface Props {
  subject: string;
  settings: PracticeSettingsView;
  /** False where the page lists the course's files with problems itself (the Practice plan's yes page has a tab for them). */
  files?: boolean;
}

/** The whole of a course's Practice settings: the ways, the user's words, the links and the files. */
export function PracticeSetup({ subject, settings, files = true }: Props) {
  return (
    <div className="setup" data-design-rules>
      <section className="setup-part" aria-labelledby={`setup-ways-${subject}`}>
        <PartName id={`setup-ways-${subject}`} name="Ways to practise" />
        <ul className="setup-ways">
          {WAYS.map((w) => (
            <li key={w.key}>
              <label className="setup-way">
                <TickBox checked={settings[w.key]} label={w.name} onChange={(checked) => void window.otto.setPracticeSwitch(subject, w.key, checked)} />
                {w.name}
              </label>
              <FloatTip label={`About: ${w.name}`} tip={w.tip} />
            </li>
          ))}
        </ul>
        {settings.codeBoxProblem !== null && <p className="setup-note">{settings.codeBoxProblem}</p>}
      </section>
      <section className="setup-part">
        <Words subject={subject} saved={settings.words} />
      </section>
      <section className="setup-part" aria-labelledby={`setup-links-${subject}`}>
        <Links subject={subject} links={settings.links} />
      </section>
      {files && (
        <section className="setup-part" aria-labelledby={`setup-files-${subject}`}>
          <Files subject={subject} />
        </section>
      )}
    </div>
  );
}

/** A part's name: a label, with how many rows the part holds, the "?" that explains it, and a small button of its own. */
function PartName({ id, name, count, tip, children }: { id: string; name: string; count?: number | undefined; tip?: string; children?: ReactNode }) {
  return (
    <p className="setup-ask">
      <span className="field-label" id={id}>
        {name}
      </span>
      {count !== undefined && <span className="plan-count">({count})</span>}
      {tip !== undefined && <FloatTip label={`About: ${name}`} tip={tip} />}
      {children}
    </p>
  );
}

/**
 * The user's own words to the planner. They are saved a moment after the last key, when the box is left, and when the page is:
 * the yes that follows reads what the box holds, with no button to press first.
 */
function Words({ subject, saved }: { subject: string; saved: string }) {
  const [text, setText] = useState(saved);
  const [problem, setProblem] = useState<string | null>(null);
  const held = useRef(saved);
  const sent = useRef(saved);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useCallback((): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    if (held.current === sent.current) return;
    sent.current = held.current;
    void window.otto.setPracticeWords(subject, held.current).then((result) => setProblem(result.ok ? null : result.reason));
  }, [subject]);
  // Leaving the page saves what the box holds.
  useEffect(() => save, [save]);

  function change(value: string): void {
    setText(value);
    held.current = value;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(save, 600);
  }

  const id = `setup-words-${subject}`;
  return (
    <div className="setup-words">
      <p className="setup-ask">
        <label className="field-label" htmlFor={id}>
          How do you want to practise this course?
        </label>
      </p>
      <textarea id={id} rows={2} maxLength={REFINE_MAX} value={text} onChange={(e) => change(e.target.value)} onBlur={save} placeholder="For example: prefer my textbook's problems where they fit; vocabulary can be short exercises in the app" />
      {problem !== null && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** The links the user wants used, each with an optional line to the planner; the table's last row adds one. */
function Links({ subject, links }: { subject: string; links: readonly LinkView[] }) {
  const [url, setUrl] = useState("");
  const [line, setLine] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  async function add(): Promise<void> {
    const result = await window.otto.addPracticeLink(subject, url, line);
    if (result.ok) {
      setUrl("");
      setLine("");
      setProblem(null);
    } else setProblem(result.reason);
  }

  return (
    <>
      <PartName id={`setup-links-${subject}`} name="Links" count={links.length} tip="Practice sites and problem lists you want used. The app also looks for sites itself, unless your words say otherwise." />
      <div className="setup-table">
      <table className="plan-table setup-links">
        <thead>
          <tr>
            <th scope="col" className="plan-col-name">
              Link
            </th>
            <th scope="col">
              <ColumnName name="About it" tip={'A line that tells the planner more about the link, for example "I have a free account" or "only the free problems".'} />
            </th>
            <th scope="col" className="plan-col-tick">
              <span className="visually-hidden">Add or remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {links.map((l) => (
            <LinkRow key={l.id} subject={subject} link={l} />
          ))}
          <tr className="setup-add-row">
            <td className="plan-name">
              <input type="url" aria-label="A link to add" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && url.trim() !== "" && void add()} />
            </td>
            <td>
              <input type="text" aria-label="A line about the link to add" value={line} maxLength={REFINE_MAX} onChange={(e) => setLine(e.target.value)} onKeyDown={(e) => e.key === "Enter" && url.trim() !== "" && void add()} />
            </td>
            <td className="plan-tick">
              <button type="button" className="quiet small" disabled={url.trim() === ""} onClick={() => void add()}>
                Add
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      </div>
      {problem !== null && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

function LinkRow({ subject, link }: { subject: string; link: LinkView }) {
  const [line, setLine] = useState(link.line);
  const [problem, setProblem] = useState<string | null>(null);
  async function save(): Promise<void> {
    if (line === link.line) return;
    const result = await window.otto.setPracticeLinkLine(subject, link.id, line);
    setProblem(result.ok ? null : result.reason);
  }
  return (
    <tr>
      <th scope="row" className="plan-name">
        <a href={link.url} target="_blank" rel="noreferrer" className="name">
          {link.url}
        </a>
        {link.canRead === "no" && <RowState tone="due">The app cannot read it</RowState>}
        {problem !== null && <span className="problem"> {problem}</span>}
      </th>
      <td>
        <input type="text" aria-label={`A line about ${link.url}`} value={line} maxLength={REFINE_MAX} onChange={(e) => setLine(e.target.value)} onBlur={() => void save()} />
      </td>
      <td className="plan-tick">
        <button type="button" className="setup-remove" aria-label={`Remove ${link.url}`} title="Remove" onClick={() => void window.otto.removePracticeLink(subject, link.id)}>
          <X {...ICON} size={16} />
        </button>
      </td>
    </tr>
  );
}

/** Whether a file of the course serves Practice: it holds problems, their solutions or a marking guide, or a problem needs it. */
function servesPractice(file: MaterialFile): boolean {
  return file.replacedBy === null && (mayRead(file.uses, "problems") || file.uses.includes("needed"));
}

/**
 * The course's files that serve Practice, as the course's Materials lists them: each one's name, what it is, and what it is
 * used for, with the same menu that corrects a file's uses there. A file is given to the course on its Materials.
 */
function Files({ subject }: { subject: string }) {
  const [view, setView] = useState<MaterialsView | null>(null);
  const [, setPage] = useLibraryPage();
  useEffect(() => {
    let current = true;
    const load = (): void => void window.otto.getMaterials(subject).then((next) => current && setView(next));
    load();
    const stop = window.otto.onMaterialsChanged(load);
    return () => {
      current = false;
      stop();
    };
  }, [subject]);
  const files = (view?.files ?? []).filter(servesPractice);
  return (
    <>
      <PartName
        id={`setup-files-${subject}`}
        name="Files with problems"
        count={view === null ? undefined : files.length}
        tip="The files of this course that hold problems, their solutions or a marking guide, and the files a problem needs. Practice reads them for problems once the course is confirmed."
      >
        <button type="button" className="quiet small" onClick={() => setPage({ kind: "course", code: subject, what: "materials" })}>
          Add files
        </button>
      </PartName>
      {view !== null && files.length === 0 && <p className="setup-none">No file of this course holds problems.</p>}
      {files.length > 0 && (
        <div className="setup-table">
        <table className="plan-table materials-table setup-files">
          <thead>
            <tr>
              <th scope="col" className="plan-col-name">
                File
              </th>
              <th scope="col">What it is</th>
              <th scope="col" className="mat-col-uses">
                Used for
              </th>
            </tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.id}>
                <th scope="row" className="plan-name">
                  <FileName name={f.name} path={f.path} />
                </th>
                <td className="plan-words-cell">
                  <KindWords kind={f.kind} />
                </td>
                <td className="mat-uses">
                  <UsesMenu subject={subject} file={f} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </>
  );
}
