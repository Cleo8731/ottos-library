// The number on the side bar's bell: how many notifications there are. It is red while one of them is about something that went wrong,
// and blue while they only ask, as their banners are. With none, the bell is plain.
import type { ReactElement } from "react";
import { notificationCount, useNotifications } from "./notifications.ts";
import "./notifications.css";

export function BadgeView({ count, trouble }: { count: number; trouble: boolean }): ReactElement | null {
  if (count === 0) return null;
  return (
    <span className={`nav-badge${trouble ? " is-trouble" : ""}`}>
      {count}
      <span className="visually-hidden"> waiting</span>
    </span>
  );
}

export function NotificationBadge(): ReactElement | null {
  return <BadgeView {...notificationCount(useNotifications())} />;
}
