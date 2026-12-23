// A row of tabs over one box that holds the chosen tab (docs/design-rules.md, section 0.3, "Tabs" and "Parts that stay in view").
// The page it stands on does not scroll: the page's title, the row of tabs and the buttons under the box stay where they are, and
// the chosen tab scrolls inside the box, which is as tall as its content up to the room the page leaves it (the user, 2026-12-14).
// A table inside the box keeps its head at the box's top (plan-yes.css), and the box snaps to whole rows (whole-rows.ts). Each tab keeps its place: every tab stays on the page
// while another is shown, so what was typed in it is still there, and the box goes back to where that tab was scrolled to, also
// after the user has left the page and come back (scroll-place.ts). A course plan's yes page, a Practice plan's, a course's
// Materials and its Timetable are built from it.
//
// A tab that holds more than its table (`unboxed`) has no box round it: each thing in it has its own edge, and all of it scrolls
// together. There the page scrolls in the tab's stead when what stands over the tabs leaves the tab too little room (tab-room.ts).
//
// A page with one table that its title already names has the box alone, with no row of tabs over it (`hasTabs` false).
import { useId, useRef, type CSSProperties, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import "./courses/plan-yes.css";
import { useScrollPlace } from "./scroll-place.ts";
import { usePageScroll } from "./tab-room.ts";
import { useWholeRows } from "./whole-rows.ts";

export interface TabSpec<T extends string> {
  id: T;
  label: string;
  /** How many rows the tab holds, shown in brackets after its name. */
  count?: number;
  /** A small mark after the name for a state the user should see from another tab: work that runs, or something that failed. */
  mark?: ReactNode;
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
  /** What the page is, with its course, so each tab's place is its own: "plan/la/course". */
  place: string;
  /** True when a tab holds things with edges of their own, such as a place to drop files over a table, and so has no box round it. */
  unboxed?: boolean;
  /** False for a page with one table that its title already names. */
  hasTabs?: boolean;
}

export function TabsBox<T extends string>({ tabs, shown, onShow, label, place, unboxed = false, hasTabs = true }: Props<T>): ReactElement {
  const tabsId = useId();
  const tabId = (id: T): string => `${tabsId}-tab-${id}`;
  const panelId = (id: T): string => `${tabsId}-panel-${id}`;
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const { page, bar, tabsStart } = usePageScroll(root, box, unboxed);
  const inPage = bar !== null;

  // Where the box was scrolled to in each tab, kept past the page, so a tab is as the user left it. A tab not seen yet starts at its top.
  // While the page scrolls, a tab's place is how much of it has gone under the row of tabs, so it is the same place in both cases.
  const tabPlace = `tabs/${place}/${shown}`;
  useScrollPlace(inPage ? page : box, tabPlace, { keep: `scroll/${tabPlace}`, from: inPage ? tabsStart : undefined });
  useWholeRows(box, inPage);

  function onKey(e: KeyboardEvent): void {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const at = tabs.findIndex((t) => t.id === shown);
    const to = tabs[(at + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]?.id ?? shown;
    onShow(to);
    document.getElementById(tabId(to))?.focus();
  }

  return (
    <div className={`tabs-box${unboxed ? " unboxed" : ""}${inPage ? " in-page" : ""}`} ref={root} style={inPage ? ({ "--plan-bar-h": `${bar}px` } as CSSProperties) : undefined}>
      {hasTabs && (
        <div className="plan-tabs-bar top-bar" data-design-rules>
          <div className="plan-tabs-row">
            <div className="settings-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
              {tabs.map((t) => (
                <button key={t.id} type="button" role="tab" id={tabId(t.id)} className="settings-tab plan-tab" aria-selected={t.id === shown} aria-controls={panelId(t.id)} tabIndex={t.id === shown ? 0 : -1} onClick={() => onShow(t.id)}>
                  {t.label}
                  {t.count !== undefined && <span className="plan-count">({t.count})</span>}
                  {t.mark}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <div className={unboxed ? "tab-scroll" : "plan-box"} ref={box}>
        {tabs.map((t) => (
          <div key={t.id} id={panelId(t.id)} role={hasTabs ? "tabpanel" : "group"} aria-labelledby={hasTabs ? tabId(t.id) : undefined} aria-label={hasTabs ? undefined : label} className="plan-panel" hidden={t.id !== shown} data-design-rules={t.rules === false ? undefined : ""}>
            {t.body}
          </div>
        ))}
      </div>
    </div>
  );
}
