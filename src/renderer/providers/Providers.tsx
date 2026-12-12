// The default provider (the user, 2026-12-10): three named choices, each with its state when it cannot run yet, and under them what the
// user has to do before the
// providers their jobs are set to can work. Settings > LLM and the welcome page show the same part.
//
// Claude is signed in from the app (the Sign in to Claude button). ChatGPT and Gemini are reached through command-line tools
// the user installs and signs in to themselves (Codex, Antigravity), so their line names the command to run.
import { TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { PROVIDER_LABEL, PROVIDERS, providerOfModel, TOOL_LABEL, TOOL_SIGN_IN, type ProviderName, type SettingsState, type ToolInfo, type ToolProvider, type ToolState } from "../../shared/settings.ts";
import type { SignInView } from "../../shared/sign-in.ts";
import { HelpTip } from "../HelpTip.tsx";
import { SignInCardView } from "../home/SignInCard.tsx";
import { ICON } from "../icons.tsx";
import { saveDefaultProvider, takeModelSettings, useModelSettings } from "../model-settings.ts";
import { ConnectedSignInControls, useSignIn } from "../signin/SignInControls.tsx";
import { RowState } from "../TableParts.tsx";
import "../goals/goals.css";
import "./providers.css";

export const PROVIDER_ABOUT =
  "Every job runs on this provider's model for it. Changing the provider moves every job, except a job you set to one of the new provider's models yourself. Models by job shows each job's model.";

/** What each tool said about itself; null until it has answered. */
export type ToolInfos = Record<ToolProvider, ToolInfo | null>;

const TOOLS: readonly ToolProvider[] = ["codex", "gemini"];

/** A provider's state as the choice shows it; "ready" and "checking" show nothing. */
export function stateOf(provider: ProviderName, signIn: SignInView | null, tools: ToolInfos): ToolState {
  if (provider === "claude") return signIn === null || signIn.status === "unknown" || signIn.status === "checking" ? "checking" : signIn.status === "signed_in" ? "ready" : "signed_out";
  return tools[provider]?.state ?? "checking";
}

const STATE_WORD: Partial<Record<ToolState, string>> = { signed_out: "Not signed in", not_installed: "Not installed" };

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
    <div className="goal-kind-choice provider-choice" role="radiogroup" aria-label="Default provider">
      {PROVIDERS.map((p) => {
        const word = STATE_WORD[states[p]];
        return (
          <label key={p} className={`goal-level provider-option${value === p ? " chosen" : ""}`}>
            <input type="radio" name="default-provider" value={p} checked={value === p} onChange={() => onPick(p)} />
            <span className="provider-name">
              <b>{PROVIDER_LABEL[p]}</b>
              {word !== undefined && <RowState tone={inUse.includes(p) ? "bad" : "wait"}>{word}</RowState>}
            </span>
          </label>
        );
      })}
    </div>
  );
}

interface AsksProps {
  tools: ToolInfos;
  inUse: readonly ProviderName[];
  /** Asks the tools again, after the user signed in or installed one. */
  onLookAgain: () => void;
}

/**
 * What the user has to do for ChatGPT and Gemini, for each of the two a job is set to: sign the tool in, install it, or choose
 * another model where the sign-in's plan leaves one out. Claude's ask is the sign-in card, which the part below adds.
 */
