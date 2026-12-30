// The find bar: Ctrl+F on any page, in any window over it, and in a window popped out of the app opens a small bar at the top right,
// in the title strip, where it covers nothing. It marks every place on the page where the words stand and goes from one to the next (find-page.ts). Enter or F3
// goes on, with Shift back, and Escape closes it. The words stay in it for the next time, selected, so typing writes over them.
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { useHostWindow, type Host } from "../host-window.ts";
import { ICON } from "../icons.tsx";
import { usePlaceName } from "../nav.ts";
import { PageSearch, scopeOf, type Found } from "./find-page.ts";
import "./find.css";

/** The words looked for last, in whichever window; kept while the app runs. */
let lastWords = "";

/** One for each window: the app's own, and each one popped out of it. */
export function FindBar(): ReactElement | null {
  const host = useHostWindow();
  /** What is searched while the bar is open: the page, or the window over it. The bar stands in it, since nothing outside a dialog can be pressed. */
  const [scope, setScope] = useState<HTMLElement | null>(null);
  /** Goes up at each press of Ctrl+F while the bar is open, which selects its words again. */
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f") return;
      e.preventDefault();
      e.stopPropagation();
      setScope(scopeOf(host.document));
      setAsked((n) => n + 1);
    };
    // Before anything on the page hears it: a field that is being typed in would take the key.
    host.addEventListener("keydown", onKey, true);
    return () => host.removeEventListener("keydown", onKey, true);
  }, [host]);

  return scope === null ? null : <Bar key={scope === host.document.body ? "page" : "window"} host={host} scope={scope} asked={asked} onClosed={() => setScope(null)} />;
}

function Bar({ host, scope, asked, onClosed }: { host: Host; scope: HTMLElement; asked: number; onClosed: () => void }): ReactElement {
  const [words, setWords] = useState(lastWords);
  const [found, setFound] = useState<Found>({ count: 0, at: 0 });
  const bar = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const search = useRef<PageSearch | null>(null);
  /** Where the keyboard was before the bar took it. */
  const before = useRef<Element | null>(null);
  const closed = useRef(onClosed);
  closed.current = onClosed;

  // Another page of the app was opened: the bar goes, as it was for the page that was left.
  const place = usePlaceName();
  const opened = useRef(place);
  useEffect(() => {
    if (host === window && place !== opened.current) closed.current();
  }, [host, place]);

  useEffect(() => {
    if (bar.current === null) return undefined;
    before.current = host.document.activeElement;
    const now = new PageSearch(host, scope, bar.current, setFound, () => closed.current());
    search.current = now;
    return () => {
      // Closed by its own keys it has ended already (close, below).
      if (search.current === now) now.end(false);
      search.current = null;
    };
  }, [host, scope]);

  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, [asked]);

  // The words of the last time are looked for as the bar opens. In a later task: a search opens folds at once, which an effect may not.
  useEffect(() => {
    const timer = host.setTimeout(() => search.current?.look(lastWords));
    return () => host.clearTimeout(timer);
  }, [host, scope]);

  function change(next: string): void {
    setWords(next);
    lastWords = next;
    search.current?.look(next);
  }

  /** Closes the bar. The match the user was at stays in view, selected, and the keyboard goes back to where it was. */
  function close(): void {
    const at = search.current?.end(true) ?? null;
    search.current = null;
    const back = before.current;
    if (back instanceof host.HTMLElement && back !== host.document.body && back.isConnected) back.focus({ preventScroll: true });
    if (at !== null) {
      const chosen = host.getSelection();
      chosen?.removeAllRanges();
      chosen?.addRange(at);
    }
    onClosed();
  }

  function onKeyDown(e: ReactKeyboardEvent): void {
    // Back and forward (Alt with an arrow) are the app's own; every other key is the bar's, and the page behind it hears none.
    if (e.altKey) return;
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") close();
    else if (e.key === "F3" || (e.key === "Enter" && e.target === field.current)) search.current?.step(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
  }

  const none = found.count === 0;
  return createPortal(
    <div ref={bar} className={host === window ? "find-bar" : "find-bar is-away"} role="search" aria-label="Find on this page" data-find="" onKeyDown={onKeyDown}>
      <input ref={field} type="text" className="find-field" placeholder="Find" aria-label="Find" autoComplete="off" spellCheck={false} value={words} onChange={(e) => change(e.target.value)} />
      <span className="find-count" role="status">
        {words.trim() === "" ? "" : none ? "No matches" : `${found.at} of ${found.count}`}
      </span>
      <span className="find-buttons">
        <button type="button" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={none} onClick={() => search.current?.step(-1)}>
          <ChevronUp {...ICON} size={16} />
        </button>
        <button type="button" aria-label="Next match" title="Next (Enter)" disabled={none} onClick={() => search.current?.step(1)}>
          <ChevronDown {...ICON} size={16} />
        </button>
        <button type="button" aria-label="Close the find bar" title="Close (Esc)" onClick={close}>
          <X {...ICON} size={16} />
        </button>
      </span>
    </div>,
    scope,
  );
}
