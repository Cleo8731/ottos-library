// The courses the user adds (M27, M28): one component for the first run and for the Library's
// "Create new course". The user types a name and picks how the course is made, then the course
// is listed with a place to drop its own files, and with the question of what each whole book
// among them is for. The course's code (its note ids' prefix) is made from the name when it is
// added and never changes. The code calls a course a subject; the user only ever reads "course".
import { ChevronRight, Plus, X } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { COURSE_KINDS, kindFields, kindOf, type CourseKind, type NewSubject, type SavedPage } from "../../shared/first-run.ts";
import type { InboxItem } from "../../shared/inbox.ts";
import { MATERIAL_ROLES, type MaterialRole } from "../../shared/materials.ts";
import { subjectCodeFor } from "../../shared/subject-codes.ts";
import { HelpTip } from "../HelpTip.tsx";
import { DropList } from "../inbox/DropList.tsx";
import { ICON } from "../icons.tsx";
import { pickerHasContent, SubjectGoalPicker, type GoalPicker } from "./SubjectGoalPicker.tsx";
import { booksToAsk, pageName } from "./useSubjectPages.ts";
import "./subjects.css";

/** What each kind of course is called, and what it means, in plain words (M27). */
export const KIND_INFO: Record<CourseKind, { title: string; text: string }> = {
  taught: { title: "Taught", text: "The app plans and teaches the course, from the web and from any files you give it." },
  course: { title: "Taught from your material", text: "The course is made from pages you gathered, such as a book or notes, and the app teaches it with lessons." },
  class: {
    title: "Learned in class",
    text: "The course is made from your class's pages, such as lecture slides, and your class teaches it: no lessons unless you ask, and each idea goes to Review and Practice as soon as its note is written.",
  },
};

interface Props {
  subjects: NewSubject[];
  onChange: (next: NewSubject[]) => void;
  /** The pages already taken for each subject code. */
  saved: Record<string, SavedPage[]>;
  /** The files dropped this session, read together with `saved` (useSavedPages). */
  items: readonly InboxItem[];
  /** Subjects the learner already has (on Home): a new subject gets a code and a name of its own. */
  existing?: readonly { code: string; name: string }[];
  /** The goals each subject can serve (RD-53). Left out, no goal is asked about. */
  goals?: GoalPicker | undefined;
  /** Whether the add form is open, for a page that hides its own buttons while a course is being added (the Library's Add a
   *  course). Left out, the editor keeps this itself. */
  adding?: boolean;
  onAddingChange?: (open: boolean) => void;
  /** With no course listed, the add form's Cancel calls this (the Library's page closes). Left out, the form has no Cancel
   *  then (the first run, where the form is one part of a longer page). */
  onCancel?: () => void;
}

export function SubjectsEditor({ subjects, onChange, saved, items, existing = [], goals, adding: shownAdding, onAddingChange, onCancel }: Props) {
  const [ownAdding, setOwnAdding] = useState(subjects.length === 0);
  const adding = shownAdding ?? ownAdding;
  function setAdding(open: boolean): void {
    setOwnAdding(open);
    onAddingChange?.(open);
  }
  const [name, setName] = useState("");
  const [kind, setKind] = useState<CourseKind>("taught");
  const [problem, setProblem] = useState<string | null>(null);
  // Every code handed out on this screen stays used, so a removed subject's pages never show up under a new one.
  const issued = useRef(new Set<string>());

  function add(): void {
    const trimmed = name.trim();
    if (trimmed === "") return setProblem("Type the course's name first.");
    if ([...existing, ...subjects].some((s) => s.name.trim().toLowerCase() === trimmed.toLowerCase())) return setProblem(`You already have a course called "${trimmed}".`);
    const code = subjectCodeFor(trimmed, [...existing.map((s) => s.code), ...subjects.map((s) => s.code), ...issued.current]);
    issued.current.add(code);
    onChange([...subjects, { code, name: trimmed, ...kindFields(kind) }]);
    setName("");
    setKind("taught");
    setProblem(null);
    setAdding(false);
  }

  /** Removing the last course opens the add form again, so the form looks as it did before any course was added. */
  function remove(code: string): void {
    const rest = subjects.filter((o) => o.code !== code);
    onChange(rest);
    if (rest.length === 0) setAdding(true);
  }

  /** Enter in the name box adds the subject instead of sending the whole form. */
  function onEnter(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key !== "Enter") return;
    event.preventDefault();
    add();
  }

  return (
    <div className="subjects-editor">
      {subjects.map((s) => (
        <SubjectCard key={s.code} subject={s} saved={saved[s.code] ?? []} items={items} goals={goals} onRemove={() => remove(s.code)} />
      ))}
      {adding ? (
        // Not a form of its own: on the first run this sits inside the first-run form, and forms do not nest.
        <div className="subject-add" role="group" aria-label="Create new course">
          <label className="field-label" htmlFor="subject-name">
            Course name
          </label>
          <input id="subject-name" type="text" value={name} maxLength={60} autoComplete="off" onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }} onKeyDown={onEnter} placeholder="For example: Organic chemistry" />
          <div className="mode-choice" role="radiogroup" aria-label="How the course is made">
            {COURSE_KINDS.map((k) => (
              <label key={k} className={`mode-option${kind === k ? " chosen" : ""}`}>
                <input type="radio" name="subject-mode" value={k} checked={kind === k} onChange={() => setKind(k)} />
                <span>
                  <b>{KIND_INFO[k].title}</b>
                  <span className="muted">{KIND_INFO[k].text}</span>
                </span>
              </label>
            ))}
          </div>
          {problem !== null && (
            <p className="problem" role="alert">
              {problem}
            </p>
          )}
          <div className="subject-add-actions button-row">
            <button type="button" className="primary" onClick={add}>
              Add this course
            </button>
            {subjects.length > 0 ? (
              <button type="button" className="quiet" onClick={() => setAdding(false)}>
                Cancel
              </button>
            ) : (
              onCancel !== undefined && (
                <button type="button" className="quiet" onClick={onCancel}>
                  Cancel
                </button>
              )
            )}
          </div>
        </div>
      ) : (
        <button type="button" className="quiet add-button" onClick={() => setAdding(true)}>
          <Plus {...ICON} size={16} aria-hidden="true" />
          Create new course
        </button>
      )}
    </div>
  );
}

