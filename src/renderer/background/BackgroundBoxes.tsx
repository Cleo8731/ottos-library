// The three boxes of Background, on its page and on the welcome page: what the user knows already, how they like things explained, and what they
// are working toward. Words too long to save are refused with a plain message, never cut.
import { BACKGROUND_BOXES, type Background } from "../../shared/background.ts";
import { boxTooLong } from "../../shared/input-caps.ts";
import { HelpTip } from "../HelpTip.tsx";
import "./background.css";

export function BackgroundBoxes({ value, onBox }: { value: Background; onBox: (key: keyof Background, text: string) => void }) {
  return (
    <div className="background-boxes">
      {BACKGROUND_BOXES.map((box) => {
        const problem = boxTooLong(box.name, value[box.key]);
        return (
          <div key={box.key} className="background-box">
            <span className="with-tip">
              <label htmlFor={`background-${box.key}`}>{box.name}</label>
              <HelpTip label={`About: ${box.name}`} tip={box.about} />
            </span>
            <textarea id={`background-${box.key}`} rows={3} value={value[box.key]} aria-invalid={problem !== null} placeholder={box.example} onChange={(e) => onBox(box.key, e.target.value)} />
            {problem !== null && (
              <p className="problem" role="alert">
                {problem}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
