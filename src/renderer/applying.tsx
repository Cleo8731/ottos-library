// Apply and Discard (the user, 2026-12-17): on every settings page and in every settings window, except Theme, a change waits until
// the user presses Apply. Discard puts every waiting change back. Leaving with a change not applied (another page, Back or Forward,
// closing the window, closing the app, installing an update) asks first: Apply, Discard or Cancel. A change to a course waits under
// that course's name, so picking another course in a window does not ask.
//
// A settings page or window is one scope (`Applying`). Its controls keep their changes in it, not in themselves, so a change made on
// one tab still waits after the user moves to another tab, and Apply applies them all. A control reads and changes its value with
// `useDraft`: it shows the waiting value while there is one and the saved value otherwise, and gives the scope a way to save it.
// Outside a scope (the same form on a course plan's yes page, which has its own yes) `useDraft` saves each change as it is made.
//
// What a button does at once stays a button: installing, signing in, writing notes, saving the record as a zip. A button whose work
// reads the waiting settings (Set up Practice) applies them first (`useApplyFirst`).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { setLeaveCheck } from "./nav.ts";
import { SettingsWindow } from "./SettingsWindow.tsx";

/** A change that waits for Apply. */
interface Change {
  /** What the change is called where the user is asked about it: "About you", "Lessons written ahead". */
  name: string;
  /** Changes with a lower order are applied first (the default provider, before the jobs' own models). */
  order: number;
  /** When it was first made, so changes of one order are applied in the order they were made. */
  made: number;
  value: unknown;
  /** Why it cannot be applied as it stands, or null. The control shows the reason itself; Apply waits until it is mended. */
  invalid: string | null;
  /** Saves it; resolves to why it was refused, or to nothing. */
  apply: () => Promise<string | null | void>;
  /** Puts back what the control showed before the change, where it showed it outside the app's record (the graph behind a window). */
  undo?: () => void;
}

/** A change that could not be applied, and why: it stays, and the reason is said beside Apply. */
interface Refused {
  name: string;
  reason: string;
}

interface Scope {
  /** The waiting value of a control, or undefined when it has none. */
  draft(id: string): Pick<Change, "value" | "invalid"> | undefined;
  /** Puts a change in the scope, or takes it out (null) when the control is back at its saved value. */
  put(id: string, change: Omit<Change, "made"> | null): void;
  /** The waiting changes, in the order they are applied. */
  changes: readonly Change[];
  refused: readonly Refused[];
  applying: boolean;
  /** Applies every waiting change; true when none was refused. */
  apply(): Promise<boolean>;
  discard(): void;
  /** Runs `then` once nothing waits: at once when nothing does, or after the user answers Apply or Discard; never after Cancel. */
  leave(then: () => void): void;
}

const ScopeContext = createContext<Scope | null>(null);

/** The scope a control stands in; null outside every settings page and window. */
export function useApplyScope(): Scope | null {
  return useContext(ScopeContext);
}

/** One settings page or window, as closing the app sees it: whether a change waits in it, and its question about leaving. */
interface Held {
  holds: () => boolean;
  leave: (then: () => void) => void;
}

/** Every settings page and window that is open, so the app's window asks before it closes while a change waits in one. */
const open = new Set<Held>();
/** True once the user has answered about closing the app, so the close is not asked about again. */
let closing = false;

/** Runs `then` once no scope holds a waiting change: each that holds one asks, in turn, and Cancel in any of them stops it. */
function askEachScope(then: () => void, asked: ReadonlySet<Held> = new Set()): void {
  const next = [...open].find((s) => !asked.has(s) && s.holds());
  if (next === undefined) then();
  else next.leave(() => askEachScope(then, new Set(asked).add(next)));
}

/**
 * Work that closes the app (installing an update): while a change waits for Apply anywhere, the user is asked first, and the work
 * runs only after Apply or Discard.
 */
export function beforeClosingTheApp(then: () => void): void {
  askEachScope(() => {
    closing = true;
    then();
  });
}

// Closing the app's window while a change waits asks first. Electron cancels a close that `beforeunload` refuses and shows no
// question of its own, so the scopes ask with their own window, and the app's window is closed again after the answer.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("beforeunload", (e) => {
    if (closing || ![...open].some((s) => s.holds())) return;
    e.preventDefault();
    e.returnValue = false;
    beforeClosingTheApp(() => window.otto.windowAction("close"));
  });
}