/** The two answers to what a whole book is for, by the role each sets (MaterialRole). */
const ROLE_WORDS: Record<MaterialRole, string> = { teach: "Teach from it", gaps: "Extra reading" };

const BOOKS_ABOUT = "Teach from it: the book sets what the course covers. Extra reading: the course is planned from your other files, and the book only fills what they leave out.";

/**
 * What each whole book beside the course's other files is for: one row a book, its name and its two answers. The answer is saved
 * with the file at once, so it is there when the learner comes back. The radio buttons are left to the browser (defaultChecked),
 * so a press shows at once; the saved answer sets them whenever the row is drawn anew.
 */
function Textbooks({ subject, books }: { subject: string; books: readonly SavedPage[] }) {
  const [problem, setProblem] = useState<string | null>(null);
  async function choose(page: SavedPage, role: MaterialRole): Promise<void> {
    const result = await window.otto.setBookRole(subject, page.id, role);
    setProblem(result.ok ? null : result.reason);
  }
  return (
    <div className="subject-books">
      <h4 className="with-tip">
        Textbooks
        <HelpTip label="About: textbooks" tip={BOOKS_ABOUT} />
      </h4>
      <ul className="book-roles">
        {books.map((book) => (
          <li key={book.id} className="book-role" role="radiogroup" aria-label={`What ${pageName(book)} is for`}>
            <span className="book-name" title={book.path ?? pageName(book)}>
              {pageName(book)}
            </span>
            <span className="book-choices">
              {MATERIAL_ROLES.map((role) => (
                <label key={role} className="goal-tick">
                  <input type="radio" name={`book-${subject}-${book.id}`} value={role} defaultChecked={book.role === role} onChange={() => void choose(book, role)} />
                  {ROLE_WORDS[role]}
                </label>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {problem !== null && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** One added subject: its name and kind, a way to remove it, and the drop area for its own files (needed for a course made from the user's pages, optional for a taught one). The files taken so far are listed in the drop list, folded; the whole books among them, beside other files, ask what each is for. */
function SubjectCard({ subject, saved, items, goals, onRemove }: { subject: NewSubject; saved: readonly SavedPage[]; items: readonly InboxItem[]; goals: GoalPicker | undefined; onRemove: () => void }) {
  const books = booksToAsk(subject, saved);
  return (
    // A file dropped anywhere on the subject's block is this subject's, as one dropped on its area is (DropHost.tsx).
    <div className="subject" data-drop-course={subject.code}>
      <header>
        <h3>{subject.name}</h3>
        <span className="chip" title={KIND_INFO[kindOf(subject)].text}>
          {KIND_INFO[kindOf(subject)].title}
        </span>
        <button type="button" className="quiet small" onClick={onRemove} aria-label={`Remove ${subject.name}`}>
          <X {...ICON} size={14} aria-hidden="true" />
          Remove
        </button>
      </header>
      {pickerHasContent(goals) && <SubjectGoalPicker code={subject.code} picker={goals} />}
      {subject.mode === "course" ? (
        <>
          <div className="subject-pages">
            <h4>Your pages for {subject.name}</h4>
            <DropList subject={subject.code} items={items} scoped saved={saved} compact />
          </div>
          {books.length > 0 && <Textbooks subject={subject.code} books={books} />}
        </>
      ) : (
        <details className="subject-pages">
          <summary className="fold-summary">
            <ChevronRight {...ICON} size={16} className="fold-chevron" />
            Add files of your own (optional)
            {saved.length > 0 && <span className="drop-count">{saved.length === 1 ? "1 file" : `${saved.length} files`}</span>}
          </summary>
          <p className="hint">The app reads your files before it searches the web. They do not limit the course: it still plans the whole of {subject.name}.</p>
          <DropList subject={subject.code} items={items} scoped saved={saved} compact />
        </details>
      )}
    </div>
  );
}
