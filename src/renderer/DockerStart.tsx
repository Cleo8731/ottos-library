// Docker Desktop being started by the app (the user, 2026-12-06): when the app is about to run code and Docker Desktop is installed but
// not running, the main process opens it and waits for its engine (src/core/containers/docker-start.ts). The start can come from anywhere
// (Run in a code box, Download on a course's tools card, a writer checking a question in the background), so one small notice in the
// corner of the app says it is happening, whichever page is open: "Starting Docker Desktop…" while it waits, a short "running" line once
// it answers, or why it did not start, which stays until it is closed. A part of the page that says itself how the start is going (a code
// box, Settings > Checking code) asks the notice to step aside while it is shown, so the same words are not said twice, one over the other.
import { X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import type { DockerStartStatus } from "../shared/checking.ts";

/** How long the "running" line stays after a start this window saw: long enough to read one short line. */
const STARTED_SHOWN_MS = 5000;

/** The start's status, kept current; null until the main process has answered. */
export function useDockerStart(): DockerStartStatus | null {
  const [status, setStatus] = useState<DockerStartStatus | null>(null);
  useEffect(() => {
    let live = true;
    void window.otto.getDockerStart().then((s) => {
      if (live) setStatus(s);
    });
    const off = window.otto.onDockerStartChanged(setStatus);
    return () => {
      live = false;
      off();
    };
  }, []);
  return status;
}

/** How many parts of the page now show their own line about the start, and who is told when that changes. */
let ownLines = 0;
const ownLineListeners = new Set<() => void>();
function countOwnLine(by: number): void {
  ownLines += by;
  for (const listener of ownLineListeners) listener();
}
const ownLineShown = (): boolean => ownLines > 0;
function watchOwnLines(listener: () => void): () => void {
  ownLineListeners.add(listener);
  return () => void ownLineListeners.delete(listener);
}

/** Says this part of the page shows its own line about Docker Desktop's start while `shown` is true, so the corner notice steps aside. */
export function useOwnDockerLine(shown: boolean): void {
  useEffect(() => {
    if (!shown) return undefined;
    countOwnLine(1);
    return () => countOwnLine(-1);
  }, [shown]);
}

export function DockerStartNotice(): ReactElement | null {
  const status = useDockerStart();
  const stepAside = useSyncExternalStore(watchOwnLines, ownLineShown);
  /** Whether this window saw the start begin, so "running" is said only after a start the user was told about. */
  const sawStart = useRef(false);
  const [showStarted, setShowStarted] = useState(false);
  const [closed, setClosed] = useState(false);
  const state = status?.state ?? "idle";

  useEffect(() => {
    if (state === "starting") {
      sawStart.current = true;
      setClosed(false);
      setShowStarted(false);
      return undefined;
    }
    // An end the page has already said in its own line is not said again in the corner when the user leaves that page.
    if (state === "failed") setClosed(ownLineShown());
    if (state !== "started" || !sawStart.current) return undefined;
    sawStart.current = false;
    if (ownLineShown()) return undefined;
    setShowStarted(true);
    const hide = setTimeout(() => setShowStarted(false), STARTED_SHOWN_MS);
    return () => clearTimeout(hide);
  }, [state]);

  if (status === null || closed || stepAside) return null;
  if (status.state === "starting")
    return (
      <div className="docker-notice" role="status">
        <span className="work-spinner" aria-hidden="true" />
        <p>
          <b>Starting Docker Desktop</b>, which the app needs to run code. This can take a minute.
        </p>
      </div>
    );
  if (status.state === "failed")
    return (
      <div className="docker-notice docker-notice-failed" role="alert">
        <p>{status.reason}</p>
        <button type="button" className="docker-notice-close" aria-label="Close this message" title="Close" onClick={() => setClosed(true)}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    );
  if (status.state === "started" && showStarted)
    return (
      <div className="docker-notice" role="status">
        <p>Docker Desktop is running.</p>
      </div>
    );
  return null;
}
