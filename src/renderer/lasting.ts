// What outlives a page (CLAUDE.md, "What outlives a page"). A page is taken down when the user leaves it, and its own state goes with
// it. Anything that goes on after that is kept here instead, above the pages, under a name that says what it is for: work in progress
// ("docker-install", "hint/412"), its result or its failure until the user has seen it, and words typed but not sent ("reply/88"). A
// page only shows what is kept, so coming back shows the same thing: the spinner of work that still runs, the failure that came while
// the user was away, the half-written reply.
//
// A name carries the thing the work is for (a course's code, a problem's id), so a late result never shows on another course or
// problem. Kept in memory only: it lasts until the app closes. What must last longer than that is the main process's to save.
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

const values = new Map<string, unknown>();
const listeners = new Map<string, Set<() => void>>();
const afterViewing = new Map<string, () => void>();

function tell(key: string): void {
  for (const listener of listeners.get(key) ?? []) listener();
}

function listen(key: string, listener: () => void): () => void {
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) {
      listeners.delete(key);
      const finish = afterViewing.get(key);
      if (finish) {
        afterViewing.delete(key);
        // React can resubscribe in the same commit.
        queueMicrotask(() => afterLastViewer(key, finish));
      }
    }
  };
}

/** Clear a finished task's fields together when its last viewer leaves, or at once if nobody is showing it. */
export function afterLastViewer(key: string, finish: () => void): void {
  if (listeners.has(key)) afterViewing.set(key, finish);
  else finish();
}

/** What is kept under a name, or `initial` when nothing is. */
export function lasting<T>(key: string, initial: T): T {
  return values.has(key) ? (values.get(key) as T) : initial;
}

/** Keeps a value under a name, or what a function makes of the value kept now. */
export function setLasting<T>(key: string, next: T | ((now: T) => T), initial: T): void {
  const now = lasting(key, initial);
  const value = typeof next === "function" ? (next as (now: T) => T)(now) : next;
  if (values.has(key) && Object.is(value, now)) return;
  values.set(key, value);
  tell(key);
}

/** Forgets what is kept under a name; a page that shows it sees its starting value again. */
export function forgetLasting(key: string): void {
  if (values.delete(key)) tell(key);
}

/** Forgets everything kept under the names that start with `prefix`: a form that was sent or thrown away, with all its parts. */
export function forgetLastingUnder(prefix: string): void {
  for (const key of [...values.keys()]) if (key.startsWith(prefix)) forgetLasting(key);
}

/** A page's state that the app keeps under `key`: `useState` that does not end when the page is left. */
export function useLasting<T>(key: string, initial: T): [T, (next: T | ((now: T) => T)) => void] {
  // The starting value of the first draw under a name stands for the later ones, so a value written in place (`{ kind: "idle" }`) reads
  // as one value. A new name takes the starting value given with it.
  const first = useRef({ key, initial });
  if (first.current.key !== key) first.current = { key, initial };
  const start = first.current.initial;
  const subscribe = useCallback((listener: () => void) => listen(key, listener), [key]);
  const read = useCallback(() => lasting(key, start), [key, start]);
  const value = useSyncExternalStore(subscribe, read, read);
  const set = useCallback((next: T | ((now: T) => T)) => setLasting(key, next, start), [key, start]);
  return [value, set];
}

/** `useLasting` for a part of a page that is not always given a name: with no name it keeps the state itself, as `useState` does. */
export function useLastingIfNamed<T>(key: string | undefined, initial: T): [T, (next: T | ((now: T) => T)) => void] {
  const own = useState(initial);
  const kept = useLasting(key ?? "unnamed", initial);
  return key === undefined ? own : kept;
}

/**
 * Runs `then` a moment after a part of a page was taken down, if no part that shows what is kept under `key` is on the page by then.
 * The wait is there because React takes a part down and puts it straight back when it only redraws it.
 */
export function whenLeft(key: string, then: () => void): void {
  setTimeout(() => {
    if (!listeners.has(key)) then();
  }, 0);
}

/**
 * A page's state that the app keeps under `key` until the user has seen it: a failure's words, or a result. It is forgotten once the
 * last part of a page that showed it is gone, so coming back later does not show old words. One that came while nothing showed it stays
 * for the page that is opened next. A value that `running` says is work still under way is never forgotten.
 */
export function useUntilSeen<T>(key: string, initial: T, running: (value: T) => boolean = () => false): [T, (next: T | ((now: T) => T)) => void] {
  const state = useLasting(key, initial);
  const isRunning = useRef(running);
  isRunning.current = running;
  useEffect(
    () => () =>
      whenLeft(key, () => {
        if (values.has(key) && !isRunning.current(values.get(key) as T)) forgetLasting(key);
      }),
    [key],
  );
  return state;
}

/** How a piece of work stands: running, or ended with the words of its failure (null when it did not fail). */
export interface Work {
  working: boolean;
  error: string | null;
}

// A press and the reads of a view share a clock. A read already in flight when the user presses can still
// return the old row. The next read includes the press because the window sends the two calls in order.
let pressClock = 0;
const readAt = new WeakMap<object, number>();

/** The view that replaces these buttons when their presses take effect. Keep the request's clock with the view
 * so a refresh of another part of the page cannot release them. Nothing here holds a view once it leaves the page. */
