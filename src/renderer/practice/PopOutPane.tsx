// One side of an item (the problem, or the user's work) that can be drawn in a window of its own (the user, 2026-12-06), to sit on a
// second screen or beside another app. A small button at the side's top right opens the window; the same place in the window has the
// button that brings the side back, and closing the window brings it back too. Leaving the item closes the window (ItemView).
//
// The side's content is rendered once, through a portal, into a container element this component owns, and the container is moved
// between its place in the item's layout and the pop-out's page. Moving the element, not rendering it again, keeps everything in it as it
// was: typed text, the cursor's place, handwriting and its undo steps. React keeps running in the app's window and draws into the pop-out
// (an empty page of the same origin), so the pop-out runs no script of its own. It is given the app's style sheets and a copy of the
// attributes on the app's root (the theme, the text size), kept in step while it is open.
import { SquareArrowDownLeft, SquareArrowOutUpRight } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { POP_OUT_PREFIX } from "../../shared/pop-out.ts";
import { BarSlotProvider, useBarSlot } from "../BottomBar.tsx";
import { FindBar } from "../find/FindBar.tsx";
import { HostWindowProvider, type Host } from "../host-window.ts";
import { useScrollPlace } from "../scroll-place.ts";

export type Side = "problem" | "work";

/**
 * Opens the empty window a side is drawn in, or brings it forward if it is open already. Call it in the click that asks for it. The main
 * process sets the window's size and lets the app open no other window (src/main/index.ts).
 */
export function openPopOut(side: Side): Window | null {
  return window.open("about:blank", POP_OUT_PREFIX + side);
}

/**
 * Makes the pop-out's page look like the app's: the app's style sheets (with the app's address as the base, so their fonts and pictures
 * load), and the root's attributes copied now and whenever they change. Returns what undoes it. The note window (NoteWindow.tsx) is
 * dressed the same way.
 */
export function dress(popOut: Window, title: string): () => void {
  const doc = popOut.document;
  doc.title = title;
  const added: Node[] = [];
  const base = doc.createElement("base");
  base.href = document.baseURI;
  added.push(base);
  for (const sheet of document.head.querySelectorAll('link[rel="stylesheet"], style')) added.push(doc.importNode(sheet, true));
  doc.head.append(...added);
  const copyRoot = (): void => {
    const root = doc.documentElement;
    for (const a of [...root.attributes]) root.removeAttribute(a.name);
    for (const a of document.documentElement.attributes) root.setAttribute(a.name, a.value);
    // The pop-out has Windows' own title bar, so it needs no strip for one.
    root.style.setProperty("--title-bar-h", "0px");
  };
  copyRoot();
  const watch = new MutationObserver(copyRoot);
  watch.observe(document.documentElement, { attributes: true });
  return () => {
    watch.disconnect();
    for (const node of added) node.parentNode?.removeChild(node);
  };
}

interface Props {
  side: Side;
  /** The side's own class (item-side, item-work), given to the container its content is drawn in. */
  className: string;
  /** The pop-out window while the side is drawn in it; null while it is in the item's layout. */
  popOut: Window | null;
  /** The pop-out's title, which the taskbar shows. */
  title: string;
  /** The side in words for the buttons: "the problem", "your work". */
  what: string;
  /** The side has a bar of its own in the pop-out, for the buttons the item's bar holds for it (the work's final answer and Submit). */
  withBar?: boolean;
  onPopOut: () => void;
  /** The side is asked back, by its button in the pop-out or by the pop-out being closed. */
  onBringBack: () => void;
  /**
   * What a side that scrolls shows, so it keeps where it was scrolled to (scroll-place.ts): Back and Forward, and the side bar, bring
   * the problem back where it was read, and a new problem starts at its top.
   */
  place?: string;
  children: ReactNode;
}

export function PopOutPane({ side, className, popOut, title, what, withBar = false, onPopOut, onBringBack, place, children }: Props): ReactElement {
  const [container] = useState(() => document.createElement("div"));
  container.className = className;
  /** Where the container sits in the item's layout, and where it sits in the pop-out. */
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [away, setAway] = useState<HTMLDivElement | null>(null);
  /** The right end of the pop-out's own bar, when it has one. */
  const [awayBar, setAwayBar] = useState<HTMLDivElement | null>(null);
  /** The pop-out's page, once it is dressed: what its own part is drawn into. */
  const [page, setPage] = useState<HTMLElement | null>(null);
  const itemBar = useBarSlot();
  const bringBack = useRef(onBringBack);
  bringBack.current = onBringBack;
  const dockRef = useRef(dock);
  dockRef.current = dock;

  useLayoutEffect(() => {
    if (popOut === null) {
      setPage(null);
      return undefined;
    }
    const undress = dress(popOut, title);
    setPage(popOut.document.body);
    let gone = false;
    const closed = (): void => {
      if (gone) return;
      gone = true;
      // The content comes home before the pop-out's page is taken down.
      dockRef.current?.append(container);
      bringBack.current();
    };
    popOut.addEventListener("pagehide", closed);
    // A guard in case the page goes without saying so: the window is checked once a second while it is open.
    const check = setInterval(() => {
      if (popOut.closed) closed();
    }, 1000);
    return () => {
      clearInterval(check);
      popOut.removeEventListener("pagehide", closed);
      undress();
    };
  }, [popOut, title, container]);

  // The container goes where the side is now; this runs after every render, and moves it only when its place has changed.
  useLayoutEffect(() => {
    const place = popOut !== null ? away : dock;
    if (place !== null && container.parentNode !== place) place.append(container);
  });

  // The container scrolls; its place is put back once it stands in the item's layout, after the effect above has moved it there.
  const box = useMemo(() => ({ current: container }), [container]);
  useScrollPlace(box, dock === null ? null : (place ?? null), { keep: place === undefined ? undefined : `scroll/${place}` });

  const content = (
    <HostWindowProvider value={(popOut as Host | null) ?? window}>
      <BarSlotProvider value={popOut !== null && withBar ? awayBar : itemBar}>{children}</BarSlotProvider>
    </HostWindowProvider>
  );

  return (
    <>
      <div className={`item-pane item-pane-${side}`} hidden={popOut !== null}>
        <div className="item-pane-slot" ref={setDock} />
        <button type="button" className="item-pane-pop" title={`Open ${what} in its own window`} aria-label={`Open ${what} in its own window`} onClick={onPopOut}>
          <SquareArrowOutUpRight size={16} aria-hidden="true" />
        </button>
      </div>
      {createPortal(content, container)}
      {page !== null &&
        createPortal(
          <main className="screen practice-page pop-out-page">
            <div className="panel panel-pad glass item-panel">
              <div className={`item-layout pop-out-layout${withBar ? " with-bar" : ""}`}>
                <div className={`item-pane item-pane-${side}`}>
                  <div className="item-pane-slot" ref={setAway} />
                  <button type="button" className="item-pane-pop" title={`Put ${what} back in the main window`} aria-label={`Put ${what} back in the main window`} onClick={onBringBack}>
                    <SquareArrowDownLeft size={16} aria-hidden="true" />
                  </button>
                </div>
                {withBar && (
                  <div className="item-bar">
                    <div className="item-bar-start" />
                    <div className="item-bar-end">
                      <div ref={setAwayBar} className="item-bar-work" />
                    </div>
                  </div>
                )}
              </div>
            </div>
            <HostWindowProvider value={popOut as Host | null}>
              <FindBar />
            </HostWindowProvider>
          </main>,
          page,
        )}
    </>
  );
}
