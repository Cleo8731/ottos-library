// Models by job (R12): one table with a row for each job, under its mode's name, where the user picks the model and how hard it
// thinks. Settings > LLM shows it under its heading; the welcome page opens it in a window (the user, 2026-12-10). Every change is saved as
// it is made, through model-settings.ts, so
// both places and every model menu show the same choice.
import { useCallback, useState, type ReactElement } from "react";
import { EFFORT_LABEL, JOB_GROUPS, PROVIDER_LABEL, PROVIDERS, type EffortLevel, type JobSettingView, type ModelOption, type SettingsState } from "../../shared/settings.ts";
import { HelpTip } from "../HelpTip.tsx";
import { HoverNote } from "../HoverNote.tsx";
import { effortAfterModelChange, labelOfModel, resetJobModel, saveJobModel, useModelSettings } from "../model-settings.ts";
import { RowState } from "../TableParts.tsx";
import "./settings.css";
import "../courses/plan-yes.css";

export interface ModelsByJobProps {
  state: SettingsState;
  /** What the last change did, in a sentence. */
  saved: string | null;
  problem: string | null;
  onChange: (job: JobSettingView, model: string, effort: EffortLevel) => void;
  onReset: (job: JobSettingView) => void;
  /** False where the place it stands in names it already (a window's title). */
  heading?: boolean;
}

function JobRow({ job, models, notOffered, onChange, onReset }: { job: JobSettingView; models: readonly ModelOption[]; notOffered: readonly ModelOption[]; onChange: ModelsByJobProps["onChange"]; onReset: ModelsByJobProps["onReset"] }) {
  const known = models.find((m) => m.id === job.model);
  // A model the sign-in does not offer stays selected, under its own name where the app knows it, so the row says what the job is
  // really on; a tag after the job's name says that it cannot run.
  const lacking = known === undefined ? notOffered.find((m) => m.id === job.model) : undefined;
  const efforts = (known ?? lacking)?.efforts ?? (["low", "medium", "high", "xhigh", "max"] as EffortLevel[]);
  const levels = efforts.includes(job.effort) ? efforts : [...efforts, job.effort];
  const isDefault = job.model === job.defaultModel && job.effort === job.defaultEffort;
  const inputId = `model-${job.job}`;
  const effortId = `effort-${job.job}`;
  return (
    <tr className="plan-item-row">
      {/* Only a changed job has the tag and the way back to its default, which stands at the cell's end, beside the menus. What the
          job does is wanted now and then, so it shows under the pointer. */}
      <th scope="row" className="plan-name">
        <span className="settings-job">
          <HoverNote note={job.blurb} className="name">
            {job.label}
          </HoverNote>
          {known === undefined && <RowState tone="bad">Not offered</RowState>}
          {job.limit !== null && (
            <RowState tone="wait" about={job.limit.about}>
              {job.limit.tag}
            </RowState>
          )}
          {!isDefault && <RowState tone="changed">Changed</RowState>}
          {!isDefault && (
            <button type="button" className="settings-default" onClick={() => onReset(job)} title={`Back to ${labelOfModel(models, job.defaultModel)}, ${EFFORT_LABEL[job.defaultEffort]}`}>
              Default
            </button>
          )}
        </span>
      </th>
      <td className="settings-model">
        <select id={inputId} aria-label={`${job.label}: model`} value={job.model} onChange={(e) => onChange(job, e.target.value, effortAfterModelChange(job.effort, models.find((m) => m.id === e.target.value)?.efforts ?? levels))}>
          {known === undefined && <option value={job.model}>{lacking?.label ?? job.model}</option>}
          {PROVIDERS.map((provider) => (
            <optgroup key={provider} label={PROVIDER_LABEL[provider]}>
              {models
                .filter((m) => m.provider === provider)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </td>
      <td className="settings-effort">
        <select id={effortId} aria-label={`${job.label}: effort`} value={job.effort} onChange={(e) => onChange(job, job.model, e.target.value as EffortLevel)}>
          {levels.map((level) => (
            <option key={level} value={level}>
              {EFFORT_LABEL[level]}
            </option>
          ))}
        </select>
      </td>
    </tr>
  );
}

/** The table for a given state; the part below loads and saves. */
export function ModelsByJobView({ state, saved, problem, onChange, onReset, heading = true }: ModelsByJobProps): ReactElement {
  const said = problem !== null ? <p className="settings-problem">{problem}</p> : saved !== null ? <p>{saved}</p> : null;
  return (
    <>
      {/* What the last change did stands at the heading's right, so it never moves the table. */}
      {heading && (
        <div className="settings-head-row">
          <h2 className="settings-heading">
            Models by job
            <HelpTip label="About: Models by job" tip="A change applies from the job's next call. Work already running finishes on the model it started with." />
          </h2>
          <div className="settings-status" role="status">
            {said}
          </div>
        </div>
      )}
      {/* One table: "Model" and "Effort" are said once, at its head, and every job is in view under its group's name. Without a
          heading it stands alone in a window (the welcome page's), where the box scrolls inside its own frame. */}
      <div className={heading ? "settings-models" : "settings-models window-scroll"}>
        <table className="plan-table grouped">
          <thead>
            <tr>
              <th scope="col" className="plan-col-name">
                Job
              </th>
              <th scope="col">Model</th>
              <th scope="col">Effort</th>
            </tr>
          </thead>
          {JOB_GROUPS.map((group) => (
            <tbody key={group.id}>
              <tr className="plan-section-row">
                <th scope="rowgroup" colSpan={3} className="plan-name">
                  <span className="name">{group.label}</span>
                </th>
              </tr>
              {state.jobs
                .filter((j) => j.group === group.id)
                .map((job) => (
                  <JobRow key={job.job} job={job} models={state.models} notOffered={state.notOffered} onChange={onChange} onReset={onReset} />
                ))}
            </tbody>
          ))}
        </table>
      </div>
      {/* With no heading to stand beside, the line stands under the table, where it moves nothing, and takes no room until there is one. */}
      {!heading && (
        <div className="settings-said" role="status">
          {said}
        </div>
      )}
    </>
  );
}

/** The table on the app's one copy of the model settings. */
export function ModelsByJob({ heading }: { heading?: boolean }): ReactElement | null {
  const state = useModelSettings();
  const [saved, setSaved] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const finish = useCallback((result: Awaited<ReturnType<typeof window.otto.saveJobSetting>>) => {
    if (!result.ok) {
      setProblem(result.reason);
      return;
    }
    setProblem(null);
    setSaved("Saved.");
  }, []);
  if (state === null) return null;
  return (
    <ModelsByJobView
      state={state}
      saved={saved}
      problem={problem}
      onChange={(job, model, effort) => void saveJobModel(job.job, model, effort).then(finish)}
      onReset={(job) => void resetJobModel(job.job).then(finish)}
      {...(heading === undefined ? {} : { heading })}
    />
  );
}
