// What the course's extra reading added to its written notes (the user, 2026-12-23): one line for each, with the note, what it has now,
// and the file it came from. The app adds them without asking, and the user takes out any they do not want; one taken out can be put
// back. A note's name opens the note at the new passage, so it is read where it stands.
//
// Where an addition stands is said by its group. When all of them are in their notes there is nothing to tell apart, and no group is drawn.
import { useEffect, type ReactElement } from "react";
import type { MaterialAddition, MaterialsView } from "../../shared/materials.ts";
import { pointAt } from "../banner-target.ts";
import { FoldBody, useFold } from "../Fold.tsx";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { showLibraryPage } from "../library/library-state.ts";
import { openView } from "../nav.ts";
import { RowButton } from "../TableParts.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { useNarrow } from "./MaterialsPage.tsx";

const GROUPS: readonly { state: MaterialAddition["state"]; name: string; act: string }[] = [
  { state: "failed", name: "Could not be added", act: "Try again" },
  { state: "coming", name: "Being added", act: "Leave out" },
  { state: "added", name: "Added", act: "Take out" },
  { state: "struck", name: "Taken out", act: "Put back" },
];

export function AdditionsTab({ subject, view }: { subject: string; view: MaterialsView }): ReactElement {
  const narrow = useNarrow();
  const { additions } = view;
  const fresh = additions.some((a) => a.fresh);
  useEffect(() => {
    if (fresh) void window.otto.additionsSeen(subject);
  }, [fresh, subject]);
  const grouped = additions.some((a) => a.state !== "added");
  return (
    <div className="table-box">
      <table className={`plan-table materials-table is-additions${grouped ? " grouped" : ""}${narrow ? " is-narrow" : ""}`} data-destination="additions">
        <thead>
          <tr>
            <th scope="col" className="plan-col-name">
              Note
            </th>
            <th scope="col">What it adds</th>
            {!narrow && (
              <th scope="col" className="mat-col-from">
                From
              </th>
            )}
            <th scope="col" className="mat-col-menu">
              <span className="visually-hidden">Change</span>
            </th>
          </tr>
        </thead>
        {grouped ? (
          GROUPS.map((g) => {
            const held = additions.filter((a) => a.state === g.state);
            return held.length === 0 ? null : <Group key={g.state} subject={subject} group={g} held={held} narrow={narrow} />;
          })
        ) : (
          <tbody>
            {additions.map((a) => (
              <Row key={a.id} subject={subject} addition={a} act="Take out" narrow={narrow} />
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}

function Group({ subject, group, held, narrow }: { subject: string; group: (typeof GROUPS)[number]; held: readonly MaterialAddition[]; narrow: boolean }): ReactElement {
  const fold = `materials/${subject}/additions/${group.state}`;
  const [open, toggle] = useFold(fold, true);
  return (
    <tbody>
      <tr className="plan-section-row">
        <th scope="rowgroup" className="plan-name" colSpan={narrow ? 3 : 4}>
          <RowButton open={open} onToggle={toggle}>
            <span className="name">{group.name}</span>
            <span className="plan-count">({held.length})</span>
            {held.some((a) => a.writing) && <span className="spinner" role="img" aria-label="at work" />}
          </RowButton>
        </th>
      </tr>
      {open && (
        <FoldBody id={fold}>
          {held.map((a) => (
            <Row key={a.id} subject={subject} addition={a} act={group.act} narrow={narrow} inGroup />
          ))}
        </FoldBody>
      )}
    </tbody>
  );
}

/** Opens the note, at the new passage when it is in it. */
function openAt(addition: MaterialAddition): void {
  if (addition.claim !== null) pointAt(`note/${addition.noteId}`, "note", addition.claim);
  showLibraryPage({ kind: "note", id: addition.noteId });
  openView("library", "target");
}

function Row({ subject, addition: a, act, narrow, inGroup = false }: { subject: string; addition: MaterialAddition; act: string; narrow: boolean; inGroup?: boolean }): ReactElement {
  const change = useWork(`addition/${subject}/${a.id}`);
  const strikes = a.state === "added" || a.state === "coming";
  return (
    <tr className={`${inGroup ? "plan-item-row" : "mat-top-row"}${a.state === "struck" ? " is-unused" : ""}`}>
      <th scope="row" className="plan-name">
        <button type="button" className="link-button mat-note-link" onClick={() => openAt(a)}>
          {a.noteTitle}
        </button>
      </th>
      <td className="plan-words-cell">
        {/* The model's own sentence: it may name a piece of code or a formula. */}
        <LessonMarkdown inline text={a.words} />
        {a.problem !== null && <span className="mat-problem">{a.problem}</span>}
      </td>
      {!narrow && <td className="plan-words-cell mat-from">{a.files.join(", ")}</td>}
      <td className="mat-menu">
        <span className="mat-row-buttons">
          <WorkButton className="quiet small" working={change.working} workingLabel={`${act}…`} tick={false} aria-label={`${act}: ${a.noteTitle}`} onClick={() => void change.run(() => (strikes ? window.otto.strikeAddition(subject, a.id) : window.otto.addAgain(subject, a.id)))}>
            {act}
          </WorkButton>
        </span>
        {change.error !== null && <WorkError>{change.error}</WorkError>}
      </td>
    </tr>
  );
}
