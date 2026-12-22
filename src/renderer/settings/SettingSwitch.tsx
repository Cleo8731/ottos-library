// One on-or-off setting of a tab in Settings: the app's sliding switch with the setting's name on it, as the graph's settings and a
// course's Practice have, and beside it the question mark that says what the setting does. The change waits for Apply where its owner
// keeps it (applying.tsx).
import type { ReactElement } from "react";
import { HelpTip } from "../HelpTip.tsx";

interface Props {
  name: string;
  on: boolean;
  onChange: (on: boolean) => void;
  tip: string;
  /** Where the tip opens; under the question mark unless the setting stands low on a long tab. */
  place?: "below-start" | "above-start";
}

export function SettingSwitch({ name, on, onChange, tip, place = "below-start" }: Props): ReactElement {
  return (
    <div className="settings-named settings-toggle">
      <button type="button" className="switch" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
        <span className="switch-track" aria-hidden="true" />
        {name}
      </button>
      <HelpTip label={`About: ${name}`} place={place} tip={tip} />
    </div>
  );
}
