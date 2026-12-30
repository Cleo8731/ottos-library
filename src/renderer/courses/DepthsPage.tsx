// The depths of a written course's ideas that would change, now that the user wants something else from it (core/librarian/depths.ts): a table
// with the depth each idea has, the one it would get and why. The user ticks the ones they want, and nothing changes before the button.
//
// Every change starts ticked, because the user asked for the depths to be gone over from their words. Which ones they have unticked is kept
// above the page, so leaving it and coming back loses nothing.
import { ChevronRight } from "lucide-react";
import type { ReactElement } from "react";
import type { DepthChange, DepthReviewView, SubjectCourse } from "../../shared/courses.ts";
import { DEPTHS } from "../../shared/courses.ts";
import { FoldBody, setFolds, useFold, useOpenCount } from "../Fold.tsx";
import { HoverNote } from "../HoverNote.tsx";
import { ICON } from "../icons.tsx";
import { forgetLasting, useLasting } from "../lasting.ts";
import { useNarrow } from "../materials/MaterialsPage.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { AllRow, ColumnName, Facts, RowButton, RowState } from "../TableParts.tsx";
import { TabsBox } from "../TabsBox.tsx";
import { TickBox } from "../TickBox.tsx";
import { useStart } from "../started.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { DEPTH_TIP } from "./depth-tip.tsx";
import { FailedBox } from "./FailedBox.tsx";
import { SummaryBanner } from "./SummaryBanner.tsx";
import "./plan-yes.css";

const CHANGE_TIP = (
  <>
    <span className="tip-line">A concept you have learned gets a Deeper lesson when its new depth goes past what you were taught.</span>
    <span className="tip-line">One that is no longer at Apply leaves Practice. What you did on it is kept, and comes back if you raise it again.</span>
  </>
);

const isDeeper = (c: DepthChange): boolean => DEPTHS.indexOf(c.to) > DEPTHS.indexOf(c.from);
const foldKey = (subject: string, section: string): string => `depths/${subject}/collapsed/${section}`;

export function DepthsPage({ course, depths }: { course: Pick<SubjectCourse, "code">; depths: DepthReviewView }): ReactElement {
  const again = useStart(`depths-again/${course.code}`);
  if (depths.stage === "failed") {
    return (
      <>
        <FailedBox target="depths" title="New depths could not be worked out" reason={depths.note}>
          <WorkButton className="quiet" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.start("depths", () => window.otto.goOverDepths(course.code))}>
            Try again
          </WorkButton>
          <button type="button" className="quiet" disabled={again.working} onClick={() => void window.otto.dismissDepths(course.code)}>
            Dismiss
          </button>
        </FailedBox>
        {again.error !== null && <WorkError>{again.error}</WorkError>}
      </>
    );
  }
  if (depths.stage === "nothing") {
    return (
      <PageMessage title="Every depth already fits what you want.">
        {depths.reading !== null && <p>{depths.reading}</p>}
        <p className="button-row">
          <button type="button" className="quiet" data-destination="depths" onClick={() => void window.otto.dismissDepths(course.code)}>
            Got it
          </button>
        </p>
      </PageMessage>
    );
  }
  if (depths.stage === "ready") return <DepthList subject={course.code} depths={depths} />;
  return depths.note !== null ? (
    <p className="working">{depths.note}</p>
  ) : (
    <p className="working learn-spinner" role="status">
      <span className="spinner" aria-hidden="true" />
      The app is going over how deep each concept goes. This takes a few minutes.
    </p>
  );
}

/** The list that waits for the user. */
export function DepthList({ subject, depths }: { subject: string; depths: Pick<DepthReviewView, "reading" | "sections"> }): ReactElement {
  // The unticked rows are kept with the text of the list they belong to, so a new list starts with every change ticked.
  const kept = `depths/${subject}/unticked`;
  const list = depths.reading ?? "";
  const [unticked, setUnticked] = useLasting<{ list: string; keys: readonly string[] }>(kept, { list, keys: [] });
  const off = new Set(unticked.list === list ? unticked.keys : []);
  const take = useWork(`take-depths/${subject}`);
  const keep = useWork(`keep-depths/${subject}`);
  const changes = depths.sections.flatMap((s) => s.changes);
  const ticked = changes.filter((c) => !off.has(c.key));
  const deeper = ticked.filter(isDeeper).length;
  const lessons = ticked.filter((c) => c.deeperLesson).length;
  const set = (rows: readonly DepthChange[], on: boolean): void => {
    const next = new Set(off);
    for (const c of rows) if (on) next.delete(c.key); else next.add(c.key);
    setUnticked({ list, keys: [...next] });
  };
  const settle = async (keys: string[]): Promise<void> => {
    await window.otto.takeDepths(subject, keys);
    forgetLasting(kept);
  };
  const busy = take.working || keep.working;
  return (
    <div className="plan">
      {depths.reading !== null && <SummaryBanner place={`depths/${subject}/summary-seen`} name="What your words ask for" text={depths.reading} />}
      <TabsBox
        hasTabs={false}
        tabs={[{ id: "depths", label: "New depths", body: <DepthTable subject={subject} sections={depths.sections} off={off} onTick={set} /> }]}
        shown="depths"
        onShow={() => undefined}
        label="The depths that would change"
        place={`depths/${subject}`}
      />
      <div className="plan-end bottom-bar" data-design-rules>
        <footer className="plan-foot action-row">
          <div className="plan-facts row-start">
            <Facts>
              {deeper > 0 && `Deeper (${deeper})`}
              {ticked.length > deeper && `Less deep (${ticked.length - deeper})`}
            </Facts>
            {lessons > 0 && <Facts>{`Deeper lessons (${lessons})`}</Facts>}
          </div>
          <WorkButton className="quiet" working={keep.working} workingLabel="Keeping them…" tick={false} disabled={busy} onClick={() => void keep.run(() => settle([]))}>
            Keep every depth
          </WorkButton>
          <WorkButton className="primary" working={take.working} workingLabel="Changing them…" tick={false} disabled={busy || ticked.length === 0} onClick={() => void take.run(() => settle(ticked.map((c) => c.key)))}>
            {`Yes, change depths (${ticked.length})`}
          </WorkButton>
        </footer>
        {(take.error ?? keep.error) !== null && <WorkError>{take.error ?? keep.error}</WorkError>}
      </div>
    </div>
  );
}

