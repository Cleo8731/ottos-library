// How a course is practised, as the user sets it (PD-12): the ways they can practise, their own words to the planner, the links
// they want used, and the course's files that hold problems. It is one part for every place that shows these settings, so they
// look the same wherever they are set: the Practice tab of a course plan's yes page (before the course's yes), the Settings tab
// of the Practice plan's yes page, and the course's Practice part (PracticeCard.tsx).
//
// On the yes pages every change is saved as it is made, since the yes reads them. In the Practice settings window a change waits
// for Apply (applying.tsx), Add and Remove in the links' table too, and the window asks before it closes with one not applied. The
// Practice planner reads the settings when it plans, so what is set before the course's yes is in the first Practice plan. A file's
// uses are set in the menu Materials has, with its own Save.
//
// The part is a form: each of its parts is named by a label, as the fields of Refine are, with what needs explaining behind a
// "?". The links and the files are tables, drawn with the parts of a plan's table and of the course's Materials. Each "?" places
// its words against the window (FloatTip), since the form stands in boxes that clip and in a narrow window that scrolls.
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useApplyScope, useDraft, useDrafts } from "../applying.tsx";
import { FloatTip } from "../HoverNote.tsx";
import { useLasting } from "../lasting.ts";
import { ICON } from "../icons.tsx";
import { useCourseLink } from "../courses/course-links.ts";
import { FileName } from "../materials/MaterialsPage.tsx";
import { UsesCells, UsesHeads, UsesRefusal, UsesTable } from "../materials/UsesTable.tsx";
import { ColumnName, RowState } from "../TableParts.tsx";
import { TickBox } from "../TickBox.tsx";
import { REFINE_MAX } from "../../shared/input-caps.ts";
import { mayRead, type MaterialFile, type MaterialsView, type MaterialUse } from "../../shared/materials.ts";
import { linkProblem, type LinkView, type PracticeSettingsView } from "../../shared/practice.ts";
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
  /** The course's name, which a change waiting for Apply is called by in the question about leaving. */
  courseName?: string;
}

type Way = (typeof WAYS)[number]["key"];

/** The whole of a course's Practice settings: the ways, the user's words, the links and the files. */
export function PracticeSetup({ subject, settings, files = true, courseName }: Props) {
  const of = courseName === undefined ? "" : ` (${courseName})`;
  const scope = useApplyScope();
  const ways = useDrafts<boolean>(`practice/${subject}/way`, (key) => settings[key as Way], {
    name: (key) => `Ways to practise: ${WAYS.find((w) => w.key === key)?.name ?? key}${of}`,
    save: (on, key) => window.otto.setPracticeSwitch(subject, key as Way, on),
  });
  return (
    <div className="setup" data-design-rules>
      <section className="setup-part" aria-labelledby={`setup-ways-${subject}`}>
        <PartName id={`setup-ways-${subject}`} name="Ways to practise" />
        <ul className="setup-ways">
          {WAYS.map((w) => (
            <li key={w.key}>
              <label className="setup-way">
                <TickBox checked={ways.value(w.key)} label={w.name} onChange={(checked) => ways.set(w.key, checked)} />
                {w.name}
              </label>
              <FloatTip label={`About: ${w.name}`} tip={w.tip} />
            </li>
          ))}
        </ul>
        {ways.value("codeBox") && settings.codeBoxProblem !== null && <p className="setup-note">{settings.codeBoxProblem}</p>}
      </section>
      <section className="setup-part">{scope === null ? <Words subject={subject} saved={settings.words} /> : <DraftWords subject={subject} saved={settings.words} of={of} />}</section>
      <section className="setup-part" aria-labelledby={`setup-links-${subject}`}>
        {scope === null ? <Links subject={subject} links={settings.links} /> : <DraftLinks subject={subject} links={settings.links} of={of} />}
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

  return <WordsBox subject={subject} text={text} onChange={change} onBlur={save} problem={problem} />;
}

/** The words in the Practice settings window, where they wait for Apply. */
function DraftWords({ subject, saved, of }: { subject: string; saved: string; of: string }) {
  const [text, setText] = useDraft(`practice/${subject}/words`, saved, {
    name: `How you want to practise${of}`,
    save: async (words) => {
      const result = await window.otto.setPracticeWords(subject, words);
      return result.ok ? null : result.reason;
    },
  });
  return <WordsBox subject={subject} text={text} onChange={setText} problem={null} />;
}

/** The box for the words, with its label and what a save answered. */
function WordsBox({ subject, text, onChange, onBlur, problem }: { subject: string; text: string; onChange: (text: string) => void; onBlur?: () => void; problem: string | null }) {
  const id = `setup-words-${subject}`;
  return (
    <div className="setup-words">
      <p className="setup-ask">
        <label className="field-label" htmlFor={id}>
          How do you want to practise this course?
        </label>
      </p>
      <textarea id={id} rows={2} maxLength={REFINE_MAX} value={text} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} placeholder="For example, use problems from my textbook when possible." />
      {problem !== null && <p className="problem" role="alert">{problem}</p>}
    </div>
  );
}