/**
 * A settings page or window: its changes wait for Apply. `name` is what the question about leaving calls it. `children` draws the
 * page, with `ApplyBar` where its Apply and Discard stand.
 */
export function Applying({ name, children }: { name: string; children: ReactNode }): ReactElement {
  const [changes, setChanges] = useState<ReadonlyMap<string, Change>>(new Map());
  const [refused, setRefused] = useState<ReadonlyMap<string, Refused>>(new Map());
  const [applying, setApplying] = useState(false);
  // What waits for the user's answer in the question about leaving, and the latest changes for the work that reads them later.
  const [asking, setAsking] = useState<(() => void) | null>(null);
  const latest = useRef(changes);
  latest.current = changes;
  const made = useRef(0);

  const put = useCallback((id: string, change: Omit<Change, "made"> | null): void => {
    setRefused((now) => {
      if (!now.has(id)) return now;
      const next = new Map(now);
      next.delete(id);
      return next;
    });
    setChanges((now) => {
      const before = now.get(id);
      if (change === null && before === undefined) return now;
      const next = new Map(now);
      if (change === null) next.delete(id);
      else next.set(id, { ...change, made: before?.made ?? (made.current += 1) });
      return next;
    });
  }, []);

  const ordered = useMemo(() => [...changes.values()].sort((a, b) => a.order - b.order || a.made - b.made), [changes]);

  const apply = useCallback(async (): Promise<boolean> => {
    const list = [...latest.current.entries()].sort(([, a], [, b]) => a.order - b.order || a.made - b.made);
    if (list.length === 0) return true;
    if (list.some(([, c]) => c.invalid !== null)) return false;
    setApplying(true);
    const failed = new Map<string, Refused>();
    try {
      // One at a time, in order: a later change may rest on an earlier one (a job's model on the default provider).
      for (const [id, change] of list) {
        let reason: string | null = null;
        try {
          reason = (await change.apply()) ?? null;
        } catch (e) {
          reason = e instanceof Error ? e.message : String(e);
        }
        if (reason !== null) failed.set(id, { name: change.name, reason });
      }
    } finally {
      setApplying(false);
    }
    // A change that was applied leaves the scope; one that was refused stays, with its reason, unless the user changed it meanwhile.
    // The latest changes are updated at once too, so work that runs right after Apply (closing the window) sees what is left.
    const left = (now: ReadonlyMap<string, Change>): ReadonlyMap<string, Change> => {
      const next = new Map(now);
      for (const [id, change] of list) if (!failed.has(id) && next.get(id) === change) next.delete(id);
      return next;
    };
    latest.current = left(latest.current);
    setChanges(left);
    setRefused(failed);
    return failed.size === 0;
  }, []);

  const discard = useCallback((): void => {
    for (const change of latest.current.values()) change.undo?.();
    latest.current = new Map();
    setChanges(new Map());
    setRefused(new Map());
  }, []);

  const leave = useCallback((then: () => void): void => {
    if (latest.current.size === 0) then();
    else setAsking(() => then);
  }, []);

  const scope = useMemo<Scope>(
    () => ({ draft: (id) => changes.get(id), put, changes: ordered, refused: [...refused.values()], applying, apply, discard, leave }),
    [changes, ordered, refused, applying, put, apply, discard, leave],
  );

  // While the page or window is open, closing the app asks it whether a change waits (beforeClosingTheApp). One fixed entry, since the
  // scope itself is made again at each change.
  useEffect(() => {
    const held: Held = { holds: () => latest.current.size > 0, leave };
    open.add(held);
    return () => {
      open.delete(held);
    };
  }, [leave]);

  // The work the answer opens: Apply goes on only when every change was applied; Discard always goes on.
  const answer = async (choice: "apply" | "discard" | "cancel"): Promise<void> => {
    const then = asking;
    setAsking(null);
    if (then === null || choice === "cancel") return;
    if (choice === "discard") discard();
    else if (!(await apply())) return;
    then();
  };

  return (
    <ScopeContext.Provider value={scope}>
      {children}
      {asking !== null && <LeaveQuestion name={name} changes={ordered} onAnswer={(choice) => void answer(choice)} />}
    </ScopeContext.Provider>
  );
}

