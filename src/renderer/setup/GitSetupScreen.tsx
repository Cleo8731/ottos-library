// The screen the app opens on when the computer has no git (Git for Windows): what git is for, Install Git (Windows' own installer,
// winget) and a link to install it by hand. The screen looks for git by itself, every few seconds and when its window comes back to
// the front (look-again.ts), so a git installed by hand is found with no press. When git is found the main process restarts the app into itself.
import { useEffect, useState } from "react";
import { GIT_DOWNLOAD_URL } from "../../shared/git-setup.ts";
import { useLookAgain } from "../look-again.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import "../firstrun/firstrun.css";

interface ViewProps {
  /** The install is running. */
  installing: boolean;
  /** Why the install did not get git found, in plain words. */
  problem: string | null;
  /** Git was found: the app is restarting. */
  restarting: boolean;
  onInstall: () => void;
}

/** The screen for a given state; the screen below holds the state. */
export function GitSetupView({ installing, problem, restarting, onInstall }: ViewProps) {
  if (restarting) {
    return (
      <main className="first-run git-setup">
        <section className="first-run-card glass" role="status">
          <h1>Git is installed</h1>
          <p className="lead">Restarting the app…</p>
        </section>
      </main>
    );
  }
  return (
    <main className="first-run git-setup">
      <section className="first-run-card glass" aria-labelledby="git-setup-title">
        <h1 id="git-setup-title">Otto's Library needs Git</h1>
        <p className="lead">Git keeps every version of your notes so you can look back and undo a change. Git is free.</p>
        <div className="button-row">
          <WorkButton className="primary" working={installing} workingLabel="Installing Git…" tick={false} onClick={onInstall}>
            Install Git
          </WorkButton>
        </div>
        {problem !== null && <WorkError>{problem}</WorkError>}
        <p className="hint git-setup-how">Windows may ask for your permission. Installation takes a minute or two. The app restarts automatically once Git is installed.</p>
        <p className="git-setup-own">
          Or install it yourself from{" "}
          <a href={GIT_DOWNLOAD_URL} target="_blank" rel="noreferrer">
            gitforwindows.org
          </a>
          .
        </p>
      </section>
    </main>
  );
}

export function GitSetupScreen() {
  const work = useWork("git-setup");
  const [restarting, setRestarting] = useState(false);
  useEffect(() => {
    document.title = "Set up Otto's Library";
  }, []);
  // The user may install Git by hand, so the screen keeps looking. A look that does not find it says nothing; while the app's own
  // install runs, the main process does not look. After a found git the app restarts within a moment; the screen stays until then.
  useLookAgain(async () => {
    if ((await window.otto.checkGitAgain()).ok) setRestarting(true);
  }, !work.working && !restarting);
  const install = (): void =>
    void work.run(async () => {
      const result = await window.otto.installGit();
      if (result.ok) setRestarting(true);
      return result;
    });
  return <GitSetupView installing={work.working} problem={work.error} restarting={restarting} onInstall={install} />;
}
