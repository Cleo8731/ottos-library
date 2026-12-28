// Short notices in the window's bottom right corner: work the user has just started, or what became of files they dropped. A notice
// goes away by itself after a few seconds, and stays while the pointer rests on it. One that says something went wrong stays until it
// is closed. They are the app's, not a page's, so a press that also leaves its page still says what it started.
//
// The corner is one column, which Docker Desktop's own notice (DockerStart.tsx) shares, so two never lie one over the other.
import { X } from "lucide-react";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { setLasting, useLasting } from "./lasting.ts";

/** How long a notice stays (the user, 2026-12-27: 5 to 10 seconds). */
const SHOWN_MS = 7000;

export interface Notice {
  /** What the notice is about. A later notice about the same thing takes its place. */
  key: string;
  /** The course or the schedule it is about, in bold before the words, as on a schedule's notification. */
  name?: string | undefined;
  text: string;
  /** Something went wrong: the notice is in the warning colours and stays until it is closed. */
  problem?: boolean;
}

type Shown = Notice & { at: number };
const KEY = "notices";
const NONE: readonly Shown[] = [];
let count = 0;

export function say(notice: Notice): void {
  count += 1;
  const at = count;
  setLasting<readonly Shown[]>(KEY, (now) => [...now.filter((n) => n.key !== notice.key), { ...notice, at }], NONE);
}

const close = (at: number): void => setLasting<readonly Shown[]>(KEY, (now) => now.filter((n) => n.at !== at), NONE);

/** The corner. `children`: the notices other parts of the app draw there themselves. */
export function CornerNotices({ children }: { children?: ReactNode }): ReactElement {
  const [notices] = useLasting<readonly Shown[]>(KEY, NONE);
  return (
    <div className="app-notices">
      {children}
      {notices.map((n) => (
        <CornerNotice key={n.at} notice={n} onClose={() => close(n.at)} />
      ))}
    </div>
  );
}

export function CornerNotice({ notice, onClose }: { notice: Notice; onClose: () => void }): ReactElement {
  const [held, setHeld] = useState(false);
  const stays = notice.problem === true || held;
  useEffect(() => {
    if (stays) return undefined;
    const timer = setTimeout(onClose, SHOWN_MS);
    return () => clearTimeout(timer);
    // `onClose` is a new function at each draw, and a draw must not start the time again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stays]);
  return (
    <div className={`app-notice${notice.problem ? " is-problem" : ""}`} role={notice.problem ? "alert" : "status"} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <p>
        {notice.name !== undefined && notice.name !== "" && <b>{notice.name}: </b>}
        {notice.text}
      </p>
      <button type="button" className="app-notice-close" aria-label="Close this message" title="Close" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
