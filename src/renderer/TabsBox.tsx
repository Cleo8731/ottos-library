// A row of tabs over one box that holds the chosen tab (docs/design-rules.md, section 0.3, "Tabs" and "Parts that stay in view").
// The page it stands on does not scroll: the page's title, the row of tabs and the buttons under the box stay where they are, and
// the chosen tab scrolls inside the box, which is as tall as its content up to the room the page leaves it (the user, 2026-12-14).
// A table inside the box keeps its head at the box's top (plan-yes.css), and the box never rests on half a row (whole-rows.ts). Each tab keeps its place: every tab stays on the page
// while another is shown, so what was typed in it is still there, and the box goes back to where that tab was scrolled to, also
// after the user has left the page and come back (scroll-place.ts). A course plan's yes page, a Practice plan's, a course's
// Materials and its Timetable are built from it.
import { useId, useRef, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import "./courses/plan-yes.css";
import { useScrollPlace } from "./scroll-place.ts";
import { useWholeRows } from "./whole-rows.ts";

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
  /** What the page is, with its course, so each tab's place is its own: "plan/la/course". */
  place: string;
}

export function TabsBox<T extends string>({ tabs, shown, onShow, label, place }: Props<T>): ReactElement {
  const tabsId = useId();
  const tabId = (id: T): string => `${tabsId}-tab-${id}`;
  const panelId = (id: T): string => `${tabsId}-panel-${id}`;
  const box = useRef<HTMLDivElement>(null);

  // Where the box was scrolled to in each tab, kept past the page, so a tab is as the user left it. A tab not seen yet starts at its top.
  const tabPlace = `tabs/${place}/${shown}`;
  useScrollPlace(box, tabPlace, { keep: `scroll/${tabPlace}` });
  useWholeRows(box);

  function onKey(e: KeyboardEvent): void {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const at = tabs.findIndex((t) => t.id === shown);
    const to = tabs[(at + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]?.id ?? shown;
    onShow(to);
    document.getElementById(tabId(to))?.focus();
  }

  return (
    <div className="tabs-box">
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
