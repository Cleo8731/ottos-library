// The banner for what the figures of notes need from the user, on the Notifications page and at the top of the Library (src/shared/figures.ts): a yes to the download of the
// drawing tools, or Docker Desktop. It shows only while a figure waits and cannot be drawn, and while the app downloads more
// for the tools because a figure asked for it. A download goes on in the main process, so leaving the page and coming back
// shows the same bar.
import { TriangleAlert } from "lucide-react";
import { useEffect, type ReactElement } from "react";
import { FIGURE_TOOLS_DISK_MB, FIGURE_TOOLS_DOWNLOAD_MB, type FiguresView } from "../../shared/figures.ts";
import { HelpTip } from "../HelpTip.tsx";
import { pointAt } from "../banner-target.ts";
import { setLasting, useLasting } from "../lasting.ts";
import { openView } from "../nav.ts";

const TOOLS_TIP = `The app draws a figure by running drawing code inside a sealed Docker container, where the code can reach nothing on this computer. The download is that container. It takes ${FIGURE_TOOLS_DISK_MB} MB in Docker's own store.`;

const KEY = "figures/view";
const keep = (view: FiguresView): void => setLasting<FiguresView | null>(KEY, view, null);

/** What the figures need now; null until the first answer. */
export function useFigures(): FiguresView | null {
  const [view] = useLasting<FiguresView | null>(KEY, null);
  useEffect(() => {
    void window.otto.getFigures().then(keep);
    return window.otto.onFiguresChanged(keep);
  }, []);
  return view;
}

/** What the figures wait for the user for; null while they wait for nothing, and while a download runs. */
export function figuresAsk(view: FiguresView): "docker-missing" | "docker-stopped" | "download" | "failed" | null {
  if (view.getting !== null || view.waiting === 0 || view.need === null) return null;
  if (view.need === "docker-missing" || view.need === "docker-stopped") return view.need;
  return view.toolsProblem === null ? "download" : "failed";
}

export function FiguresBanner(): ReactElement | null {
  const view = useFigures();
  return view === null ? null : <FiguresBannerView view={view} />;
}

export function FiguresBannerView({ view }: { view: FiguresView }): ReactElement | null {
  const { getting } = view;
  if (getting !== null) {
    const total = getting.total === null ? null : getting.total * 2;
    return (
      <section className="banner figures-banner" aria-label="Downloading the drawing tools" aria-busy="true">
        <p className="banner-question">{view.more ? "Downloading more drawing tools for a figure…" : getting.phase === "installing" ? "Installing the drawing tools…" : "Downloading the drawing tools…"}</p>
        {/* Each package is downloaded, then installed: the bar counts both. Before Docker has said how many there are, it only moves. */}
        {total === null ? <progress className="figures-progress" /> : <progress className="figures-progress" max={total} value={getting.downloaded + getting.installed} />}
      </section>
    );
  }
  const ask = figuresAsk(view);
  if (ask === null) return null;

  if (ask === "docker-missing") {
    return (
      <section className="banner figures-banner" aria-label="Figures need Docker Desktop">
        <p className="banner-question">Docker Desktop is not installed on this computer, so your notes&apos; figures cannot be drawn yet. Settings &gt; Checking code can install it.</p>
        <div className="banner-actions">
          <button type="button" className="quiet" onClick={() => {
            pointAt("settings", "checking");
            openView("settings", "target");
          }}>Open</button>
        </div>
      </section>
    );
  }
  if (ask === "docker-stopped") {
    return (
      <section className="banner figures-banner is-trouble" aria-label="Figures need Docker Desktop">
        <p className="banner-question">
          <TriangleAlert size={15} strokeWidth={1.8} className="banner-mark" aria-hidden="true" />
          Docker Desktop did not start, so your notes&apos; figures are not drawn.
        </p>
        <div className="banner-actions">
          <button type="button" className="quiet" onClick={() => void window.otto.startDockerForFigures()}>
            Start Docker Desktop
          </button>
        </div>
      </section>
    );
  }
  const failed = ask === "failed";
  return (
    <section className={`banner figures-banner${failed ? " is-trouble" : ""}`} aria-label="The drawing tools for your notes' figures">
      <p className="banner-question">
        {failed && <TriangleAlert size={15} strokeWidth={1.8} className="banner-mark" aria-hidden="true" />}
        {failed ? `The drawing tools were not downloaded: ${view.toolsProblem}` : `Please confirm the download of the drawing tools for your notes' figures: ${FIGURE_TOOLS_DOWNLOAD_MB} MB.`}
        <HelpTip tip={TOOLS_TIP} label="What the drawing tools are" />
      </p>
      <div className="banner-actions">
        <button type="button" className="quiet" onClick={() => void window.otto.getFigureTools().then(keep)}>
          Download
        </button>
      </div>
    </section>
  );
}