export function ToolAsksView({ tools, inUse, onLookAgain }: AsksProps): ReactElement | null {
  const asks: ReactElement[] = [];
  for (const tool of TOOLS) {
    const info = tools[tool];
    if (info === null || !inUse.includes(tool)) continue;
    if (info.state === "signed_out" || info.state === "not_installed") {
      asks.push(
        <section key={tool} className="goal-banner" aria-label={`${TOOL_LABEL[tool]} cannot run yet`}>
          <p className="goal-banner-question">
            {info.state === "not_installed" ? (
              <>
                {PROVIDER_LABEL[tool]}'s models run through {TOOL_LABEL[tool]}, which isn't installed on this computer. Please install it and sign in.
              </>
            ) : (
              <>
                Please sign in to {TOOL_LABEL[tool]}: open a terminal and run <code>{TOOL_SIGN_IN[tool]}</code>.
              </>
            )}
          </p>
          <div className="goal-banner-actions">
            <button type="button" className="quiet" onClick={onLookAgain}>
              Look again
            </button>
          </div>
        </section>,
      );
    } else if (info.notOffered.length > 0) {
      asks.push(
        <section key={tool} className="goal-banner is-trouble" aria-label={`Models your ${PROVIDER_LABEL[tool]} sign-in does not offer`}>
          <p className="goal-banner-question">
            <TriangleAlert {...ICON} size={15} className="banner-mark" />
            Your {PROVIDER_LABEL[tool]} sign-in doesn't offer {listOf(info.notOffered)}. A job set to {info.notOffered.length === 1 ? "it" : "one of them"} can't run. Please choose another model for it in Models by job.
          </p>
        </section>,
      );
    }
  }
  return asks.length === 0 ? null : <div className="goal-banners provider-asks">{asks}</div>;
}

/** "A", "A and B", "A, B and C". */
function listOf(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * Asks both tools what they can do, and Claude which models the sign-in offers. `again` asks them afresh; `recount` only has what they
 * lack for the jobs counted again. The model lists are read again once each has answered, since it may offer other models than the
 * app's own list.
 */
export function useTools(): { tools: ToolInfos; again: () => void; recount: () => void } {
  const [tools, setTools] = useState<ToolInfos>({ codex: null, gemini: null });
  const ask = useCallback((fresh: boolean) => {
    void window.otto.readClaudeModels(fresh).then(takeModelSettings);
    for (const tool of TOOLS) {
      void window.otto.getToolInfo(tool, fresh).then((info) => {
        setTools((now) => ({ ...now, [tool]: info }));
        void window.otto.getSettings().then(takeModelSettings);
      });
    }
  }, []);
  useEffect(() => ask(false), [ask]);
  return { tools, again: useCallback(() => ask(true), [ask]), recount: useCallback(() => ask(false), [ask]) };
}

interface PartProps {
  /** What cannot happen until Claude is signed in, on the page this part is on; Home's words when absent. */
  waits?: string;
  /** Draws the heading as the page's other headings are drawn. */
  headingClass: string;
}

/** The part as both pages show it: the heading with its "?", the choice, and what the user has to do. */
export function ProviderPart({ waits, headingClass }: PartProps): ReactElement | null {
  const state = useModelSettings();
  const signIn = useSignIn();
  const { tools, again, recount } = useTools();
  const [problem, setProblem] = useState<string | null>(null);
  if (state === null) return null;
  const inUse = providersInUse(state);
  const states: Record<ProviderName, ToolState> = { claude: stateOf("claude", signIn, tools), codex: stateOf("codex", signIn, tools), gemini: stateOf("gemini", signIn, tools) };
  const pick = (provider: ProviderName): void => {
    setProblem(null);
    void saveDefaultProvider(provider).then((result) => {
      if (!result.ok) setProblem(result.reason);
      // The jobs moved, so what each tool lacks for them is counted again.
      recount();
    });
  };
  return (
    <>
      <h2 className={headingClass}>
        Provider
        <HelpTip label="About: the provider" tip={PROVIDER_ABOUT} />
      </h2>
      <ProviderChoiceView value={state.defaultProvider} states={states} inUse={inUse} onPick={pick} />
      {problem !== null && (
        <p className="provider-problem" role="alert">
          {problem}
        </p>
      )}
      {signIn !== null && inUse.includes("claude") && <SignInCardView view={signIn} controls={<ConnectedSignInControls view={signIn} />} {...(waits === undefined ? {} : { waits })} />}
      <ToolAsksView tools={tools} inUse={inUse} onLookAgain={again} />
    </>
  );
}
