// A page's icon on a soft tile: it names where the user is (beside every page's title) or which mode a row belongs to
// (Home). Reading Room draws the tile of a mode of study (Learn, Review, Practice, Explore) in the mode's colour and the tile
// of every other page (Home, the Library, Notifications, Background, Theme, Settings) in a quiet grey; Glass Workbench gives the pages
// no colour, so the tile is hidden there (theme-reading-room.css shows it). It is decoration: the page's name is always
// written next to it.
import type { ReactNode } from "react";
import type { View } from "../shared/api.ts";
import { VIEW_ICON } from "./icons.tsx";

export function ModeMark({ mode, large = false }: { mode: View; large?: boolean }) {
  const Icon = VIEW_ICON[mode];
  return (
    <span className={large ? "mode-tile large" : "mode-tile"} data-mode={mode} aria-hidden="true">
      <Icon size={large ? 22 : 18} strokeWidth={1.5} />
    </span>
  );
}

/**
 * A page's title: its icon tile, then its name. The name stands in a part of its own, whose box is cut to the capital letters
 * (styles.css, .mode-title-words), so the tile is level with the letters and not with the taller line they stand in.
 */
export function PageTitle({ mode, children }: { mode: View; children: ReactNode }) {
  return (
    <h1 className="mode-title">
      <ModeMark mode={mode} large />
      <span className="mode-title-words">{children}</span>
    </h1>
  );
}
