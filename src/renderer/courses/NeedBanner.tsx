// One thing that waits for the user, or that went wrong, as a banner: its words, then the button that tries again where the app can,
// then the button that opens the page that answers it. The Notifications page and a course's page in the Library both draw it, so a
// thing looks the same in both. An ask is blue, something that went wrong is red with a warning mark, and an offer, which may be left,
// is a plain box. The one line of detail shows as a tooltip.
import { TriangleAlert } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { ICON } from "../icons.tsx";
import type { Need } from "./course-needs.ts";
import "../banners.css";

interface Props {
  need: Pick<Need, "text" | "kind" | "why" | "button">;
  /** What the banner is about, in bold before its words, where no heading over it says so (a practice schedule's name). */
  name?: string;
  retry?: ReactNode;
  onOpen: () => void;
}

export function NeedBanner({ need: { text, kind, why, button = "Open" }, name, retry, onOpen }: Props): ReactElement {
  const words = name === undefined ? text : `${name}: ${text}`;
  return (
    <section className={`banner course-banner${kind === "offer" ? " is-offer" : kind === "trouble" ? " is-trouble" : ""}`} aria-label={words} title={why === "" ? undefined : why}>
      <p className="banner-question">
        {kind === "trouble" && <TriangleAlert {...ICON} size={15} className="banner-mark" />}
        {name !== undefined && <b className="banner-name">{name}: </b>}
        {text}
      </p>
      <div className="banner-actions">
        {retry}
        <button type="button" className="quiet" aria-label={`${button}: ${words}`} onClick={onOpen}>
          {button}
        </button>
      </div>
    </section>
  );
}
