// The course's own files before anything is planned from them (the user, 2026-12-23): the app has said what each file is used for, and
// the user changes what is wrong in the tick boxes and starts the plan with one button. The files stand in the order of their names, so a
// class's homework is one block that a single drag can paint (the user, 2026-12-24). The same page is shown for files added to a course
// later, with only those files on it.
//
// What each file is used for is the course's Materials (useMaterials.ts), so a change here is a change there.
import type { ReactElement } from "react";
import type { PlanPart } from "../../shared/courses.ts";
import { MATERIAL_USES, type MaterialFile, type MaterialsView } from "../../shared/materials.ts";
import { CopyAsks, FileMenu, FileName, FileState, needsSorting } from "../materials/MaterialsPage.tsx";
import { UsesCells, UsesHeads, UsesRefusal, UsesTable } from "../materials/UsesTable.tsx";
import { useMaterials } from "../materials/useMaterials.ts";
import { TabsBox } from "../TabsBox.tsx";
import { useStart } from "../started.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { FailedBox } from "./FailedBox.tsx";
import "../materials/materials.css";

/** The files by where they sat and what they are called, with "week 2" before "week 10". */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const inOrder = (files: readonly MaterialFile[]): MaterialFile[] => [...files].sort((a, b) => byName.compare(a.path ?? a.name, b.path ?? b.name));

interface Props {
  subject: string;
  part?: PlanPart;
  /** The files to show, by id: the ones that came later. Left out, every file of the course. */
  only?: readonly string[] | undefined;
  /** The course is made from the user's files, so it needs one to teach from. */
  fromFiles: boolean;
}

export function FilesStep({ subject, part = "course", only, fromFiles }: Props): ReactElement {
  const view = useMaterials(subject);
  return view === null ? <p className="working">Loading the files…</p> : <FilesStepView subject={subject} part={part} view={view} only={only} fromFiles={fromFiles} />;
}

/** The page as drawn for one reading of the course's materials. */
export function FilesStepView({ subject, part = "course", view, only, fromFiles }: Props & { view: MaterialsView }): ReactElement {
  const start = useStart(`plan-files/${subject}/${part}`);
  const again = useWork(`sort-again/${subject}`);
  const files = inOrder(view.files.filter((f) => f.replacedBy === null && (only === undefined || only.includes(f.id))));
  // The first sorting has nothing to show yet.
  if (view.sorting && files.every((f) => f.sortedBy === null)) {
    return (
      <p className="working learn-spinner" role="status">
        <span className="spinner" aria-hidden="true" />
        The app is sorting your files by what each is for. This takes a few minutes.
      </p>
    );
  }
  const copies = files.filter((f) => f.copyOf !== null);
  const teaches = files.some((f) => f.uses.includes("teach"));
  const reading = files.some((f) => f.uses.includes("gaps"));
  const waits = view.taking.length > 0 ? "Your files are still being read." : view.sorting ? "Your files are still being sorted." : null;
  // Files that came later are read for new ideas, or for what extra reading adds to the notes. With neither the page only closes.
  const nothing = part === "more" && !teaches && !reading;
  const gate = waits ?? (part === "course" && fromFiles && !teaches ? "At least one file must be one to teach from." : null);
  return (
    <div className="plan">
      {view.sortProblem !== null && !view.sorting && (
        <FailedBox target="sort" title="Files could not be sorted" reason={view.sortProblem}>
          <WorkButton className="quiet" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.sortMaterials(subject))}>
            Try again
          </WorkButton>
          {again.error !== null && <WorkError>{again.error}</WorkError>}
        </FailedBox>
      )}
      {copies.length > 0 && (
        <div className="banners materials-asks" data-design-rules>
          <CopyAsks subject={subject} copies={copies} />
        </div>
      )}
      <TabsBox
        hasTabs={false}
        tabs={[{ id: "files", label: "Files", body: <FilesTable subject={subject} files={files} /> }]}
        shown="files"
        onShow={() => undefined}
        label="Files by what each is used for"
        place={`files/${subject}/${part}`}
      />
      <div className="plan-end bottom-bar" data-design-rules>
        <footer className="plan-foot action-row">
          {gate !== null && (
            <p className="gate row-start" role="status">
              {gate}
            </p>
          )}
          {/* Files left unsorted by a sorting that was cut short: the plan would sort them itself, with no look at the result. */}
          {view.sortProblem === null && !view.sorting && files.some(needsSorting) && (
            <WorkButton className="quiet" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.sortMaterials(subject))}>
              Sort the files
            </WorkButton>
          )}
          {part === "course" && view.sortProblem === null && !view.sorting && !files.some(needsSorting) && files.some((f) => f.sortedBy === "app") && (
            <WorkButton className="quiet" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.sortMaterialsAgain(subject))}>
              Sort again
            </WorkButton>
          )}
          <WorkButton className="primary" working={start.working} workingLabel={nothing ? "Closing…" : "Starting…"} tick={false} disabled={gate !== null} onClick={() => void start.start(nothing ? null : part === "course" ? "plan" : teaches ? "more" : "extra", () => window.otto.planFiles(subject, part))}>
            {nothing ? "Done" : part === "course" ? "Plan this course" : teaches ? "Plan the new concepts" : "Read the files"}
          </WorkButton>
        </footer>
        {start.error !== null && <WorkError>{start.error}</WorkError>}
      </div>
    </div>
  );
}

function FilesTable({ subject, files }: { subject: string; files: readonly MaterialFile[] }): ReactElement {
  return (
    <UsesTable subject={subject} files={files} data-destination="files">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            File
          </th>
          <UsesHeads />
          <th scope="col" className="mat-col-menu">
            <span className="visually-hidden">More</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {files.map((file) => (
          <tr key={file.id} data-tick-row={file.id}>
            <th scope="row" className="plan-name">
              <FileName name={file.name} path={file.path} kind={file.kind} />
              <FileState file={file} />
              <UsesRefusal file={file} />
            </th>
            {file.sorting ? (
              <td colSpan={MATERIAL_USES.length} className="plan-words-cell">
                <span className="mat-state">
                  <span className="spinner" aria-hidden="true" />
                  Sorting
                </span>
              </td>
            ) : (
              <UsesCells file={file} />
            )}
            <td className="mat-menu">
              <FileMenu subject={subject} file={file} />
            </td>
          </tr>
        ))}
      </tbody>
    </UsesTable>
  );
}