/** The links in the Practice settings window as they would be after Apply: those removed, the new lines, and those added. */
interface LinksWanted {
  removed: readonly number[];
  lines: Readonly<Record<number, string>>;
  added: readonly { url: string; line: string }[];
}

const NO_LINK_CHANGE: LinksWanted = { removed: [], lines: {}, added: [] };

/** True when the links would be as they are saved. */
const noLinkChange = (w: LinksWanted, links: readonly LinkView[]): boolean =>
  w.removed.length === 0 && w.added.length === 0 && Object.entries(w.lines).every(([id, line]) => links.find((l) => l.id === Number(id))?.line === line);

/** Saves the links as wanted: the removals, then the lines, then the new links, each refusal said in the user's words. */
async function saveLinks(subject: string, wanted: LinksWanted): Promise<string | null> {
  for (const id of wanted.removed) await window.otto.removePracticeLink(subject, id);
  for (const [id, line] of Object.entries(wanted.lines)) {
    if (wanted.removed.includes(Number(id))) continue;
    const result = await window.otto.setPracticeLinkLine(subject, Number(id), line);
    if (!result.ok) return result.reason;
  }
  for (const link of wanted.added) {
    const result = await window.otto.addPracticeLink(subject, link.url, link.line);
    if (!result.ok) return `${link.url}: ${result.reason}`;
  }
  return null;
}

/**
 * The links in the Practice settings window: the same table, where Add, Remove and a changed line wait for Apply. A link not yet
 * applied is a row of its own at the table's end, with the Added tag.
 */
function DraftLinks({ subject, links, of }: { subject: string; links: readonly LinkView[]; of: string }) {
  const [wanted, setWanted] = useDraft<LinksWanted>(`practice/${subject}/links`, NO_LINK_CHANGE, {
    name: `Links${of}`,
    same: (a) => noLinkChange(a, links),
    save: (w) => saveLinks(subject, w),
  });
  const kept = links.filter((l) => !wanted.removed.includes(l.id));
  const listed = [...kept.map((l) => l.url), ...wanted.added.map((a) => a.url)];

  function add(url: string, line: string): string | null {
    const refused = linkProblem(url, listed);
    if (refused !== null) return refused;
    setWanted({ ...wanted, added: [...wanted.added, { url: url.trim(), line }] });
    return null;
  }

  return (
    <>
      <PartName id={`setup-links-${subject}`} name="Links" count={listed.length} tip="Practice sites and problem lists you want used. The app also looks for sites itself, unless your words say otherwise." />
      <div className="setup-table">
        <table className="plan-table setup-links">
          <LinksHead />
          <tbody>
            {kept.map((l) => (
              <LinkRowView
                key={l.id}
                link={l}
                line={wanted.lines[l.id] ?? l.line}
                onLine={(next) => setWanted({ ...wanted, lines: { ...wanted.lines, [l.id]: next } })}
                onRemove={() => setWanted({ ...wanted, removed: [...wanted.removed, l.id] })}
              />
            ))}
            {wanted.added.map((a, i) => (
              <LinkRowView
                key={`added/${a.url}`}
                link={{ url: a.url, canRead: "unknown" }}
                added
                line={a.line}
                onLine={(next) => setWanted({ ...wanted, added: wanted.added.map((x, j) => (j === i ? { ...x, line: next } : x)) })}
                onRemove={() => setWanted({ ...wanted, added: wanted.added.filter((_, j) => j !== i) })}
              />
            ))}
            <AddRow subject={subject} onAdd={add} />
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The links' table head: the link, the line about it, and the column of Add and Remove. */
function LinksHead() {
  return (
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
  );
}

/** The two fields stay together when changing course or leaving a plan before Add. */
function AddRow({ subject, onAdd }: { subject: string; onAdd: (url: string, line: string) => string | null | Promise<string | null> }) {
  const [draft, setDraft] = useLasting(`practice/new-link/${subject}`, { url: "", line: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const error = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (problem) error.current?.scrollIntoView({ block: "nearest" });
  }, [problem]);

  const disabled = adding || !draft.url.trim();
  async function add(): Promise<void> {
    if (disabled) return;
    setAdding(true);
    try {
      const refused = await onAdd(draft.url, draft.line);
      setProblem(refused);
      if (refused === null) setDraft((current) => current === draft ? { url: "", line: "" } : current);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(false);
    }
  }
  return (
    <>
      <tr className="setup-add-row" onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLInputElement && !e.nativeEvent.isComposing) {
          e.preventDefault();
          void add();
        }
      }}>
        <td className="plan-name">
          <input
            type="url"
            aria-label="A link to add"
            value={draft.url}
            placeholder="https://"
            aria-invalid={problem !== null}
            onChange={(e) => {
              setProblem(null);
              setDraft({ ...draft, url: e.target.value });
            }}
          />
        </td>
        <td>
          <input type="text" aria-label="A line about the link to add" value={draft.line} maxLength={REFINE_MAX} onChange={(e) => setDraft({ ...draft, line: e.target.value })} />
        </td>
        <td className="plan-tick">
          <button type="button" className="quiet small" disabled={disabled} onClick={() => void add()}>Add</button>
        </td>
      </tr>
      {problem !== null && (
        <tr ref={error}>
          <td colSpan={3}><span className="problem" role="alert">{problem}</span></td>
        </tr>
      )}
    </>
  );
}

