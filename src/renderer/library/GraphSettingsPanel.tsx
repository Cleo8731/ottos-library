// The graph's settings (M36.2), the Graph tab of the Library settings window: sliders for the layout's forces and for what is
// drawn. A change shows at once on the graph behind the window and waits for Apply, which keeps it on this computer; Discard puts
// the graph back as it was (applying.tsx). Reset puts every setting back to its default, as a change that waits too.
import { useEffect, useState } from "react";
import { HelpTip } from "../HelpTip.tsx";
import { useDraft } from "../applying.tsx";
import { DEFAULT_SETTINGS, DISPLAY_FIELDS, FORCE_FIELDS, forcesOf, sameForces, sanitizeSettings, type GraphSettings, type SliderField } from "./graph/graph-settings.ts";
import { GRAPH_SETTINGS_CHANGED, loadGraphSettings, saveGraphSettings, showGraphSettings } from "./graph/graph-settings-store.ts";

type Change = (change: Partial<GraphSettings>) => void;

/** A setting's value as the reader sees it: as many decimals as its step has. */
function shown(field: SliderField, value: number): string {
  const decimals = (String(field.step).split(".")[1] ?? "").length;
  return `${value.toFixed(decimals)}${field.unit === undefined ? "" : ` ${field.unit}`}`;
}

/** One slider's row. `off` is for a slider whose switch is off, so that moving it would show nothing. */
function Slider({ field, settings, onChange, off = false }: { field: SliderField; settings: GraphSettings; onChange: Change; off?: boolean }) {
  const value = settings[field.key];
  return (
    <div className="gs-row" data-off={off ? "" : undefined}>
      <span className="with-tip">
        <label htmlFor={field.key}>{field.label}</label>
        <HelpTip label={`About: ${field.label}`} tip={field.hint} />
      </span>
      <input
        type="range"
        id={field.key}
        min={field.min}
        max={field.max}
        step={field.step}
        value={value}
        disabled={off}
        aria-label={field.label}
        aria-valuetext={shown(field, value)}
        onChange={(e) => onChange({ [field.key]: Number(e.target.value) })}
      />
      <output className="gs-value" htmlFor={field.key}>{shown(field, value)}</output>
    </div>
  );
}

function Switch({ label, hint, on, onToggle }: { label: string; hint: string; on: boolean; onToggle: () => void }) {
  return (
    <div className="gs-switch-row with-tip">
      <button type="button" className="switch gs-switch" role="switch" aria-checked={on} onClick={onToggle}>
        <span className="switch-track" aria-hidden="true" />
        {label}
      </button>
      <HelpTip label={`About: ${label}`} tip={hint} />
    </div>
  );
}

/** The Graph tab: a card for the graph's layout and one for what is drawn, as the Courses tab has a card for each part of a course. */
export function GraphSettingsTab() {
  // The kept settings, read again whenever the store tells of a change (a change only shown on the graph leaves them as they are).
  const [saved, setSaved] = useState<GraphSettings>(loadGraphSettings);
  useEffect(() => {
    const follow = (): void => setSaved(loadGraphSettings());
    window.addEventListener(GRAPH_SETTINGS_CHANGED, follow);
    return () => window.removeEventListener(GRAPH_SETTINGS_CHANGED, follow);
  }, []);
  const [settings, setSettings] = useDraft<GraphSettings>("graph", saved, {
    name: "Graph",
    same: (a, b) => JSON.stringify(sanitizeSettings(a)) === JSON.stringify(sanitizeSettings(b)),
    preview: showGraphSettings,
    save: async (next) => {
      setSaved(saveGraphSettings(next));
    },
  });
  const change: Change = (partial) => {
    const next = { ...settings, ...partial };
    // A change to a force turns the moving layout on, since the force would not show otherwise.
    if (!sameForces(forcesOf(next), forcesOf(settings))) next.moving = true;
    setSettings(next);
  };
  const [strength, titles] = DISPLAY_FIELDS;
  return (
    <div className="graph-settings">
      <section className="settings-window-section" aria-labelledby="graph-layout-title">
        <h3 id="graph-layout-title">Layout</h3>
        <Switch
          label="Moving layout"
          hint="When this is off, only the note you drag moves. Changing a layout slider turns movement back on."
          on={settings.moving}
          onToggle={() => change({ moving: !settings.moving })}
        />
        {FORCE_FIELDS.map((f) => (
          <Slider key={f.key} field={f} settings={settings} onChange={change} />
        ))}
      </section>
      <section className="settings-window-section" aria-labelledby="graph-display-title">
        <h3 id="graph-display-title">Display</h3>
        <Switch label="Shade the sections" hint="Each section has its own shaded area. Sections in the same course share a colour." on={settings.shading} onToggle={() => change({ shading: !settings.shading })} />
        {strength !== undefined && <Slider field={strength} settings={settings} onChange={change} off={!settings.shading} />}
        <Switch label="Show course and section names" hint="Course and section names appear over their areas. Selecting a name zooms to that area." on={settings.names} onToggle={() => change({ names: !settings.names })} />
        {titles !== undefined && <Slider field={titles} settings={settings} onChange={change} />}
      </section>
      <button type="button" className="quiet small gs-reset" onClick={() => setSettings({ ...DEFAULT_SETTINGS })} title="Put every graph setting back to how it started">
        Reset all
      </button>
    </div>
  );
}