interface TableProps {
  subject: string;
  sections: DepthReviewView["sections"];
  /** The keys of the changes the user has unticked. */
  off: ReadonlySet<string>;
  onTick: (rows: readonly DepthChange[], on: boolean) => void;
}

function DepthTable({ subject, sections, off, onTick }: TableProps): ReactElement {
  const narrow = useNarrow();
  const keys = sections.map((s) => foldKey(subject, s.title));
  const expanded = useOpenCount(keys) < keys.length;
  const changes = sections.flatMap((s) => s.changes);
  return (
    <table className={`plan-table grouped depths-table${narrow ? " is-narrow" : ""}`} data-destination="depths">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            <button type="button" className="plan-all-chev" aria-expanded={expanded} aria-label={expanded ? "Collapse all sections" : "Expand all sections"} title={expanded ? "Collapse all" : "Expand all"} onClick={() => setFolds(keys, expanded)}>
              <ChevronRight {...ICON} size={16} className="chev" />
            </button>
            Section / Concept
          </th>
          <th scope="col" className="depths-col">
            Now
          </th>
          <th scope="col" className="depths-col">
            <ColumnName name="New depth" about="About: Depth" tip={DEPTH_TIP} />
          </th>
          {!narrow && <th scope="col">Why</th>}
          <th scope="col" className="plan-col-tick">
            <ColumnName name="Change?" about="About: Change" tip={CHANGE_TIP} />
          </th>
        </tr>
      </thead>
      {sections.map((s) => (
        <Section key={s.title} subject={subject} section={s} off={off} onTick={onTick} narrow={narrow} />
      ))}
      <AllRow name="All sections" columns={narrow ? 4 : 5} rows={changes.map((c) => ({ ticked: !off.has(c.key) }))} onChange={(on) => onTick(changes, on)} />
    </table>
  );
}

function Section({ subject, section, off, onTick, narrow }: Pick<TableProps, "subject" | "off" | "onTick"> & { section: TableProps["sections"][number]; narrow: boolean }): ReactElement {
  const fold = foldKey(subject, section.title);
  const [open, toggle] = useFold(fold, true);
  const ticked = section.changes.filter((c) => !off.has(c.key)).length;
  return (
    <tbody>
      <tr className="plan-section-row">
        <th scope="rowgroup" className="plan-name" colSpan={narrow ? 3 : 4}>
          <RowButton open={open} onToggle={toggle}>
            <span className="name">{section.title}</span>
            <span className="plan-count">({section.changes.length})</span>
          </RowButton>
        </th>
        <td className="plan-tick">
          <TickBox checked={ticked === section.changes.length} some={ticked > 0} label={`Change all of ${section.title}`} onChange={(on) => onTick(section.changes, on)} />
        </td>
      </tr>
      {open && (
        <FoldBody id={fold}>
          {section.changes.map((c) => (
            <tr key={c.key} className="plan-item-row">
              <th scope="row" className="plan-name">
                <HoverNote note={c.idea} className="name">
                  {c.title}
                </HoverNote>
                {c.practised && <RowState tone="due" about="You have practised this concept. It leaves Practice, and what you did is kept.">In Practice</RowState>}
                {narrow && <span className="depths-why-under">{c.reason}</span>}
              </th>
              <td className="depths-col depths-now">{c.from}</td>
              <td className="depths-col">{c.to}</td>
              {!narrow && <td className="plan-words-cell">{c.reason}</td>}
              <td className="plan-tick">
                <TickBox checked={!off.has(c.key)} label={`Change ${c.title} to ${c.to}`} onChange={(on) => onTick([c], on)} />
              </td>
            </tr>
          ))}
        </FoldBody>
      )}
    </tbody>
  );
}
