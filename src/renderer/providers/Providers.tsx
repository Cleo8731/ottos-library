// The default provider (the user, 2026-12-10): three named choices, each with its state when it cannot run yet, and under them what the
// user has to do before the
// providers their jobs are set to can work. Settings > LLM and the welcome page show the same part.
//
// Claude is signed in from the app (the Sign in to Claude button). ChatGPT and Gemini are reached through command-line tools
// the user installs and signs in to themselves (Codex, Antigravity), so their line names the command to run.
//
// What the user has to do (ProviderAsksView) follows the providers their jobs are set to, on every page that asks: these two and
// Notifications (the user, 2026-12-12). Nothing is asked for a provider no job is set to. What each tool said is kept above the pages
// (lasting.ts), so the three pages show the same state, and show it at once.
import { TriangleAlert } from "lucide-react";
import { useCallback, useEffect, type ReactElement } from "react";
import { PROVIDER_LABEL, PROVIDERS, providerOfModel, TOOL_LABEL, TOOL_SIGN_IN, type ProviderName, type SettingsState, type ToolInfo, type ToolProvider, type ToolState } from "../../shared/settings.ts";
import type { SignInView } from "../../shared/sign-in.ts";
import { HelpTip } from "../HelpTip.tsx";
import { ICON } from "../icons.tsx";
import { setLasting, useLasting } from "../lasting.ts";
import { useDraft } from "../applying.tsx";
import { PROVIDER_DRAFT, saveDefaultProvider, takeModelSettings, useModelSettings } from "../model-settings.ts";
import { SignInCardView } from "../signin/SignInCard.tsx";
import { ConnectedSignInControls, useSignIn } from "../signin/SignInControls.tsx";
import { RowState } from "../TableParts.tsx";
import { ToolLink } from "../ToolLink.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import "../banners.css";
import "./providers.css";

export const PROVIDER_ABOUT =
  "Each job runs on this provider's model for it. A change of provider moves every job, except one you already set to a model of the new provider. A job your new plan has no model for runs on Claude.";

/** What each tool said about itself; null until it has answered. */
export type ToolInfos = Record<ToolProvider, ToolInfo | null>;

export const TOOLS: readonly ToolProvider[] = ["codex", "gemini"];

/** A provider's state while its sign-in is checked and once it answers. */
export function stateOf(provider: ProviderName, signIn: SignInView | null, tools: ToolInfos): ToolState {
  if (provider === "claude") return signIn === null || signIn.status === "unknown" || signIn.status === "checking" ? "checking" : signIn.status === "signed_in" ? "ready" : "signed_out";
  return tools[provider]?.state ?? "checking";
}

const STATE_WORD: Partial<Record<ToolState, string>> = { checking: "Checking…", signed_out: "Not signed in", not_installed: "Not installed" };

/** The providers that at least one job is set to, in the screens' order. */
export function providersInUse(state: SettingsState): ProviderName[] {
  const used = new Set(state.jobs.map((j) => providerOfModel(j.model)));
  return PROVIDERS.filter((p) => used.has(p));
}

interface ChoiceProps {
  value: ProviderName;
  states: Record<ProviderName, ToolState>;
  /** The providers a job is set to: one of them that cannot run is a problem, another is only information. */
  inUse: readonly ProviderName[];
  onPick: (provider: ProviderName) => void;
}