export const WorkView = createContext<object | null>(null);

/** Read the view for a WorkView, taking the clock at the request, even if its answer takes a while. */
export async function readForWork<T>(request: Promise<T>): Promise<T> {
  const since = pressClock;
  const view = await request;
  if (view !== null && typeof view === "object") readAt.set(view, since);
  return view;
}

interface KeptWork extends Work {
  /** A successful press whose effect is shown by a separately read view. */
  press?: number;
  cancelled?: boolean;
}

const AT_REST: KeptWork = { working: false, error: null };
const isWorking = (work: Work): boolean => work.working;

/** The words of a call's failure, if it failed: a result that says `ok: false` with a reason (or a message); null when it did not fail. */
export function failureOf(result: unknown): string | null {
  if (typeof result !== "object" || result === null || !("ok" in result) || result.ok !== false) return null;
  if ("reason" in result && typeof result.reason === "string") return result.reason;
  if ("message" in result && typeof result.message === "string") return result.message;
  return null;
}

/** How the work kept under a name stands now. */
export function workOf(key: string): Work {
  return lasting(key, AT_REST);
}

/**
 * Runs a call as the work kept under `key`. Every page that shows this work sees it running until the call has answered, wherever the
 * user is by then. A failed answer is kept as the work's error until the work is run again. A press while it runs starts nothing, so one
 * piece of work is never two calls.
 */
export async function runWork(key: string, call: () => Promise<unknown>, since?: number, prepare?: () => Promise<boolean>): Promise<void> {
  if (waiting(lasting(key, AT_REST), since)) return;
  setLasting<Work>(key, { working: true, error: null }, AT_REST);
  let error: string | null;
  let press: number | undefined;
  try {
    // Applying settings can itself cause a refresh. Only the reads after the actual request count.
    if (prepare && !(await prepare())) {
      setLasting<KeptWork>(key, { ...AT_REST, cancelled: true }, AT_REST);
      return;
    }
    if (since !== undefined) press = ++pressClock;
    error = failureOf(await call());
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  if (error === null && press !== undefined) {
    setLasting<KeptWork>(key, { working: false, error, press }, AT_REST);
  } else {
    setLasting<Work>(key, { working: false, error }, AT_REST);
  }
}

function waiting(work: KeptWork, since?: number): boolean {
  return work.working || (work.press !== undefined && since !== undefined && since < work.press);
}

/**
 * For a call whose answer is the result, the wait ends at the answer. For a button replaced by a change in a view,
 * give the page a WorkView. Each page holds its own button until it shows a read that includes the press.
 * A failure always releases the button. A row that disappears needs no further acknowledgement.
 */
export function useWork(key: string, ownView?: object | null): Work & { failed: boolean; run: (call: () => Promise<unknown>, prepare?: () => Promise<boolean>) => Promise<void> } {
  const page = useContext(WorkView);
  const view = ownView === undefined ? page : ownView;
  const since = view === null ? undefined : readAt.get(view);
  const [work] = useUntilSeen<KeptWork>(key, AT_REST, isWorking);
  const run = useCallback((call: () => Promise<unknown>, prepare?: () => Promise<boolean>) => runWork(key, call, since, prepare), [key, since]);
  return { working: waiting(work, since), error: work.error, failed: work.error !== null || work.cancelled === true, run };
}

/**
 * A page's actions that run one at a time, kept under `key`. `run(action, then)` holds the page's buttons (`busy`) until the action has
 * answered, and gives the answer to `then` while the page that asked is still shown. When that page is gone the answer has nowhere to go,
 * so the page shown by then is told to read its screen again (`readAgain`). A failure's words (`problem`) stay until a page has shown them.
 */
export function useActions(key: string, readAgain: () => void): { busy: boolean; problem: string | null; run: <T>(action: () => Promise<T>, then: (result: T) => void) => Promise<void> } {
  const work = useWork(key);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  // How many answers came with their page gone. A page that is shown when the number moves reads its screen again.
  const [missed] = useLasting(`${key}/missed`, 0);
  const lastMissed = useRef(missed);
  const again = useRef(readAgain);
  again.current = readAgain;
  useEffect(() => {
    if (missed === lastMissed.current) return;
    lastMissed.current = missed;
    again.current();
  }, [missed]);
  const run = useCallback(
    <T,>(action: () => Promise<T>, then: (result: T) => void): Promise<void> =>
      runWork(key, async () => {
        const result = await action();
        // The answer replaces the page directly. Commit it before releasing the external store's busy state,
        // whose synchronous update can otherwise overtake a React state change.
        if (shown.current) flushSync(() => then(result));
        else setLasting<number>(`${key}/missed`, (n) => n + 1, 0);
      }),
    [key],
  );
  return { busy: work.working, problem: work.error, run };
}

/** For a row of buttons that share one wait: only the button that was pressed shows the spinner. `key` names the row's work. */
export function usePressed<K extends string>(key: string, busy: boolean): { press: (button: K) => void; working: (button: K) => boolean } {
  const [pressed, setPressed] = useLasting<K | null>(`${key}/pressed`, null);
  return { press: setPressed, working: (button) => busy && pressed === button };
}
