// The Library settings window's body: two tabs. Courses holds one course's settings, with a drop-down for the course; Graph holds
// the graph's layout and display. The side bar's three dots beside Library open it, as do a course's three dots (Course
// settings). The tab and the course are kept by the app (library-state.ts), so the window opens where it was left, or where the
// press that opened it pointed.
import { useEffect } from "react";
import { CourseSettings } from "../courses/CourseSettings.tsx";
import { WRITE_FIELDS } from "../courses/Progress.tsx";
import { KeptScroll } from "../KeptScroll.tsx";
import { forgetLastingUnder } from "../lasting.ts";
import { GraphSettingsTab } from "./GraphSettingsPanel.tsx";
import { useSettingsAt, type SettingsAt } from "./library-state.ts";
import "../settings/settings.css";
import "./library.css";

const TABS: readonly { id: SettingsAt["tab"]; label: string }[] = [
  { id: "courses", label: "Courses" },
  { id: "graph", label: "Graph" },
];

export function LibrarySettings() {
  const [at, setAt] = useSettingsAt();
  useEffect(() => () => forgetLastingUnder(WRITE_FIELDS), []);
  const pick = (tab: SettingsAt["tab"]): void => setAt((now) => ({ ...now, tab }));
  // The arrow keys move between the tabs, as in a row of tabs anywhere.
  function onKeyDown(e: React.KeyboardEvent): void {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const to = at.tab === "courses" ? "graph" : "courses";
    pick(to);
    document.getElementById(`library-settings-tab-${to}`)?.focus();
  }
  return (
    <>
      <div className="settings-tabs" role="tablist" aria-label="Library settings" onKeyDown={onKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`library-settings-tab-${t.id}`}
            className="settings-tab"
            aria-selected={t.id === at.tab}
            aria-controls="library-settings-panel"
            tabIndex={t.id === at.tab ? 0 : -1}
            onClick={() => pick(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="library-settings-panel" role="tabpanel" aria-labelledby={`library-settings-tab-${at.tab}`}>
        {at.tab === "courses" ? (
          <CourseSettings course={at.course} onPick={(code) => setAt((now) => ({ ...now, course: code }))} />
        ) : (
          <KeptScroll className="library-settings-scroll" place="library/settings/graph" keep>
            <GraphSettingsTab />
          </KeptScroll>
        )}
      </div>
    </>
  );
}
