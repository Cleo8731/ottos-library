// Settings: a row of tabs, each a section of the app's settings. About you holds the user's paragraph about themselves (M2),
// which every plan and every written text is shaped by. LLM holds every choice about the models: the default provider with each
// provider's state and sign-in, which model, at what effort, does each job (R12), whether a text names the model that wrote it, and
// the usage stop. Checking code, Microphone, Advanced, Study record (save and replace the whole study record as a zip) and
// Installation (the app's version and its updates) are the other tabs. A change on any tab waits for Apply, at the page's foot
// (applying.tsx, the user, 2026-12-17); leaving the page with one not applied asks first.
import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { TriangleAlert } from "lucide-react";
import { PROVIDER_LABEL, type ProviderName, type UsageCostView, type UsageState } from "../../shared/settings.ts";
import { Applying, ApplyBar, useApplyScope, useDraft } from "../applying.tsx";
import { setLeaveCheck } from "../nav.ts";
import { HelpTip } from "../HelpTip.tsx";
import { useActions, useLasting } from "../lasting.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { useSignIn } from "../signin/SignInControls.tsx";
import { useUpdates } from "../updates/Updates.tsx";
import { destinationOf, pointAt } from "../banner-target.ts";
import { effortAfterModelChange, useModelSettings } from "../model-settings.ts";
import { ProviderPart, providersInUse } from "../providers/Providers.tsx";
import { AboutYouSection } from "./AboutYouSection.tsx";
import { AdvancedSection } from "./AdvancedSection.tsx";
import { CheckingSection, useCheckingBusy } from "./CheckingSection.tsx";
import { DictationSection } from "./DictationSection.tsx";
import { LogSection } from "./LogSection.tsx";
import { InstallationSection } from "./InstallationSection.tsx";
import { ModelsByJob, ModelsByJobView, type ModelsByJobProps } from "./ModelsByJob.tsx";
import { StudyRecordSection } from "./StudyRecordSection.tsx";
import { BylineSwitch } from "./BylineSwitch.tsx";
import { KeptScroll } from "../KeptScroll.tsx";
import "./settings.css";
import { PageTitle } from "../ModeMark.tsx";

export { effortAfterModelChange };

/** The models' table and the byline switch for a given state. */
export function SettingsView(props: ModelsByJobProps) {
  return (
    <>
      <ModelsByJobView {...props} />
      <BylineSwitch />
    </>
  );
}

/** A cost as a sentence part: "0.4%", "12%", or "under 0.1%". */
function costPercent(p: number): string {
  if (p > 0 && p < 0.05) return "under 0.1%";
  return `${p < 10 ? Math.round(p * 10) / 10 : Math.round(p)}%`;
}

/** One window's cost of a call: "about 0.4% of your 5-hour window", or why there is no figure yet. */
function costPart(fig: UsageCostView["fiveHour"], windowName: string): string | null {
  if (fig === null) return null;
  return fig.percent === null ? `too little to measure yet in your ${windowName}` : `about ${costPercent(fig.percent)} of your ${windowName}`;
}

function resetText(iso: string | null): string {
  if (iso === null) return "reset time not known";
  const at = new Date(iso);
  const sameDay = at.toDateString() === new Date().toDateString();
  return `resets ${at.toLocaleString([], sameDay ? { hour: "numeric", minute: "2-digit" } : { weekday: "long", hour: "numeric", minute: "2-digit" })}`;
}

/** The two percents of the usage stop as typed. */
export interface UsageTyped {
  five: string;
  weekly: string;
}

function badPercent(text: string): boolean {
  const n = Number(text);
  return text.trim() === "" || !Number.isFinite(n) || n < 1 || n > 100;
}

/** Why the typed percents cannot be saved, in the words of the check in plan-usage.ts, or null. */
export function usageTypedProblem(typed: UsageTyped): string | null {
  if (badPercent(typed.five)) return "Enter a number from 1 to 100 for the 5-hour window.";
  if (badPercent(typed.weekly)) return "Enter a number from 1 to 100 for the weekly windows.";
  return null;
}

interface UsageViewProps {
  usage: UsageState;
  /** The percents as typed: what waits for Apply, or the saved ones. */
  typed: UsageTyped;
  onType: (typed: UsageTyped) => void;
  onReadNow: () => void;
  reading?: boolean;
  readError?: string | null;
}

/** A window's name where it starts a line: "Weekly window". */
const asStart = (label: string): string => `${label.charAt(0).toUpperCase()}${label.slice(1)}`;

