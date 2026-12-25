// The course's own files before anything is planned from them (the user, 2026-12-23): the app has said what each file is and what it is
// used for, and shows them by that use. The user changes what is wrong in a file's row, and starts the plan with one button. The same
// page is shown for files added to a course later, with only those files on it.
//
// What each file is used for is the course's Materials (useMaterials.ts), so a change here is a change there.
import type { ReactElement } from "react";
import type { PlanPart } from "../../shared/courses.ts";
import type { MaterialFile, MaterialsView } from "../../shared/materials.ts";
import { useFold } from "../Fold.tsx";
import { CopyAsks, FileMenu, FileName, stateOf, KindWords, needsSorting, StateTag, USES_TIP, useNarrow } from "../materials/MaterialsPage.tsx";
import { UsesMenu } from "../materials/UsesMenu.tsx";
import { useMaterials } from "../materials/useMaterials.ts";
import { ColumnName, RowButton } from "../TableParts.tsx";
import { TabsBox } from "../TabsBox.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { FailedBox } from "./FailedBox.tsx";
import "../materials/materials.css";

/** The kinds of file the page tells apart, by what each does to the course, in the order the plan reads them. */
const GROUPS = [
  { id: "unsorted", name: "Not sorted yet" },
  { id: "teach", name: "Teach from it" },
  { id: "gaps", name: "Extra reading" },
  { id: "problems", name: "Problems and solutions" },
  { id: "facts", name: "Course facts" },
  { id: "none", name: "Not used" },
] as const;
type GroupId = (typeof GROUPS)[number]["id"];

/** Where a file stands. One with several uses stands under the one that counts most for what the course holds. */
export function groupOf(file: Pick<MaterialFile, "uses" | "sortedBy">): GroupId {
  if (file.sortedBy === null) return "unsorted";
  if (file.uses.includes("teach")) return "teach";
  if (file.uses.includes("gaps")) return "gaps";
  if (file.uses.length === 0) return "none";
  return file.uses.every((u) => u === "facts") ? "facts" : "problems";
}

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
  const start = useWork(`plan-files/${subject}/${part}`);
  const again = useWork(`sort-again/${subject}`);
  const files = view.files.filter((f) => f.replacedBy === null && (only === undefined || only.includes(f.id)));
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
          <WorkButton className="primary" working={start.working} workingLabel={nothing ? "Closing…" : "Starting…"} tick={false} disabled={gate !== null} onClick={() => void start.run(() => window.otto.planFiles(subject, part))}>
            {nothing ? "Done" : part === "course" ? "Plan this course" : teaches ? "Plan the new concepts" : "Read the files"}
          </WorkButton>
        </footer>
        {start.error !== null && <WorkError>{start.error}</WorkError>}
      </div>
    </div>
  );
}

function FilesTable({ subject, files }: { subject: string; files: readonly MaterialFile[] }): ReactElement {
  const narrow = useNarrow();
  return (
    <table className={`plan-table materials-table files-step grouped${narrow ? " is-narrow" : ""}`} data-destination="files">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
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
          <th scope="col" className="mat-col-menu">
            <span className="visually-hidden">More</span>
          </th>
        </tr>
      </thead>
      {GROUPS.map((group) => {
        const held = files.filter((f) => groupOf(f) === group.id);
        return held.length === 0 ? null : <UseGroup key={group.id} subject={subject} group={group} files={held} narrow={narrow} />;
      })}
    </table>
  );
}

/** One use and its files. */
function UseGroup({ subject, group, files, narrow }: { subject: string; group: (typeof GROUPS)[number]; files: readonly MaterialFile[]; narrow: boolean }): ReactElement {
  const [collapsed, toggle] = useFold(`files-step/${subject}/${group.id}`);
  return (
    <tbody>
      <tr className="plan-section-row">
        <th scope="rowgroup" className="plan-name" colSpan={narrow ? 3 : 4}>
          <RowButton open={!collapsed} onToggle={toggle}>
            <span className="name">{group.name}</span>
            <span className="plan-count">({files.length})</span>
          </RowButton>
        </th>
      </tr>
      {!collapsed && files.map((file) => <Row key={file.id} subject={subject} file={file} narrow={narrow} />)}
    </tbody>
  );
}

function Row({ subject, file, narrow }: { subject: string; file: MaterialFile; narrow: boolean }): ReactElement {
  return (
    <tr className="plan-item-row">
      <th scope="row" className="plan-name">
        <FileName name={file.name} path={file.path} />
        <StateTag state={stateOf(file)} />
        {narrow && file.kind !== "" && <KindWords kind={file.kind} className="mat-kind-under" />}
      </th>
      {!narrow && (
        <td className="plan-words-cell mat-kind">
          <KindWords kind={file.kind} />
        </td>
      )}
      <td className="mat-uses">
        {file.sorting ? (
          <span className="mat-state">
            <span className="spinner" aria-hidden="true" />
            Sorting
          </span>
        ) : (
          <UsesMenu subject={subject} file={file} />
        )}
      </td>
      <td className="mat-menu">
        <FileMenu subject={subject} file={file} />
      </td>
    </tr>
  );
}
