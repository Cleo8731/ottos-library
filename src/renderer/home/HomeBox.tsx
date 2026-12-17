// One box of Home's grid: the mode's mark and name as the heading, then a tinted tray holding whatever that mode shows
// today, each item a white card in it (the same shape as Practice's columns). The four boxes (Review, Practice, Lessons,
// Explore) all use it, so they share one tray, radius, padding and heading style. A box that scrolls keeps where it was scrolled to,
// so Back to Home finds it as it was (KeptScroll).
import type { ReactElement, ReactNode } from "react";
import type { HomeBoxMode } from "./home-boxes.ts";
import { KeptScroll } from "../KeptScroll.tsx";
import { ModeMark } from "../ModeMark.tsx";
import "./home.css";

/** The heading of each box. Learn's box is called Lessons because it lists lessons; the sidebar calls the place Learn. */
export const HOME_BOX_TITLE: Record<HomeBoxMode, string> = { review: "Review", practice: "Practice", learn: "Lessons", explore: "Explore" };

/** `aside` is small links at the header's right (Review's Goals and Why), so they do not trail under the box's content. */
export function HomeBox({ mode, children, aside }: { mode: HomeBoxMode; children?: ReactNode; aside?: ReactNode }): ReactElement {
  const title = HOME_BOX_TITLE[mode];
  return (
    <section className="home-box" data-mode={mode} aria-label={title}>
      <header className="home-box-head">
        <ModeMark mode={mode} />
        <h2 className="home-box-title">{title}</h2>
        {aside !== undefined && <div className="home-box-aside">{aside}</div>}
      </header>
      <KeptScroll place={`home/${mode}`} className="home-box-body">
        {children}
      </KeptScroll>
    </section>
  );
}