/** The usage stop: its two percents, the newest readings with their reset times, and what one call of each kind uses. */
export function UsageView({ usage, typed, onType, onReadNow, reading = false, readError }: UsageViewProps) {
  // With one provider in use its name is said once, in the heading; with several, each window's line names its own.
  const one = usage.providers.length === 1 ? (usage.providers[0] as ProviderName) : null;
  const unread = usage.providers.filter((p) => !usage.windows.some((w) => w.provider === p) && !usage.problems.some((x) => x.provider === p));
  return (
    <>
      <h2 className="settings-heading">
        {one === null ? "Usage" : `${PROVIDER_LABEL[one]} usage`}
        <HelpTip
          label="About: the usage stop"
          tip="At either limit, new background work pauses on that plan until the window resets. Work in progress, requests you make yourself and other plans are unaffected."
        />
      </h2>
      <h3 className="settings-usage-sub">Pause background work at</h3>
      <div className="settings-usage-fields">
        {(["five", "weekly"] as const).map((key) => {
          const id = `usage-${key}`;
          const bad = badPercent(typed[key]);
          return (
            <div key={key} className="settings-field">
              <label htmlFor={id}>{key === "five" ? "5-hour window (%)" : "Any weekly window (%)"}</label>
              <input id={id} type="number" min={1} max={100} step="any" value={typed[key]} aria-invalid={bad}
                aria-describedby={bad ? `${id}-error` : undefined} onChange={(e) => onType({ ...typed, [key]: e.target.value })} />
              {bad && <span id={`${id}-error`} className="settings-problem" role="alert">Enter a number from 1 to 100.</span>}
            </div>
          );
        })}
      </div>
      <h3 className="settings-usage-sub">Your usage now</h3>
      {usage.windows.length > 0 && (
        <ul className="settings-usage-windows">
          {usage.windows.map((w) => (
            <li key={`${w.provider}/${w.label}`}>
              <strong>{one === null ? `${PROVIDER_LABEL[w.provider]}, ${w.label}` : asStart(w.label)}</strong>: {Math.round(w.percent * 10) / 10}% used, {resetText(w.resetsAt)}
            </li>
          ))}
        </ul>
      )}
      {/* A provider whose usage could not be read says why; one with older figures says they may be out of date. */}
      {usage.problems.map((x) => (
        <p key={x.provider} className={usage.windows.some((w) => w.provider === x.provider) ? "settings-codex problem" : "settings-codex"}>
          {x.text}
          {usage.windows.some((w) => w.provider === x.provider) ? " These figures may be out of date." : ""}
        </p>
      ))}
      {unread.map((p) => (
        <p key={p} className="settings-codex">
          The app has not read your {PROVIDER_LABEL[p]} usage yet.
        </p>
      ))}
      <WorkButton className="quiet settings-refresh" working={reading} failed={!!readError || usage.problems.length > 0} workingLabel="Checking…" doneLabel="Checked" onClick={onReadNow}>
        Check usage
      </WorkButton>
      {readError && <WorkError>{readError}</WorkError>}
      {usage.costs.length > 0 && (
        <>
          <h3 className="settings-usage-sub">
            What one call uses
            <HelpTip
              label="About: these figures"
              place="above-start"
              tip="These are measured on Claude's plan only, and they are rough. Each call's rise in the windows is divided by how many of the app's calls ran with it. A figure gets better with more calls, and anything else you do in Claude at the same time adds to it."
            />
          </h3>
          <ul className="settings-usage-costs">
            {usage.costs.map((c) => {
              const parts = [costPart(c.fiveHour, "5-hour window"), costPart(c.weekly, "weekly window")].filter((p): p is string => p !== null);
              return (
                <li key={c.job}>
                  {c.label} uses {parts.join(" and ")} <span className="muted">(from {c.calls} {c.calls === 1 ? c.noun[0] : c.noun[1]})</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}

function UsageSection() {
  // Keep the previous reading in place while refreshing it so a return to the last fields
  // can restore the full scroll distance before the new readings arrive.
  const [usage, setUsage] = useLasting<UsageState | null>("settings/usage", null);
  const savedTyped: UsageTyped = { five: String(usage?.limits.fiveHour ?? ""), weekly: String(usage?.limits.weekly ?? "") };
  const [typed, setTyped] = useDraft<UsageTyped>("llm/usage", savedTyped, {
    name: "Usage stop",
    same: (a, b) => Number(a.five) === Number(b.five) && Number(a.weekly) === Number(b.weekly) && a.five.trim() !== "" && a.weekly.trim() !== "",
    invalid: usageTypedProblem,
    save: async (t) => {
      const r = await window.otto.saveUsageLimits(Number(t.five), Number(t.weekly));
      if (!r.ok) return r.reason;
      setUsage(r.state);
      return null;
    },
  });
  // Which providers the jobs run on decides whose usage is shown, so it is read again when a job moves to another provider.
  const settings = useModelSettings();
  const inUse = settings === null ? "" : providersInUse(settings).join(",");
  const read = useCallback(() => void window.otto.getUsage().then(setUsage), [setUsage]);
  const refresh = useActions("settings/usage-check", read);
  useEffect(read, [read, inUse]);
  if (usage === null) return null;
  return <UsageView usage={usage} typed={typed} onType={setTyped} reading={refresh.busy} readError={refresh.problem}
    onReadNow={() => void refresh.run(() => window.otto.readUsageNow(), setUsage)} />;
}

/** The tabs of Settings, in the row's order. */
export const SETTINGS_TABS = [
  { id: "about", label: "About you" },
  { id: "llm", label: "LLM" },
  { id: "checking", label: "Checking code" },
  { id: "microphone", label: "Microphone" },
  { id: "advanced", label: "Advanced" },
  { id: "record", label: "Study record" },
  { id: "installation", label: "Installation" },
  { id: "log", label: "Log" },
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

/** The tab a key press moves to in the row: Left and Right step and wrap round, Home and End go to the ends. Null for any other key. */
export function tabAfterKey(current: SettingsTab, key: string): SettingsTab | null {
  const i = SETTINGS_TABS.findIndex((t) => t.id === current);
  const n = SETTINGS_TABS.length;
  const to = key === "ArrowRight" ? (i + 1) % n : key === "ArrowLeft" ? (i - 1 + n) % n : key === "Home" ? 0 : key === "End" ? n - 1 : null;
  return to === null ? null : (SETTINGS_TABS[to]?.id ?? null);
}

/** The row of tabs. Only the open tab is in the Tab order; the arrow keys move along the row and open the tab they reach
    (the app's arrow-nav leaves a tablist to itself). */
export function SettingsTabRow({ tab, onPick, busy = {} }: { tab: SettingsTab; onPick: (tab: SettingsTab) => void; busy?: Partial<Record<SettingsTab, boolean>> }) {
  const scope = useApplyScope();
  const invalid: Partial<Record<SettingsTab, boolean>> = {
    about: !!scope?.draft("about")?.invalid,
    llm: !!scope?.draft("llm/usage")?.invalid,
    advanced: !!(scope?.draft("advanced/ahead")?.invalid || scope?.draft("advanced/class-ahead")?.invalid),
  };
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    const to = tabAfterKey(tab, e.key);
    if (to === null) return;
    e.preventDefault();
    onPick(to);
    document.getElementById(`settings-tab-${to}`)?.focus();
  }
  return (
    <div className="settings-tabs top-bar" role="tablist" aria-label="Settings sections" onKeyDown={onKeyDown}>
      {SETTINGS_TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`settings-tab-${t.id}`}
          className="settings-tab"
          aria-selected={t.id === tab}
          aria-controls="settings-tabpanel"
          tabIndex={t.id === tab ? 0 : -1}
          onClick={() => onPick(t.id)}
        >
          {t.label}
          {invalid[t.id] ? (
            <TriangleAlert size={14} role="img" aria-label="Check this setting" />
          ) : (
            busy[t.id] && tab !== t.id && <span className="work-spinner" role="img" aria-label="In progress" />
          )}
        </button>
      ))}
    </div>
  );
}

// The tab open when Settings was left, so coming back opens it again (for as long as the app runs).
let lastTab: SettingsTab = "about";

export function SettingsScreen() {
  return (
    <Applying name="Settings">
      <SettingsPage />
    </Applying>
  );
}

/** Leaving the page by the side bar, Back or Forward asks first while a change waits for Apply. */
function useAskBeforeLeaving(): void {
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

/** Use the running operations themselves so a tab switch never starts a second check. */
function useBusyTabs(): Partial<Record<SettingsTab, boolean>> {
  const checking = useCheckingBusy();
  const signIn = useSignIn();
  const updates = useUpdates();
  const providers = useWork("providers/check");
  const usage = useWork("settings/usage-check");
  const check = useWork("settings/update-check");
  const record = useWork("settings/record");
  return {
    checking,
    record: record.working,
    llm: providers.working || usage.working || signIn?.run === "waiting" || signIn?.run === "finishing",
    installation: check.working || updates?.phase === "checking" || updates?.phase === "downloading" || updates?.phase === "installing",
  };
}

function SettingsPage() {
  const busy = useBusyTabs();
  const [tab, setTab] = useState<SettingsTab>(() => {
    const target = destinationOf("settings")?.kind;
    return target === "checking" ? "checking" : target === "models" ? "llm" : lastTab;
  });
  useAskBeforeLeaving();

  const pick = useCallback((next: SettingsTab) => {
    lastTab = next;
    setTab(next);
  }, []);

  return (
    <main className="screen settings">
      {/* Each tab keeps its own place (KeptScroll). */}
      <KeptScroll place={`settings/${tab}`} keep className="panel panel-pad glass" data-design-rules="">
        <PageTitle mode="settings">Settings</PageTitle>
        <SettingsTabRow tab={tab} onPick={pick} busy={busy} />
        {/* Only the open tab is drawn; each section reads what it shows when it opens. */}
        <div className="settings-tabpanel" role="tabpanel" id="settings-tabpanel" aria-labelledby={`settings-tab-${tab}`}>
          {tab === "about" && <AboutYouSection />}
          {tab === "llm" && (
            <>
              <ProviderPart headingClass="settings-heading first" onShowJobs={(tool) => pointAt("settings", "models", tool)} />
              <ModelsByJob />
              <BylineSwitch />
              <UsageSection />
            </>
          )}
          {tab === "checking" && <CheckingSection />}
          {tab === "microphone" && <DictationSection />}
          {tab === "advanced" && <AdvancedSection />}
          {tab === "record" && <StudyRecordSection />}
          {tab === "installation" && <InstallationSection />}
          {tab === "log" && <LogSection />}
        </div>
        <ApplyBar className="bottom-bar" />
      </KeptScroll>
    </main>
  );
}
