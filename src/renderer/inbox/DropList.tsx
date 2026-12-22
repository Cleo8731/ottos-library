// The drop list of the forms that make a course (M40): the place to drop files (DropArea.tsx), and below it the files dropped so
// far, each with its state. Give it the code of the subject the files are for, and the files dropped and the pages saved as one
// read (useSavedPages, useSubjectPages.ts), so its count adds up. The files dropped are folded into one line
// ("3 files", with any still being read or failed) and open on a click. A taken file has a
// Remove button while nothing has used it yet. A dropped zip or folder is a row of its own, with its files under it; when it is done, its row
// lists what was left out and why. A file taken from a zip or folder shows the folders it sat in.
import { useState, type ReactNode } from "react";
import { Check, ChevronRight, X } from "lucide-react";
import type { SavedPage } from "../../shared/first-run.ts";
import { countFiles, describeInboxState, isUnfinished, type InboxItem, type SkippedFile } from "../../shared/inbox.ts";
import { ICON } from "../icons.tsx";
import { DropArea } from "./DropArea.tsx";
import "./inbox.css";

interface Props {
  /** The code of the subject the files are for, for example "ab". */
  subject: string;
  /** Every file dropped this session, read together with `saved`: the count adds the two, so they must agree on which files are taken. */
  items: readonly InboxItem[];
  /** Subject names by code. When given, and the files in the list are for more than one subject, each file says which one. */
  subjectNames?: Readonly<Record<string, string>>;
  /** True while a file is being dragged anywhere over the window, so the area can show it is ready. */
  dragging?: boolean;
  /** Lists only the files given for this subject (when more than one list is on the screen). */
  scoped?: boolean;
  /**
   * The pages already saved for the subject (the screens that add a subject read them from
   * the study folder, so they survive a restart). They are listed in place of the taken files.
   */
  saved?: readonly SavedPage[];
  /** A smaller area, for a screen that holds more than the list. */
  compact?: boolean;
}

export function DropList({ subject, items: dropped, subjectNames, dragging = false, scoped = false, saved, compact = false }: Props) {
  const items = dropped.filter((i) => (!scoped || i.subject === subject) && !(saved !== undefined && i.state.kind === "taken"));
  const kept = saved ?? [];
  const clearFinished = (): void => void window.otto.clearInboxFinished();
  const mixed = new Set(items.map((i) => i.subject)).size > 1;
  const finished = items.some((i) => i.state.kind === "taken" || i.state.kind === "refused" || i.state.kind === "unpacked");
  // A zip or folder row is not a file: its files are the rows under it. While it is still being opened it counts as one thing being read.
  const bundles = items.filter((i) => i.state.kind === "unpacking" || i.state.kind === "unpacked").length;
  const unfinished = items.filter((i) => isUnfinished(i.state) && (i.state.kind !== "unpacking" || i.state.found === null)).length;
  const failed = items.filter((i) => i.state.kind === "refused").length;
  const total = items.length + kept.length;
  const files = total - bundles;
  const leading = saved === undefined ? [] : items.filter((i) => i.state.kind === "unpacked");
  return (
    <div className={`drop-list${compact ? " compact" : ""}`}>
      <DropArea subject={subject} dragging={dragging} />

      {total > 0 && (
        <details className={`drop-files${compact ? " label-block" : ""}`}>
          <summary className="fold-summary">
            <ChevronRight {...ICON} size={16} className="fold-chevron" />
            <span className="label">Dropped files</span>
            <span className="drop-count">{countFiles(files)}</span>
            {bundles > 0 && <span className="drop-note">from {bundles === 1 ? "a zip or folder" : `${bundles} zips or folders`}</span>}
            {unfinished > 0 && <span className="drop-note">{unfinished} being read</span>}
            {failed > 0 && <span className="drop-note bad">{failed} failed</span>}
          </summary>
          {/* The files are cards in one tray. In a course's own list the saved pages come before what is being taken, so a done zip or
              folder goes first: what it left out then heads the files it gave, which are among the saved pages. */}
          <ul className="tray" aria-live="polite">
            {leading.map((item) => (
                <DropRow key={item.id} item={item} subjectName={mixed ? subjectNames?.[item.subject] : undefined} />
              ))}
            {kept.map((page) => (
              <SavedRow key={page.id} subject={subject} page={page} />
            ))}
            {items
              .filter((i) => !leading.includes(i))
              .map((item) => (
                <DropRow key={item.id} item={item} subjectName={mixed ? subjectNames?.[item.subject] : undefined} />
              ))}
          </ul>
          {finished && (
            <button type="button" className="quiet small clear-finished" onClick={clearFinished}>
              Clear finished
            </button>
          )}
        </details>
      )}
    </div>
  );
}

