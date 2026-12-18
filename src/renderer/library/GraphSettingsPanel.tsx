// The graph's settings (M36.2), the Graph tab of the Library settings window: sliders for the layout's forces and for what is
// drawn. A change shows at once on the graph behind the window and waits for Apply, which keeps it on this computer; Discard puts
// the graph back as it was (applying.tsx). Reset puts every setting back to its default, as a change that waits too.
import { useEffect, useState } from "react";
import { useDraft } from "../applying.tsx";
import { DEFAULT_SETTINGS, DISPLAY_FIELDS, FORCE_FIELDS, forcesOf, sameForces, sanitizeSettings, type GraphSettings, type SliderField } from "./graph/graph-settings.ts";
import { GRAPH_SETTINGS_CHANGED, loadGraphSettings, saveGraphSettings, showGraphSettings } from "./graph/graph-settings-store.ts";

type Change = (change: Partial<GraphSettings>) => void;

/** A setting's value as the reader sees it: as many decimals as its step has. */
function shown(field: SliderField, value: number): string {
  const decimals = (String(field.step).split(".")[1] ?? "").length;
  return `${value.toFixed(decimals)}${field.unit === undefined ? "" : ` ${field.unit}`}`;
}

function Slider({ field, settings, onChange }: { field: SliderField; settings: GraphSettings; onChange: Change }) {
  const value = settings[field.key];
  return (
    <label className="gs-row" title={field.hint}>
      <span className="gs-name">{field.label}</span>
      <output className="gs-value">{shown(field, value)}</output>
      <input
        type="range"
        min={field.min}
        max={field.max}
        step={field.step}
        value={value}
        aria-label={field.label}
        onChange={(e) => onChange({ [field.key]: Number(e.target.value) })}
      />
    </label>
  );
}

function Switch({ label, hint, on, onToggle }: { label: string; hint: string; on: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="switch gs-switch" role="switch" aria-checked={on} onClick={onToggle} title={hint}>
      <span className="switch-track" aria-hidden="true" />
      {label}
    </button>
  );
}

/** The Graph tab: the graph's layout and display. */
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
    <section className="settings-window-section graph-settings" aria-labelledby="graph-settings-title">
      <header className="settings-window-section-head">
        <h3 id="graph-settings-title">Graph</h3>
        <button type="button" className="quiet small" onClick={() => setSettings({ ...DEFAULT_SETTINGS })} title="Put every graph setting back to how it started">
          Reset
        </button>
      </header>
      <h4>Layout</h4>
      <Switch
        label="Moving layout"
        hint="On: the notes push and pull on each other as you drag one. Off: the layout stays as it is and a dragged note moves alone."
        on={settings.moving}
        onToggle={() => change({ moving: !settings.moving })}
      />
      {FORCE_FIELDS.map((f) => (
        <Slider key={f.key} field={f} settings={settings} onChange={change} />
      ))}
      <h4>Display</h4>
      <Switch label="Shade the sections" hint="Colour the area each section of a course takes up" on={settings.shading} onToggle={() => change({ shading: !settings.shading })} />
      {strength !== undefined && <Slider field={strength} settings={settings} onChange={change} />}
      <Switch label="Show course and section names" hint="Write each course's and section's name over its area; click a name to zoom to it" on={settings.names} onToggle={() => change({ names: !settings.names })} />
      {titles !== undefined && <Slider field={titles} settings={settings} onChange={change} />}
    </section>
  );
}
