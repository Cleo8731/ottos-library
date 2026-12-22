// Home's Practice box (PD-36): how many entries each of the three lists holds, and the top entry by Best order ("Up next": its title,
// subject and time, as the Practice page's rows show it), which one press opens.
// With no Practice entries yet the box says so. A Practice conversation or re-teach left waiting shows a line with Continue, as
// Home's Review card shows one (RD-43, PD-36).
import { readForWork, WorkView } from "../lasting.ts";
import { HomeBox } from "./HomeBox.tsx";
import { HomeNotice } from "./HomeNotice.tsx";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { heldLine, heldShort, notOpenReason, rowOpens, type HomePractice } from "../../shared/practice-lists.ts";
import { ResumeNowButton } from "../ResumeNow.tsx";
import { FloatTip } from "../HoverNote.tsx";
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
      {/* In the Practice page's order: New, In progress, Due for upkeep. With two notices under them the tiles are one line each, so all
          of it fits the box. */}
      <ul className={`home-practice-counts${practice.held !== null && practice.saved !== null ? " is-low" : ""}`}>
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
            <p className="home-next-label">
              {practice.top.state === "in_conversation"
                ? practice.saved?.step === "reteach" ? "Re-teach waiting" : "Conversation waiting"
                : practice.top.state === "write_failed" ? "Problem not written" : `Up next · ${LIST_NAME[practice.top.list].toLowerCase()}`}
            </p>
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
            onClick={() => practice.top?.state === "in_conversation" ? onOpenConversation() : onOpenPractice(practice.top?.entryId)}
          >
            {practice.top.state === "write_failed" ? "Try again" : practice.top.state === "in_conversation" ? "Continue" : "Open it"}
          </button>
        </div>
      )}
      {practice.saved !== null && practice.top?.state !== "in_conversation" && (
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
      {/* Items being written ahead are the app's own work and are not said here; a stop that holds them is, with its way on. */}
      {practice.held !== null && (
        <HomeNotice tone="paused" action={<ResumeNowButton />}>
          <span className="with-tip">
            {heldShort(practice.held)}
            <FloatTip label="About the usage stop" tip={`${heldLine(practice.held)} ${practice.held.text}`} />
          </span>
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
    void readForWork(window.otto.getHomePractice()).then(setPractice, () => setPractice(null));
  }, []);
  useEffect(() => {
    load();
    return typeof window.otto?.onPracticeChanged === "function" ? window.otto.onPracticeChanged(load) : undefined;
  }, [load]);
  // Until the lists are read (or in a window opened before this build) the box shows only its heading.
  if (practice === null) return <HomeBox mode="practice" />;
  return (
    <WorkView value={practice}>
      <PracticeCardView practice={practice} onOpenPractice={onOpenPractice} onOpenConversation={onOpenConversation} />
    </WorkView>
  );
}