/** The three choices in a row. A provider that cannot run yet says why in a tag after its name. */
export function ProviderChoiceView({ value, states, inUse, onPick }: ChoiceProps): ReactElement {
  return (
    <div className="choice-cards provider-choice" role="radiogroup" aria-label="Default provider">
      {PROVIDERS.map((p) => {
        const word = STATE_WORD[states[p]];
        return (
          <label key={p} className={`choice-card provider-option${value === p ? " chosen" : ""}`}>
            <input type="radio" name="default-provider" value={p} checked={value === p} onChange={() => onPick(p)} />
            <span className="provider-name">
              <b>{PROVIDER_LABEL[p]}</b>
              {word !== undefined && <RowState tone={states[p] !== "checking" && inUse.includes(p) ? "bad" : "wait"}>{word}</RowState>}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/**
 * What a tool needs from the user: that they install it or sign in to it ("run"), or that they choose other models, where the sign-in's
 * plan leaves out one that a job is set to ("models"). Null when no job is set to its provider, and when nothing is wrong.
 */
export function toolAsk(tool: ToolProvider, tools: ToolInfos, inUse: readonly ProviderName[]): "run" | "models" | null {
  const info = tools[tool];
  if (info === null || !inUse.includes(tool)) return null;
  return cannotRun(info) ? "run" : info.notOffered.length > 0 ? "models" : null;
}

interface AsksProps {
  tools: ToolInfos;
  inUse: readonly ProviderName[];
  /** Asks the tools again, after the user signed in or installed one. */
  onLookAgain: () => Promise<void>;
  /** Where the user chooses a job's model, as the page that asks names the place: the part beside it, or a place in Settings. */
  modelsWhere?: string;
  onOpenModels?: (tool: ToolProvider) => void;
  /** What the button to those jobs says: the page opens Settings, or the table is on the page already. */
  modelsButton?: string;
}

/**
 * What the user has to do for ChatGPT and Gemini, for each of the two a job is set to: sign the tool in, install it, or choose
 * another model where the sign-in's plan leaves one out. Claude's ask is the sign-in card, which the part below adds.
 */
export function ToolAsksView({ tools, inUse, onLookAgain, modelsWhere = "Models by job", onOpenModels, modelsButton = "Open" }: AsksProps): ReactElement | null {
  const check = useWork("providers/check");
  const asks: ReactElement[] = [];
  for (const tool of TOOLS) {
    const info = tools[tool];
    const ask = toolAsk(tool, tools, inUse);
    if (info === null || ask === null) continue;
    if (ask === "run") {
      asks.push(
        <section key={tool} className="banner" aria-label={`${TOOL_LABEL[tool]} cannot run yet`}>
          <p className="banner-question">
            {info.state === "not_installed" ? (
              <>
                {PROVIDER_LABEL[tool]}'s models run through <ToolLink tool={tool} />, which isn't installed on this computer. Please install it, then open a terminal and run <code>{TOOL_SIGN_IN[tool]}</code>.
              </>
            ) : (
              <>
                {PROVIDER_LABEL[tool]}'s models run through {TOOL_LABEL[tool]}. Please sign in to it: open a terminal and run <code>{TOOL_SIGN_IN[tool]}</code>.
              </>
            )}
          </p>
          <div className="banner-actions">
            <WorkButton className="quiet" working={check.working} workingLabel="Checking…" doneLabel="Checked" failed={check.failed} onClick={() => void check.run(onLookAgain)}>
              Look again
            </WorkButton>
          </div>
        </section>,
      );
    } else {
      asks.push(
        <section key={tool} className="banner is-trouble" aria-label={`Models your ${PROVIDER_LABEL[tool]} sign-in does not offer`}>
          <p className="banner-question">
            <TriangleAlert {...ICON} size={15} className="banner-mark" />
            Your {PROVIDER_LABEL[tool]} sign-in doesn't offer {listOf(info.notOffered)}. A job set to {info.notOffered.length === 1 ? "it" : "one of them"} can't run. Please choose another model for it in {modelsWhere}.
          </p>
          {onOpenModels && (
            <div className="banner-actions">
              <button type="button" className="quiet" onClick={() => onOpenModels(tool)}>{modelsButton}</button>
            </div>
          )}
        </section>,
      );
    }
  }
  return asks.length === 0 ? null : (
    <div className="banners provider-asks">
      {asks}
      {check.error && <WorkError>{check.error}</WorkError>}
    </div>
  );
}

/** "A", "A and B", "A, B and C". */
function listOf(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

interface ProviderAsksProps extends AsksProps {
  /** Claude's sign-in as the main process last gave it; null until it has answered. */
  signIn: SignInView | null;
  /** What cannot happen until Claude is signed in, on the page that asks; the notification's words when absent. */
  waits?: string;
}

/**
 * What the user has to do before the providers their jobs are set to can work, as banners: Claude's sign-in card when a job is set to
 * a Claude model, then each tool's ask. Notifications, Settings > LLM and the welcome page all show this part, so they never ask differently.
 */
export function ProviderAsksView({ signIn, waits, ...tools }: ProviderAsksProps): ReactElement {
  return (
    <>
      {signIn !== null && tools.inUse.includes("claude") && <SignInCardView view={signIn} controls={<ConnectedSignInControls view={signIn} />} {...(waits === undefined ? {} : { waits })} />}
      <ToolAsksView {...tools} />
    </>
  );
}

/** Where the tools' answers are kept above the pages. */
const TOOLS_KEY = "providers/tools";
const NOT_ASKED: ToolInfos = { codex: null, gemini: null };

/** The asks that are out, so that two parts asking a tool the same thing start it once. */
const asking = new Map<string, Promise<void>>();

/**
 * Asks one tool what it can do and keeps its answer. The model lists are read again once it has answered, since it may offer other
 * models than the app's own list.
 */
function askTool(tool: ToolProvider, fresh: boolean): Promise<void> {
  const name = `${tool}/${fresh ? "fresh" : "kept"}`;
  const out = asking.get(name);
  if (out !== undefined) return out;
  const ask = window.otto
    .getToolInfo(tool, fresh)
    .then(async (info) => {
      setLasting<ToolInfos>(TOOLS_KEY, (now) => ({ ...now, [tool]: info }), NOT_ASKED);
      takeModelSettings(await window.otto.getSettings());
    })
    .finally(() => asking.delete(name));
  asking.set(name, ask);
  return ask;
}

/** True for a tool that said it cannot run yet: the user has something to do for it outside the app. */
const cannotRun = (info: ToolInfo | null): boolean => info !== null && (info.state === "signed_out" || info.state === "not_installed");

/**
 * A tool is installed and signed in outside the app, in a terminal. So each time the app's window comes back to the front, the tools
 * among `which` that said they cannot run are asked again, and their ask goes away with no press, as Claude's card does.
 */
function useLookWhenBack(tools: ToolInfos, which: readonly ToolProvider[]): void {
  const waiting = which.filter((t) => cannotRun(tools[t])).join(",");
  useEffect(() => {
    if (waiting === "") return undefined;
    const look = (): void => {
      for (const tool of waiting.split(",") as ToolProvider[]) void askTool(tool, true);
    };
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [waiting]);
}

/**
 * Asks both tools what they can do, and Claude which models the sign-in offers. `again` asks them afresh; `recount` only has what they
 * lack for the jobs counted again.
 */
export function useTools(): { tools: ToolInfos; again: () => Promise<void>; recount: () => void } {
  const [tools] = useLasting<ToolInfos>(TOOLS_KEY, NOT_ASKED);
  const ask = useCallback(async (fresh: boolean) => {
    await Promise.all([window.otto.readClaudeModels(fresh).then(takeModelSettings), ...TOOLS.map((tool) => askTool(tool, fresh))]);
  }, []);
  useEffect(() => void ask(false), [ask]);
  useLookWhenBack(tools, TOOLS);
  return { tools, again: useCallback(() => ask(true), [ask]), recount: useCallback(() => ask(false), [ask]) };
}

/** The models of each tool's provider that jobs were set to when the notifications last asked that tool. */
const askedAbout = new Map<ToolProvider, string>();

/** The models of a tool's provider that jobs are set to, as one word; "" when no job is set to one. */
function modelsInUse(state: SettingsState | null, tool: ToolProvider): string {
  if (state === null) return "";
  return [...new Set(state.jobs.map((j) => j.model).filter((id) => providerOfModel(id) === tool))].sort().join(",");
}

/**
 * The tools' answers for the notifications. They ask only a tool that a job is set to, and ask it once for each set of that provider's
 * models in use: a user whose jobs all run on Claude never starts Codex or Antigravity by opening the app, and another user starts a
 * tool once in a run of the app. A tool's answer says which of those models its sign-in lacks, so a changed set is asked about again.
 * After that the answer kept above the pages is shown, which Settings, a return to the window and Look again renew.
 */
export function useToolsInUse(state: SettingsState | null): { tools: ToolInfos; again: () => Promise<void> } {
  const [tools] = useLasting<ToolInfos>(TOOLS_KEY, NOT_ASKED);
  const codex = modelsInUse(state, "codex");
  const gemini = modelsInUse(state, "gemini");
  useEffect(() => {
    for (const [tool, models] of [["codex", codex], ["gemini", gemini]] as const) {
      if (models === "" || askedAbout.get(tool) === models) continue;
      askedAbout.set(tool, models);
      void askTool(tool, false);
    }
  }, [codex, gemini]);
  const used = TOOLS.filter((tool) => (tool === "codex" ? codex : gemini) !== "");
  useLookWhenBack(tools, used);
  const again = useCallback(async () => {
    await Promise.all([codex && askTool("codex", true), gemini && askTool("gemini", true)]);
  }, [codex, gemini]);
  return { tools, again };
}

interface PartProps {
  /** What cannot happen until Claude is signed in, on the page this part is on; the notification's words when absent. */
  waits?: string;
  /** Draws the heading as the page's other headings are drawn. */
  headingClass: string;
  /** Goes to a tool's jobs in Models by job, where that table stands on the same page. */
  onShowJobs?: (tool: ToolProvider) => void;
}

/** The part as both pages show it: the heading with its "?", the choice, and what the user has to do. */
export function ProviderPart({ waits, headingClass, onShowJobs }: PartProps): ReactElement | null {
  const state = useModelSettings();
  const signIn = useSignIn();
  const { tools, again, recount } = useTools();
  // In Settings the choice waits for Apply, before the jobs' own changes (applying.tsx); on the welcome page it is saved at once.
  const [provider, pick, problem] = useDraft<ProviderName>(PROVIDER_DRAFT, state?.defaultProvider ?? "claude", {
    name: "Provider",
    order: 0,
    save: async (p) => {
      const result = await saveDefaultProvider(p);
      // The jobs moved, so what each tool lacks for them is counted again.
      recount();
      return result.ok ? null : result.reason;
    },
  });
  if (state === null) return null;
  // The banners say what the jobs need as they run now; a waiting change of provider shows in the table under it.
  const inUse = providersInUse(state);
  const states: Record<ProviderName, ToolState> = { claude: stateOf("claude", signIn, tools), codex: stateOf("codex", signIn, tools), gemini: stateOf("gemini", signIn, tools) };
  return (
    <>
      <h2 className={headingClass}>
        Provider
        <HelpTip label="About: the provider" tip={PROVIDER_ABOUT} />
      </h2>
      <ProviderChoiceView value={provider} states={states} inUse={inUse} onPick={pick} />
      {problem !== null && (
        <p className="provider-problem" role="alert">
          {problem}
        </p>
      )}
      <ProviderAsksView signIn={signIn} tools={tools} inUse={inUse} onLookAgain={again} {...(waits === undefined ? {} : { waits })}
        {...(onShowJobs === undefined ? {} : { onOpenModels: onShowJobs, modelsButton: "Show" })} />
    </>
  );
}
