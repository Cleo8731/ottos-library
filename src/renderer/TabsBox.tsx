// A row of tabs over one box that holds the chosen tab (docs/design-rules.md, section 0.3, "Tabs" and "Parts that stay in view").
// The box is as long as its content and the page it stands on scrolls as a whole; the row of tabs stays at the top of the page, and
// a table inside the box keeps its head right under it (plan-yes.css). Each tab keeps its place: every tab stays on the page while
// another is shown, so what was typed in it is still there, and the page goes back to where that tab was scrolled to. A course
// plan's yes page and a course's Materials are built from it.
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import "./courses/plan-yes.css";

export interface TabSpec<T extends string> {
  id: T;
  label: string;
  /** How many rows the tab holds, shown in brackets after its name. */
  count?: number;
  /** A small mark after the name for a state the user should see from another tab: work that runs, or something that failed. */
  mark?: ReactNode;
  /** What stands alone between the tabs and the box while this tab is shown: the place to drop files, which is never set inside another box. */
  above?: ReactNode;
  body: ReactNode;
  /** False for a tab whose content is an older part, which the design rules' check does not read yet. */
  rules?: boolean;
}

interface Props<T extends string> {
  tabs: readonly TabSpec<T>[];
  /** The tab shown. The caller keeps it (lasting.ts), so the page is as the user left it. */
  shown: T;
  onShow: (id: T) => void;
  /** What the tabs are, for a screen reader: "Parts of the plan". */
  label: string;
}

/** The nearest part around an element that scrolls: the page the box is on. */
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let e = el?.parentElement ?? null; e !== null; e = e.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(e).overflowY)) return e;
  }
  return null;
}

export function TabsBox<T extends string>({ tabs, shown, onShow, label }: Props<T>): ReactElement {
  const tabsId = useId();
  const tabId = (id: T): string => `${tabsId}-tab-${id}`;
  const panelId = (id: T): string => `${tabsId}-panel-${id}`;
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // The height of the bar of tabs is kept in a style property (`--plan-bar-h`), so a table's head can stay in view right under the
  // bar whatever the bar's height is (its tabs wrap in a narrow window).
  useLayoutEffect(() => {
    const r = root.current;
    const b = bar.current;
    if (r === null || b === null) return undefined;
    const set = (): void => r.style.setProperty("--plan-bar-h", `${b.getBoundingClientRect().height}px`);
    set();
    const watch = new ResizeObserver(set);
    watch.observe(b);
    return () => watch.disconnect();
  }, []);

  // Where the page was scrolled to in each tab, for as long as the page is open, so a tab is as the user left it.
  const places = useRef(new Map<T, number>());
  function show(to: T): void {
    const scroller = scrollerOf(root.current);
    if (scroller !== null) places.current.set(shown, scroller.scrollTop);
    onShow(to);
  }
  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current);
    if (scroller === null || bar.current === null || box.current === null) return;
    // A tab not seen yet starts at its top: the page is scrolled no further than where the bar of tabs reaches the top of the window.
    const start = box.current.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - bar.current.offsetHeight;
    scroller.scrollTop = places.current.get(shown) ?? Math.min(scroller.scrollTop, start);
  }, [shown]);

  function onKey(e: KeyboardEvent): void {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const at = tabs.findIndex((t) => t.id === shown);
    const to = tabs[(at + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]?.id ?? shown;
    show(to);
    document.getElementById(tabId(to))?.focus();
  }

  return (
    <div className="tabs-box" ref={root}>
      <div className="plan-tabs-bar top-bar" ref={bar} data-design-rules>
        <div className="plan-tabs-row">
          <div className="settings-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" id={tabId(t.id)} className="settings-tab plan-tab" aria-selected={t.id === shown} aria-controls={panelId(t.id)} tabIndex={t.id === shown ? 0 : -1} onClick={() => show(t.id)}>
                {t.label}
                {t.count !== undefined && <span className="plan-count">({t.count})</span>}
                {t.mark}
              </button>
            ))}
          </div>
        </div>
      </div>
      {tabs.map((t) => t.id === shown && t.above !== undefined && <div key={t.id} className="tabs-above">{t.above}</div>)}
      <div className="plan-box" ref={box}>
        {tabs.map((t) => (
          <div key={t.id} id={panelId(t.id)} role="tabpanel" aria-labelledby={tabId(t.id)} className="plan-panel" hidden={t.id !== shown} data-design-rules={t.rules === false ? undefined : ""}>
            {t.body}
          </div>
        ))}
      </div>
    </div>
  );
}