/** A settings window whose changes wait for Apply: Apply and Discard stand at its foot, and closing it (the X, Escape) asks first while a change waits. */
export function ApplyingWindow(props: WindowProps): ReactElement {
  return (
    <Applying name={props.title}>
      <GuardedWindow {...props} />
    </Applying>
  );
}

interface WindowProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: "wide" | "small";
}

function GuardedWindow({ title, onClose, children, size }: WindowProps): ReactElement {
  const scope = useApplyScope();
  return (
    <SettingsWindow title={title} onClose={() => (scope === null ? onClose() : scope.leave(onClose))} foot={<ApplyBar />} {...(size === undefined ? {} : { size })}>
      {children}
    </SettingsWindow>
  );
}

/** The question about leaving with changes not applied: what they are, and Cancel, Discard and Apply. */
function LeaveQuestion({ name, changes, onAnswer }: { name: string; changes: readonly Change[]; onAnswer: (choice: "apply" | "discard" | "cancel") => void }): ReactElement {
  const invalid = changes.filter((c) => c.invalid !== null).map((c) => c.name);
  const invalidNames = invalid.length <= 1 ? invalid.join("") : `${invalid.slice(0, -1).join(", ")} and ${invalid.at(-1)}`;
  return (
    <SettingsWindow title="Apply your changes?" size="small" onClose={() => onAnswer("cancel")}>
      <div className="leave-question">
        <p>
          {name} has changes that are not applied:
        </p>
        <ul>
          {changes.map((c) => (
            <li key={`${c.name}/${c.made}`}>{c.name}</li>
          ))}
        </ul>
        {invalid.length > 0 && <p className="settings-problem">{invalidNames} cannot be applied as typed.</p>}
        <div className="action-row">
          <button type="button" className="quiet" onClick={() => onAnswer("cancel")}>
            Cancel
          </button>
          <button type="button" className="quiet" onClick={() => onAnswer("discard")}>
            Discard
          </button>
          <button type="button" className="primary" disabled={invalid.length > 0} onClick={() => onAnswer("apply")}>
            Apply
          </button>
        </div>
      </div>
    </SettingsWindow>
  );
}

/** For a page: leaving it by the side bar, Back or Forward asks first while a change waits for Apply. */
export function useAskBeforeLeaving(): void {
  const scope = useApplyScope();
  const holds = (scope?.changes.length ?? 0) > 0;
  const leave = scope?.leave;
  useEffect(() => {
    if (!holds || leave === undefined) return undefined;
    return setLeaveCheck((go) => {
      leave(go);
      return true;
    });
  }, [holds, leave]);
}

/**
 * Apply and Discard, at the foot of a settings page or window: always there, and pressable only while a change waits. A change that
 * was refused says why at the bar's left, and stays until it is applied or discarded.
 */
export function ApplyBar({ className = "" }: { className?: string }): ReactElement | null {
  const scope = useApplyScope();
  if (scope === null) return null;
  const none = scope.changes.length === 0;
  const invalid = scope.changes.some((c) => c.invalid !== null);
  return (
    <div className={`apply-bar action-row ${className}`.trim()}>
      <div className="row-start apply-said" role="status">
        {scope.refused.map((r) => (
          <p key={r.name} className="settings-problem">
            Not applied: {r.name}. {r.reason}
          </p>
        ))}
      </div>
      <button type="button" className="quiet" disabled={none || scope.applying} onClick={scope.discard}>
        Discard
      </button>
      <button type="button" className="primary" disabled={none || invalid || scope.applying} onClick={() => void scope.apply()}>
        {scope.applying ? "Applying…" : "Apply"}
      </button>
    </div>
  );
}

interface DraftOptions<T> {
  /** What the change is called where the user is asked about it. */
  name: string;
  /** Saves a value; resolves to why it was refused, or to nothing. It should resolve once the saved value the control reads is new. */
  save: (value: T) => Promise<string | null | void>;
  same?: (a: T, b: T) => boolean;
  /** Why a value cannot be saved, or null. */
  invalid?: (value: T) => string | null;
  order?: number;
  /** Shows a value somewhere outside the app's record while it waits (the graph behind the window); called again with the saved value on Discard. */
  preview?: (value: T) => void;
}

