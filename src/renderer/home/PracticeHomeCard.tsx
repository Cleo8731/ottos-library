// Home's Practice box (PD-36): how many entries each of the three lists holds, and the top entry by Best order ("Up next": its title,
// subject and time, as the Practice page's rows show it), which one press opens.
// With no Practice entries yet the box says so. A Practice conversation or re-teach left waiting shows a line with Continue, as
// Home's Review card shows one (RD-43, PD-36).
import { HomeBox } from "./HomeBox.tsx";
import { HomeNotice } from "./HomeNotice.tsx";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { heldLine, notOpenReason, rowOpens, type HomePractice } from "../../shared/practice-lists.ts";
import { ResumeNowButton } from "../ResumeNow.tsx";
import "./home.css";

const LIST_NAME = { in_progress: "In progress", due: "Due for upkeep", new: "New" } as const;

interface Props {
  /** Opens Practice, on one entry when an id is given. */
  onOpenPractice: (entryId?: number) => void;
  /** Opens the Practice conversation or re-teach that waits. */
  onOpenConversation: () => void;
}

/** What the waiting line says, with the skill it is about. */
export function savedLine(saved: NonNullable<HomePractice["saved"]>): string {
  if (saved.step === "write_reteach") return `Your conversation on ${saved.title} is finished, and its re-teach is waiting to be written`;
  if (saved.step === "reteach") return `Your re-teach on ${saved.title} is waiting`;
  return `Your conversation on ${saved.title} is waiting`;
}

/** What the card shows for a state; separate from the loading so it can be drawn from made-up data. */
export function PracticeCardView({ practice, onOpenPractice, onOpenConversation }: Props & { practice: HomePractice }): ReactElement | null {
  if (!practice.any) {
    return (
      <HomeBox mode="practice">
        <p className="home-empty muted">Nothing to practise yet.</p>
      </HomeBox>
    );
  }
  const allLink = (
    <button type="button" className="settings-default" onClick={() => onOpenPractice()}>
      All of Practice
    </button>
  );
  return (
    <HomeBox mode="practice" aside={allLink}>
      {/* In the Practice page's order: New, In progress, Due for upkeep. */}
      <ul className="home-practice-counts">
        <li className="home-tile">
          <strong>{practice.fresh}</strong> new
        </li>
        <li className="home-tile">
          <strong>{practice.inProgress}</strong> in progress
        </li>
        <li className="home-tile">
          <strong>{practice.due}</strong> due for upkeep
        </li>
      </ul>
      {practice.top === null ? (
        <p className="home-empty muted">Nothing to practise yet.</p>
      ) : (
        <div className="home-tile home-next">
          <div className="home-next-text">
            <p className="home-next-label">Up next · {LIST_NAME[practice.top.list].toLowerCase()}</p>
            <p className="home-next-title">{practice.top.title}</p>
            <p className="home-next-meta">
              {practice.top.subjectName}
              {practice.top.minutes !== null && ` · ~${practice.top.minutes} min`}
            </p>
          </div>
          {/* A problem still being written (or held by the usage stop) cannot be opened yet: the button waits for it. */}
          <button
            type="button"
            className="primary"
            disabled={!rowOpens(practice.top.state)}
            title={notOpenReason(practice.top.state) ?? undefined}
            onClick={() => onOpenPractice(practice.top?.entryId)}
          >
            Open it
          </button>
        </div>
      )}
      {practice.saved !== null && (
        <HomeNotice
          tone="waiting"
          action={
            <button type="button" className="quiet" onClick={onOpenConversation}>
              Continue
            </button>
          }
        >
          {savedLine(practice.saved)}
        </HomeNotice>
      )}
      {/* While the usage stop holds the writing, its notice says so instead. */}
      {practice.writing > 0 && practice.held === null && (
        <p className="home-notice-line muted" role="status">
          Practice items are being written ahead ({practice.writing} to go).
        </p>
      )}
      {practice.held !== null && (
        <HomeNotice tone="paused" action={<ResumeNowButton />}>
          {heldLine(practice.held)} {practice.held.text}
        </HomeNotice>
      )}
    </HomeBox>
  );
}

/** Home's Practice card, loaded from the main process and refreshed as the lists change. A window opened before this build shows nothing. */
export function PracticeHomeCard({ onOpenPractice, onOpenConversation }: Props): ReactElement | null {
  const [practice, setPractice] = useState<HomePractice | null>(null);
  const load = useCallback((): void => {
    if (typeof window.otto?.getHomePractice !== "function") return;
    void window.otto.getHomePractice().then(setPractice, () => setPractice(null));
  }, []);
  useEffect(() => {
    load();
    return typeof window.otto?.onPracticeChanged === "function" ? window.otto.onPracticeChanged(load) : undefined;
  }, [load]);
  // Until the lists are read (or in a window opened before this build) the box shows only its heading.
  if (practice === null) return <HomeBox mode="practice" />;
  return <PracticeCardView practice={practice} onOpenPractice={onOpenPractice} onOpenConversation={onOpenConversation} />;
}
