// The Theme place (the user, 2026-12-05): how the whole app looks. Its choices are rows of round-button boxes: the theme (only
// while the app offers more than one, theme-prefs.ts), light or dark (or the same as Windows), and the size (Small, Default or Large, which zooms
// every font, space and box together and sets the reading column's width). A choice applies at once and is kept on this
// computer (theme-store.ts, size-store.ts).
import { useState } from "react";
import { HelpTip } from "../HelpTip.tsx";
import { SIZES, SIZE_ORDER, type SizeId } from "../size-prefs.ts";
import { loadSize, saveSize } from "../size-store.ts";
import { OFFERED_THEMES, SCHEMES, SCHEME_ORDER, THEMES, THEME_ORDER, type SchemeChoice, type ThemeId } from "../theme-prefs.ts";
import { loadScheme, loadTheme, saveScheme, saveTheme } from "../theme-store.ts";
import { KeptScroll } from "../KeptScroll.tsx";
import "./theme.css";
import { PageTitle } from "../ModeMark.tsx";

/** One group of choices, each a box with a round button, its name and, where its name does not say it all, a line on what it is. */
function ChoiceBoxes<T extends string>({ name, legend, ids, labels, blurbs, value, onChoose }: { name: string; legend: string; ids: readonly T[]; labels: Record<T, string>; blurbs?: Record<T, string>; value: T; onChoose: (next: T) => void }) {
  return (
    <fieldset className="theme-choices">
      <legend className="visually-hidden">{legend}</legend>
      {ids.map((id) => (
        <label key={id} className="theme-choice" data-theme-option={name === "theme" ? id : undefined} data-size-option={name === "size" ? id : undefined}>
          <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChoose(id)} />
          <span className="theme-choice-name">{labels[id]}</span>
          {blurbs === undefined ? null : <span className="theme-choice-blurb">{blurbs[id]}</span>}
        </label>
      ))}
    </fieldset>
  );
}

const THEME_LABELS = Object.fromEntries(THEME_ORDER.map((id) => [id, THEMES[id].label])) as Record<ThemeId, string>;
const THEME_BLURBS = Object.fromEntries(THEME_ORDER.map((id) => [id, THEMES[id].blurb])) as Record<ThemeId, string>;
const SCHEME_LABELS = Object.fromEntries(SCHEME_ORDER.map((id) => [id, SCHEMES[id].label])) as Record<SchemeChoice, string>;
const SIZE_LABELS = Object.fromEntries(SIZE_ORDER.map((id) => [id, SIZES[id].label])) as Record<SizeId, string>;
const SIZE_BLURBS = Object.fromEntries(SIZE_ORDER.map((id) => [id, SIZES[id].blurb])) as Record<SizeId, string>;

export function ThemeScreen() {
  const [theme, setTheme] = useState<ThemeId>(loadTheme);
  const [scheme, setScheme] = useState<SchemeChoice>(loadScheme);
  const [size, setSize] = useState<SizeId>(loadSize);
  return (
    <main className="screen theme-screen">
      <KeptScroll place="theme" className="panel panel-pad glass" data-design-rules="">
        <PageTitle mode="theme">Theme</PageTitle>
        {/* The page's title names this first group, so the group has no heading of its own. */}
        {OFFERED_THEMES.length > 1 && (
          <section className="tray-section" aria-label="Theme">
            <div className="tray">
              <ChoiceBoxes
                name="theme"
                legend="Theme"
                ids={OFFERED_THEMES}
                labels={THEME_LABELS}
                blurbs={THEME_BLURBS}
                value={theme}
                onChoose={(next) => {
                  setTheme(next);
                  saveTheme(next);
                }}
              />
            </div>
          </section>
        )}
        <section className="tray-section" aria-label="Light or dark">
          <h2 className="tray-head">Light or dark</h2>
          <div className="tray">
            <ChoiceBoxes
              name="scheme"
              legend="Light or dark"
              ids={SCHEME_ORDER}
              labels={SCHEME_LABELS}
              value={scheme}
              onChoose={(next) => {
                setScheme(next);
                saveScheme(next);
              }}
            />
          </div>
        </section>
        <section className="tray-section" aria-label="Size">
          <h2 className="tray-head">
            Size
            <HelpTip label="About: Size" tip="Scales text and spacing together, and sets how wide a line of lesson or note text runs." />
          </h2>
          <div className="tray">
            <ChoiceBoxes
              name="size"
              legend="Size"
              ids={SIZE_ORDER}
              labels={SIZE_LABELS}
              blurbs={SIZE_BLURBS}
              value={size}
              onChoose={(next) => {
                setSize(next);
                saveSize(next);
              }}
            />
          </div>
        </section>
      </KeptScroll>
    </main>
  );
}
