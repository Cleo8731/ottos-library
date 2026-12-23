// The courses the user adds (M27, M28): one component for the first run and for the Library's
// "Create new course". The user types a name and picks how the course is made, then the course
// is listed with what the user wants from it, its exams and interviews, a place to drop its own files, and the
// question of what each whole book among them is for. The course's code (its note ids' prefix) is made from the name when it is
// added and never changes. The code calls a course a subject; the user only ever reads "course".
import { ChevronRight, Plus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { COURSE_KINDS, kindFields, kindOf, type CourseKind, type NewSubject, type SavedPage } from "../../shared/first-run.ts";
import type { InboxItem } from "../../shared/inbox.ts";
import { MATERIAL_ROLES, type MaterialRole } from "../../shared/materials.ts";
import { subjectCodeFor } from "../../shared/subject-codes.ts";
import { HelpTip } from "../HelpTip.tsx";
import { DropCounts, DropList } from "../inbox/DropList.tsx";
import { nameOfPath } from "../inbox/useInbox.ts";
import { RemoveAsk, useRemoveAsk } from "../RemoveAsk.tsx";
import { ICON } from "../icons.tsx";
import { useLastingIfNamed } from "../lasting.ts";
import { WAITING_FILES } from "./new-courses.ts";
import type { CoursePrepares } from "./course-prepares.ts";
import { CourseWants, WANTS_ABOUT } from "./CourseWants.tsx";
import { PreparesPart } from "./CoursePrepares.tsx";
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

/** Opens the form again under the courses listed: the page is called "Create new course", so the button says that this one is one more. */
const ADD_ANOTHER = "Add another course";

interface Props {
  subjects: NewSubject[];
  onChange: (next: NewSubject[]) => void;
  /** The pages already taken for each subject code. */
  saved: Record<string, SavedPage[]>;
  /** The files dropped this session, read together with `saved` (useSavedPages). */
  items: readonly InboxItem[];
  /** Subjects the learner already has (on Home): a new subject gets a code and a name of its own. */
  existing?: readonly { code: string; name: string }[];
  /** What the user prepares for in each course. */
  prepares: CoursePrepares;
  /** Prefix for a draft that can be left and reopened in the Library. */
  keep?: string;
  /** Whether the add form is open, for a page that hides its own buttons while a course is being added (the Library's Add a
   *  course). Left out, the editor keeps this itself. */
  adding?: boolean;
  onAddingChange?: (open: boolean) => void;
  /** Told whether the open form holds a name that is not added yet, for a page that sends the courses itself (the first run). */
  onTyped?: (typed: boolean) => void;
  /** With no course listed, the add form's Cancel calls this (the Library's page closes). Left out, the form has no Cancel
   *  then (the first run, where the form is one part of a longer page). */
  onCancel?: () => void;
}

export function SubjectsEditor({ subjects, onChange, saved, items, existing = [], prepares, keep, adding: shownAdding, onAddingChange, onTyped, onCancel }: Props) {
  const [ownAdding, setOwnAdding] = useState(subjects.length === 0);
  const adding = shownAdding ?? ownAdding;
  function setAdding(open: boolean): void {
    setOwnAdding(open);
    onAddingChange?.(open);
  }
  const [name, setName] = useLastingIfNamed(keep && `${keep}name`, "");
  const [kind, setKind] = useLastingIfNamed<CourseKind>(keep && `${keep}kind`, "taught");
  const [problem, setProblem] = useState<string | null>(null);
  const typed = adding && name.trim() !== "";
  useEffect(() => onTyped?.(typed), [onTyped, typed]);
  // A removed course's files and what was written for it must not turn up under a later course, even after a return.
  const [issued, setIssued] = useLastingIfNamed<string[]>(keep && `${keep}issued`, []);
  // Files the user gave to the course in the add form before it was added (new-courses.ts).
  const [waiting, setWaiting] = useLastingIfNamed<string[]>(keep && `${keep}${WAITING_FILES}`, []);
  const field = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const wasAdding = useRef(adding);
  const previousCount = useRef(subjects.length);
  useLayoutEffect(() => {
    if (adding && !wasAdding.current) field.current?.focus();
    if (!adding && wasAdding.current) {
      // A new course starts at its first question. Cancel goes back to the opener.
      const target = subjects.length > previousCount.current ? ".subject:last-of-type .course-wants" : ".add-button";
      editor.current?.querySelector<HTMLElement>(target)?.focus();
    }
    wasAdding.current = adding;
    previousCount.current = subjects.length;
  }, [adding, subjects.length]);

  function clearQuestion(): void {
    setName("");
    setKind("taught");
    setProblem(null);
    setWaiting([]);
    setAdding(false);
  }

  function add(): void {
    const trimmed = name.trim();
    if (trimmed === "") return;
    const same = [...existing, ...subjects].find((s) => s.name.trim().toLowerCase() === trimmed.toLowerCase());
    if (same !== undefined) {
      setProblem(`You already have a course called "${same.name}".`);
      field.current?.select();
      return;
    }
    const code = subjectCodeFor(trimmed, [...existing.map((s) => s.code), ...subjects.map((s) => s.code), ...issued]);
    setIssued([...issued, code]);
    onChange([...subjects, { code, name: trimmed, ...kindFields(kind) }]);
    if (waiting.length > 0) void window.otto.giveFiles(code, waiting);
    clearQuestion();
  }

  /** Removing the last course opens the add form again, so the form looks as it did before any course was added. */
  function remove(code: string): void {
    const rest = subjects.filter((o) => o.code !== code);
    onChange(rest);
    prepares.courseGone(code);
    if (rest.length === 0) setAdding(true);
  }

  /** Enter in the name box adds the subject instead of sending the whole form. */
  function onEnter(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    add();
  }

  return (
    <div className="subjects-editor" ref={editor}>
      {subjects.map((s) => (
        <SubjectCard key={s.code} subject={s} saved={saved[s.code] ?? []} items={items} prepares={prepares} keep={keep} onWants={(purpose) => onChange(subjects.map((o) => (o.code === s.code ? { ...o, purpose } : o)))} onRemove={() => remove(s.code)} />
      ))}
      {adding ? (
        // Not a form of its own: on the first run this sits inside the first-run form, and forms do not nest.
        <div className="subject-add" role="group" aria-label={subjects.length > 0 ? ADD_ANOTHER : "Create new course"}>
          <label className="field-label" htmlFor="subject-name">
            Course name
          </label>
          <input
            ref={field}
            id="subject-name"
            type="text"
            value={name}
            maxLength={60}
            autoComplete="off"
            aria-invalid={problem !== null}
            aria-describedby={problem === null ? undefined : "subject-name-problem"}
            onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }}
            onKeyDown={onEnter}
            placeholder="For example: Organic chemistry"
          />
          {problem !== null && <p id="subject-name-problem" className="problem" role="alert">{problem}</p>}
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
          {waiting.length > 0 && (
            <div className="subject-add-files" role="status">
              <p className="field-label">Files to add with this course</p>
              <ul>
                {waiting.map((path, index) => (
                  <li key={index} title={path}>
                    {nameOfPath(path)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="subject-add-actions action-row">
            {(subjects.length > 0 || onCancel) && (
              <button type="button" className="quiet" onClick={subjects.length > 0 ? clearQuestion : onCancel}>
                Cancel
              </button>
            )}
            <button type="button" className={onCancel ? "primary" : "quiet"} disabled={name.trim() === ""} onClick={add}>
              Add this course
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="quiet add-button" onClick={() => setAdding(true)}>
          <Plus {...ICON} size={16} aria-hidden="true" />
          {ADD_ANOTHER}
        </button>
      )}
    </div>
  );
}

/** The two answers to what a whole book is for, by the role each sets (MaterialRole). */
const ROLE_WORDS: Record<MaterialRole, string> = { teach: "Teach from it", gaps: "Extra reading" };

const BOOKS_ABOUT = "With Teach from it, the book sets what the course covers. With Extra reading, your other files set the scope and the book fills gaps.";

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
        <HelpTip label="About: textbooks" tip={BOOKS_ABOUT} place="above-start" />
      </h4>
      <ul className="book-roles">
        {books.map((book) => (
          <li key={book.id} className="book-role" role="radiogroup" aria-label={`What ${pageName(book)} is for`}>
            <span className="book-name" title={book.path ?? pageName(book)}>
              {pageName(book)}
            </span>
            <span className="book-choices">
              {MATERIAL_ROLES.map((role) => (
                <label key={role} className="tick-row">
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

/** One added subject: its name and kind, a way to remove it, what the user wants from it, its exams and interviews, and the drop area for its own files (needed for a course made from the user's pages, optional for a taught one). The files taken so far are listed in the drop list, folded; the whole books among them, beside other files, ask what each is for. */
function SubjectCard({ subject, saved, items, prepares, keep, onWants, onRemove }: { subject: NewSubject; saved: readonly SavedPage[]; items: readonly InboxItem[]; prepares: CoursePrepares; keep: string | undefined; onWants: (words: string) => void; onRemove: () => void }) {
  const books = booksToAsk(subject, saved);
  const [filesOpen, setFilesOpen] = useLastingIfNamed(keep && `${keep}files/${subject.code}`, false);
  const removal = useRemoveAsk();
  // A course with words, files or something to prepare for written for it asks before it goes; a bare name goes at once.
  const holdsWork =
    (subject.purpose ?? "").trim() !== "" ||
    saved.length > 0 ||
    items.some((i) => i.subject === subject.code) ||
    prepares.written.some((p) => p.course === subject.code) ||
    (prepares.words[subject.code] ?? "").trim() !== "";
  return (
    // A file dropped anywhere on the subject's block is this subject's, as one dropped on its area is (DropHost.tsx).
    <div className="subject" data-drop-course={subject.code}>
      <header>
        <h3>{subject.name}</h3>
        <span className="chip" title={KIND_INFO[kindOf(subject)].text}>
          {KIND_INFO[kindOf(subject)].title}
        </span>
        {!removal.asking && (
          <button ref={removal.opener} type="button" className="quiet small" onClick={holdsWork ? removal.ask : onRemove} aria-label={`Remove ${subject.name}`}>
            <X {...ICON} size={14} aria-hidden="true" />
            Remove
          </button>
        )}
      </header>
      {removal.asking && <RemoveAsk question="Remove this course and what you gave it?" onKeep={removal.keep} onRemove={onRemove} />}
      <div className="subject-wants">
        <h4 className="with-tip">
          <label htmlFor={`wants-${subject.code}`}>What do you want from this course?</label>
          <HelpTip label="About: what you want from this course" tip={WANTS_ABOUT} />
        </h4>
        <CourseWants id={`wants-${subject.code}`} words={subject.purpose ?? ""} onChange={onWants} />
      </div>
      <PreparesPart code={subject.code} prepares={prepares} />
      {subject.mode === "course" ? (
        <>
          <div className="subject-pages">
            <h4>Your pages</h4>
            <DropList subject={subject.code} items={items} scoped saved={saved} compact />
          </div>
          {books.length > 0 && <Textbooks subject={subject.code} books={books} />}
        </>
      ) : (
        <details className="subject-pages" open={filesOpen} onToggle={(e) => setFilesOpen(e.currentTarget.open)}>
          <summary className="fold-summary">
            <ChevronRight {...ICON} size={16} className="fold-chevron" />
            Add files of your own (optional)
            <DropCounts subject={subject.code} items={items} scoped saved={saved} />
          </summary>
          <p className="hint">Your files guide the plan without limiting what the course covers.</p>
          <DropList subject={subject.code} items={items} scoped saved={saved} compact inFold />
        </details>
      )}
    </div>
  );
}
