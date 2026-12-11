// One notice inside a Home box: an icon, a sentence, and at most one button at the right, on one flat line under a thin rule.
// It is not a box of its own, so a card never holds a bordered box that holds another bordered button. "warn" is a problem
// (amber icon); "waiting" is something left for the user to come back to (blue icon); "paused" is background work the usage stop
// holds (amber pause icon), shown with Resume now.
import { CirclePause, MessageCircle, TriangleAlert } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { ICON } from "../icons.tsx";

const ICONS = { warn: TriangleAlert, waiting: MessageCircle, paused: CirclePause } as const;

export function HomeNotice({ tone, children, action }: { tone: keyof typeof ICONS; children: ReactNode; action?: ReactNode }): ReactElement {
  const Icon = ICONS[tone];
  return (
    <div className={`home-notice ${tone}`} role="status">
      <Icon {...ICON} size={16} className="home-notice-icon" />
      <p>{children}</p>
      {action}
    </div>
  );
}