/**
 * A control's value: the waiting value while there is one, else `saved`; the way to change it; and, outside a scope, why the last
 * save was refused (in a scope the bar says it). In a scope the change waits for Apply; outside one it is saved at once, and the
 * control shows it until the save is done.
 */
export function useDraft<T>(id: string, saved: T, o: DraftOptions<T>): [T, (next: T) => void, string | null] {
  const { invalid } = o;
  const drafts = useDrafts<T>(id, () => saved, { ...o, name: () => o.name, save: (value) => o.save(value), ...(invalid === undefined ? {} : { invalid: (value: T) => invalid(value) }) });
  return [drafts.value(""), (next) => drafts.set("", next), drafts.problem];
}

/** A value being saved outside a scope: done once its save is, and the saved value the control read at that moment. */
interface Saving<T> {
  value: T;
  done: boolean;
  seen?: T;
}

interface DraftsOptions<T> extends Omit<DraftOptions<T>, "name" | "save" | "invalid"> {
  name: (key: string) => string;
  save: (value: T, key: string) => Promise<string | null | void>;
  invalid?: (value: T, key: string) => string | null;
}

/** Many controls of one kind, each under its own key (a job's row in Models by job, a section's tick in Studied before). */
export function useDrafts<T>(prefix: string, saved: (key: string) => T, o: DraftsOptions<T>): { value: (key: string) => T; set: (key: string, next: T) => void; problem: string | null } {
  const scope = useApplyScope();
  const same = o.same ?? Object.is;
  const idOf = (key: string): string => (key === "" ? prefix : `${prefix}/${key}`);
  // Outside a scope: the values being saved, and why the last save was refused. A value is shown until the saved value the control
  // reads has caught up with it, so the control never shows the old value for a moment; once saved, it gives way to any newer change.
  const [saving, setSaving] = useState<ReadonlyMap<string, Saving<T>>>(new Map());
  const [problem, setProblem] = useState<string | null>(null);
  const latestSaved = useRef(saved);
  latestSaved.current = saved;
  const over = (key: string, s: Saving<T>): boolean => s.done && (same(saved(key), s.value) || !same(saved(key), s.seen as T));
  useEffect(() => {
    if ([...saving].some(([key, s]) => over(key, s))) setSaving((now) => new Map([...now].filter(([key, s]) => !over(key, s))));
  });
  const value = (key: string): T => {
    const waitingValue = scope?.draft(idOf(key));
    if (waitingValue !== undefined) return waitingValue.value as T;
    const s = saving.get(key);
    return s !== undefined && !over(key, s) ? s.value : saved(key);
  };
  const set = (key: string, next: T): void => {
    const reason = o.invalid?.(next, key) ?? null;
    const was = saved(key);
    if (scope === null) {
      const mine: Saving<T> = { value: next, done: false };
      setSaving((now) => new Map(now).set(key, mine));
      setProblem(reason);
      if (reason !== null) return;
      void o.save(next, key).then(
        (refused) => {
          setProblem(refused ?? null);
          setSaving((now) => {
            if (now.get(key) !== mine) return now;
            const after = new Map(now);
            // A refused value goes; a saved one stays until the control's saved value shows it.
            if (refused !== null && refused !== undefined) after.delete(key);
            else after.set(key, { ...mine, done: true, seen: latestSaved.current(key) });
            return after;
          });
        },
        (e: unknown) => {
          setProblem(e instanceof Error ? e.message : String(e));
          setSaving((now) => {
            if (now.get(key) !== mine) return now;
            const after = new Map(now);
            after.delete(key);
            return after;
          });
        },
      );
      return;
    }
    o.preview?.(next);
    if (same(next, was)) {
      scope.put(idOf(key), null);
      return;
    }
    const { preview } = o;
    const undo = preview === undefined ? {} : { undo: (): void => preview(was) };
    scope.put(idOf(key), { name: o.name(key), order: o.order ?? 1, value: next, invalid: reason, apply: () => o.save(next, key), ...undo });
  };
  return { value, set, problem };
}

/**
 * Work that reads the settings, such as planning Practice: the waiting changes are applied first, and the work runs only when every
 * one of them was applied. Outside a scope it runs at once.
 */
export function useApplyFirst(): (() => Promise<boolean>) | undefined {
  const scope = useApplyScope();
  return scope !== null && scope.changes.length > 0 ? scope.apply : undefined;
}
