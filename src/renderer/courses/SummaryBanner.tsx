// The model's own few sentences about a plan or a list, as a banner over its box: what a refine did, what the user's words ask for. It is
// news, not a part of the page: the user puts it away with its button, and it stays away until there is something new to say.
import { X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ICON } from "../icons.tsx";
import { useLasting } from "../lasting.ts";
import { SettingsWindow } from "../SettingsWindow.tsx";
import "./plan-yes.css";

interface Props {
  /** The key under which the app keeps which text was put away. */
  place: string;
  name: string;
  /** The sentences; a new text shows the banner again. */
  text: string;
  /** More under the sentences. */
  children?: ReactNode;
}

export function SummaryBanner({ place, name, text, children }: Props) {
  const [seen, setSeen] = useLasting<string | null>(place, null);
  const preview = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [reading, setReading] = useState(false);
  // A long text can otherwise take all the room above the box.
  useLayoutEffect(() => {
    const el = preview.current;
    if (!el) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => resize.disconnect();
  }, [text, children, seen]);
  if (seen === text) return null;
  const words = (
    <>
      <p>{text}</p>
      {children}
    </>
  );
  return (
    <aside className="plan-banner" role="status" aria-label={name} data-design-rules>
      <div className="plan-banner-words">
        <p className="plan-banner-name">{name}</p>
        <div className="plan-summary-preview" ref={preview}>{words}</div>
        {long && <button type="button" className="link-button" onClick={() => setReading(true)}>Full summary</button>}
        {reading && <SettingsWindow title={name} size="small" onClose={() => setReading(false)}>{words}</SettingsWindow>}
      </div>
      <button type="button" className="plan-banner-close" aria-label={`Close: ${name}`} title="Close" onClick={() => setSeen(text)}>
        <X {...ICON} size={16} />
      </button>
    </aside>
  );
}