/** One link's row: the address, the line about it, and Remove. */
function LinkRowView({ link, line, added = false, onLine, onBlur, onRemove, problem = null }: { link: Pick<LinkView, "url" | "canRead">; line: string; added?: boolean; onLine: (line: string) => void; onBlur?: () => void; onRemove: () => void; problem?: string | null }) {
  return (
    <tr>
      <th scope="row" className="plan-name">
        <a href={link.url} target="_blank" rel="noreferrer" className="name">
          {link.url}
        </a>
        {added && <RowState tone="changed">Added</RowState>}
        {link.canRead === "no" && <RowState tone="due">The app cannot read it</RowState>}
        {problem !== null && <span className="problem"> {problem}</span>}
      </th>
      <td>
        <input type="text" aria-label={`A line about ${link.url}`} value={line} maxLength={REFINE_MAX} onChange={(e) => onLine(e.target.value)} onBlur={onBlur} />
      </td>
      <td className="plan-tick">
        <button type="button" className="setup-remove" aria-label={`Remove ${link.url}`} title="Remove" onClick={onRemove}>
          <X {...ICON} size={16} />
        </button>
      </td>
    </tr>
  );
}

/** The links the user wants used, each with an optional line to the planner; the table's last row adds one. */
function Links({ subject, links }: { subject: string; links: readonly LinkView[] }) {
  async function add(url: string, line: string): Promise<string | null> {
    const result = await window.otto.addPracticeLink(subject, url, line);
    return result.ok ? null : result.reason;
  }

  return (
    <>
      <PartName id={`setup-links-${subject}`} name="Links" count={links.length} tip="Practice sites and problem lists you want used. The app also looks for sites itself, unless your words say otherwise." />
      <div className="setup-table">
        <table className="plan-table setup-links">
          <LinksHead />
          <tbody>
            {links.map((l) => (
              <LinkRow key={l.id} subject={subject} link={l} />
            ))}
            <AddRow subject={subject} onAdd={add} />
          </tbody>
        </table>
      </div>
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
  return <LinkRowView link={link} line={line} onLine={setLine} onBlur={() => void save()} onRemove={() => void window.otto.removePracticeLink(subject, link.id)} problem={problem} />;
}

/** Whether a file of the course serves Practice: it holds problems, their solutions or a marking guide, or a problem needs it. */
function servesPractice(file: MaterialFile): boolean {
  return file.replacedBy === null && (mayRead(file.uses, "problems") || file.uses.includes("needed"));
}

/** The uses Practice has to do with: the columns of its table. */
const PRACTICE_USES: readonly MaterialUse[] = ["problems", "solutions", "needed", "marking"];

/**
 * The course's files that serve Practice, as the course's Materials lists them: each one's name, and a box for each use Practice has
 * to do with. A file whose last box is unticked stays in the list while the list is open, so a slip can be put right. A file is given to
 * the course on its Materials.
 */
function Files({ subject }: { subject: string }) {
  const [view, setView] = useState<MaterialsView | null>(null);
  const open = useCourseLink(subject);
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
  const serving = (view?.files ?? []).filter(servesPractice);
  const listed = useRef(new Set<string>());
  for (const f of serving) listed.current.add(f.id);
  const files = (view?.files ?? []).filter((f) => f.replacedBy === null && listed.current.has(f.id));
  return (
    <>
      <PartName
        id={`setup-files-${subject}`}
        name="Files with problems"
        count={view === null ? undefined : serving.length}
        tip="The files of this course that hold problems, their solutions or a marking guide, and the files a problem needs. Practice reads them for problems once the course is confirmed."
      >
        <button type="button" className="quiet small" onClick={() => open("materials", "files")}>
          Add files
        </button>
      </PartName>
      {view !== null && files.length === 0 && <p className="setup-none">No file of this course holds problems.</p>}
      {files.length > 0 && (
        <div className="setup-table">
          <UsesTable subject={subject} files={files} columns={PRACTICE_USES}>
            <thead>
              <tr>
                <th scope="col" className="plan-col-name">
                  File
                </th>
                <UsesHeads />
              </tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.id} data-tick-row={f.id}>
                  <th scope="row" className="plan-name">
                    <FileName name={f.name} path={f.path} kind={f.kind} />
                    <UsesRefusal file={f} />
                  </th>
                  <UsesCells file={f} />
                </tr>
              ))}
            </tbody>
          </UsesTable>
        </div>
      )}
    </>
  );
}
