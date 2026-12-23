// The model menu (on conversation pages; the user, 2026-12-08): a quiet button that names the model a job runs
// on, and a small panel under it that changes the model and how hard it thinks. It saves through model-settings.ts, so it is the same
// setting as the job's row in Settings > LLM, and a change applies from the job's next call. A press outside the panel, or Escape,
// closes it.
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { EFFORT_LABEL, PROVIDER_LABEL, PROVIDERS, providerOfModel, TOOL_LABEL, type EffortLevel, type ToolInfo, type ToolProvider, type ToolState } from "../shared/settings.ts";
import { ICON } from "./icons.tsx";
import { ToolLink } from "./ToolLink.tsx";
import { effortAfterModelChange, effortsFor, labelOfModel, saveJobModel, takeModelSettings, useModelSettings } from "./model-settings.ts";

/** Why a model of a tool cannot run now, when the tool has said so. */
function toolDown(tool: ToolProvider, state: ToolState): ReactNode {
  if (state === "not_installed") {
    return (
      <>
        <ToolLink tool={tool} /> is not installed on this computer, so this model cannot run until it is.
      </>
    );
  }
  if (state === "signed_out") return `${TOOL_LABEL[tool]} is not signed in, so this model cannot run. Settings > LLM says how to sign in.`;
  return undefined;
}

interface Props {
  /** The job whose model this names and changes, such as "probe" (the conversation's turns). */
  job: string;
  /** Words before the model's name on the button, such as "Teacher:" or "with". */
  lead?: string;
  /** One line at the foot of the panel on when a change applies. */
  note: string;
  /** The edge of the button the panel lines up with. */
  align?: "left" | "right";
  /** Where the panel opens: under the button, or above it when the button sits at the foot of a page. */
  drop?: "down" | "up";
}

export function ModelMenu({ job, lead, note, align = "right", drop = "down" }: Props): ReactElement | null {
  const state = useModelSettings();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tools, setTools] = useState<Partial<Record<ToolProvider, ToolInfo>>>({});
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const setting = state?.jobs.find((j) => j.job === job);

  // The model the job is on is in view when the panel opens, wherever it stands in the list. Only the list scrolls, never the page.
  useEffect(() => {
    const scroller = list.current;
    const row = scroller?.querySelector("input:checked")?.closest("label");
    if (!open || scroller == null || !(row instanceof HTMLElement)) return;
    const top = row.offsetTop - scroller.offsetTop;
    if (top < scroller.scrollTop || top + row.offsetHeight > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = top - (scroller.clientHeight - row.offsetHeight) / 2;
    }
  }, [open, setting?.model, state?.models]);

  useEffect(() => {
    if (!open) return;
    // Scrolling the choices leaves the panel open. Scrolling the page moves its anchor away.
    const outside = (e: Event): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    // Escape closes it wherever the focus is, and gives the focus back to the button.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("scroll", outside, true);
    document.addEventListener("keydown", onKey);
    // Each provider says which models this sign-in offers only when asked, and asking starts its tool, so all three are asked when the
    // panel opens; the list is read again once each has answered.
    let current = true;
    void window.otto.readClaudeModels().then((state) => {
      if (current) takeModelSettings(state);
    });
    for (const tool of ["codex", "gemini"] as const) {
      void window.otto.getToolInfo(tool).then((info) => {
        if (!current) return;
        setTools((now) => ({ ...now, [tool]: info }));
        void window.otto.getSettings().then(takeModelSettings);
      });
    }
    return () => {
      current = false;
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("scroll", outside, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (state === null || setting === undefined) return null;
  const models = state.models;
  const offered = models.some((m) => m.id === setting.model);
  // A model the sign-in does not offer keeps its own name where the app knows it.
  const name = labelOfModel([...models, ...state.notOffered], setting.model);

  const change = async (model: string, effort: EffortLevel): Promise<void> => {
    setProblem(null);
    const result = await saveJobModel(job, model, effort);
    if (!result.ok) setProblem(result.reason);
  };
  const provider = providerOfModel(setting.model);
  const down = provider === "claude" ? undefined : toolDown(provider, tools[provider]?.state ?? "checking");

  return (
    <div className="model-menu" ref={box} data-align={align} data-drop={drop}>
      <button ref={button} type="button" className="model-menu-button" aria-expanded={open} aria-controls={`${id}-panel`} title="Change the model" onClick={() => setOpen((o) => !o)}>
        {lead !== undefined && <span className="model-menu-lead">{lead}</span>}
        <span className="model-menu-name">{name}</span>
        <ChevronDown {...ICON} size={14} />
      </button>
      {open && (
        <div
          id={`${id}-panel`}
          className="model-menu-panel"
          role="group"
          aria-label={`${setting.label}: model and effort`}
        >
          {/* Every model each sign-in offers is a long list: it scrolls in its own column, so the effort beside it stays in view. */}
          <fieldset className="model-menu-models">
            <legend>Model</legend>
            <div className="model-menu-list" ref={list}>
              {/* A saved model the lists no longer offer stays in the list, so the menu says what the job is really on. */}
              {!offered && (
                <label className="model-menu-choice">
                  <input type="radio" name={`${id}-model`} checked readOnly />
                  {name} (not offered)
                </label>
              )}
              {PROVIDERS.map((p) => {
                const shown = models.filter((m) => m.provider === p);
                if (shown.length === 0) return null;
                return (
                  <div key={p} className="model-menu-provider">
                    <p>{PROVIDER_LABEL[p]}</p>
                    {shown.map((m) => (
                      <label key={m.id} className="model-menu-choice">
                        <input type="radio" name={`${id}-model`} checked={m.id === setting.model} onChange={() => void change(m.id, effortAfterModelChange(setting.effort, m.efforts))} />
                        {m.label}
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
          </fieldset>
          <div className="model-menu-side">
            <fieldset>
              <legend>Effort</legend>
              <div className="model-menu-efforts">
                {effortsFor(setting, models).map((level) => (
                  <label key={level} className="model-menu-choice">
                    <input type="radio" name={`${id}-effort`} checked={level === setting.effort} onChange={() => void change(setting.model, level)} />
                    {EFFORT_LABEL[level]}
                  </label>
                ))}
              </div>
            </fieldset>
            {down !== undefined && (
              <p className="model-menu-problem" role="alert">
                {down}
              </p>
            )}
            {problem !== null && (
              <p className="model-menu-problem" role="alert">
                {problem}
              </p>
            )}
            <p className="model-menu-note">
              {note}
              {setting.limit !== null && <> {setting.limit.about}</>}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