/** One file in the list: a mark, its name, its subject, a Remove button when allowed, and its state under them. */
function FileRow({
  className,
  mark,
  name,
  path,
  chip,
  forGaps = false,
  state,
  bar,
  remove,
}: {
  className: string;
  mark: ReactNode;
  name: string;
  /** Where a file of a zip or folder was in it (its folders, then its name); null or absent for a file dropped alone. */
  path?: string | null | undefined;
  chip?: string | undefined;
  /** Gap material: the file fills gaps in the plan and does not guide it. */
  forGaps?: boolean | undefined;
  state: string;
  bar?: ReactNode;
  remove?: { subject: string; sourceId: string } | undefined;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  async function onRemove(): Promise<void> {
    if (remove === undefined) return;
    const result = await window.otto.removeSource(remove.subject, remove.sourceId);
    // On success the file leaves the list, and this row with it.
    if (!result.ok) setProblem(result.reason);
  }
  return (
    <li className={`drop-row tray-card ${className}`}>
      <span className="drop-mark" aria-hidden="true">
        {mark}
      </span>
      <span className="drop-name" title={path ?? name}>
        {name}
      </span>
      {path !== undefined && path !== null && path.includes("/") && (
        <span className="drop-path muted" title={path}>
          in {path.slice(0, path.lastIndexOf("/"))}
        </span>
      )}
      {(chip !== undefined || forGaps) && (
        <span className="drop-chips">
          {chip !== undefined && <span className="chip">{chip}</span>}
          {forGaps && (
            <span className="chip" title="It only fills what the course lacks or covers thinly. It never decides what the course contains.">
              Extra reading
            </span>
          )}
        </span>
      )}
      {remove !== undefined && (
        <button type="button" className="quiet small drop-remove" onClick={() => void onRemove()} aria-label={`Remove ${name}`}>
          <X {...ICON} size={14} />
          Remove
        </button>
      )}
      <span className="drop-state">{state}</span>
      {problem !== null && (
        <span className="drop-problem" role="alert">
          {problem}
        </span>
      )}
      {bar}
    </li>
  );
}

function DropRow({ item, subjectName }: { item: InboxItem; subjectName: string | undefined }) {
  const { state } = item;
  const progress = state.kind === "reading" && state.page !== null ? Math.round((state.page.at / state.page.of) * 100) : null;
  // Only a taken file can be removed: one that is waiting or being read is not saved yet.
  const remove = state.kind === "taken" && item.removable === true ? { subject: item.subject, sourceId: state.sourceId } : undefined;
  return (
    <FileRow
      className={`drop-${state.kind}`}
      mark={state.kind === "reading" || state.kind === "unpacking" ? <span className="spinner" /> : state.kind === "taken" || state.kind === "unpacked" ? <Check {...ICON} size={16} /> : null}
      name={item.name}
      path={item.path}
      chip={subjectName}
      state={describeInboxState(state)}
      bar={
        state.kind === "unpacked" ? (
          <LeftOut notes={state.notes} skipped={state.skipped} />
        ) : progress === null ? null : (
          <span className="drop-bar" role="progressbar" aria-label="Pages read" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
            <span style={{ width: `${progress}%` }} />
          </span>
        )
      }
      remove={remove}
    />
  );
}

/** What a done zip or folder left out, by path, each with its reason, and anything that went wrong while it was opened. Nothing when it left nothing out. */
function LeftOut({ notes, skipped }: { notes: readonly string[]; skipped: readonly SkippedFile[] }) {
  if (notes.length === 0 && skipped.length === 0) return null;
  return (
    <div className="drop-left-out">
      {notes.map((note) => (
        <p key={note} className="drop-problem">
          {note}
        </p>
      ))}
      {skipped.length > 0 && <p className="label">Left out</p>}
      <ul className="drop-skipped">
        {skipped.map((s) => (
          <li key={s.path}>
            <span className="drop-skipped-path">{s.path}</span>: {s.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A page already saved for the subject (it stays when the app is closed and opened again). */
function SavedRow({ subject, page }: { subject: string; page: SavedPage }) {
  return (
    <FileRow
      className="drop-taken"
      mark={<Check {...ICON} size={16} />}
      name={page.fileName === "" ? page.short : page.fileName}
      path={page.path}
      forGaps={page.forGaps}
      state={`Taken as "${page.short}"`}
      remove={page.removable ? { subject, sourceId: page.id } : undefined}
    />
  );
}
