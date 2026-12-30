// What the window opens on: the update screen while the app installs an update found at its start, the setup screen when the computer
// has no git, else the app. The main process decides at its start (src/main/index.ts); on the update and setup screens it has
// registered only what they call, and the window loads again when the app opens.
import { useEffect, useState } from "react";
import type { GitState } from "../shared/git-setup.ts";
import { App } from "./App.tsx";
import { FindBar } from "./find/FindBar.tsx";
import { GitSetupScreen } from "./setup/GitSetupScreen.tsx";
import { UpdateStartScreen, useUpdates } from "./updates/Updates.tsx";

export function Root() {
  const [git, setGit] = useState<GitState | undefined>(undefined);
  const updates = useUpdates();
  useEffect(() => {
    void window.otto.getGitState().then(setGit);
  }, []);
  if (git === undefined || updates === undefined) return null;
  if (updates.atStart) return <UpdateStartScreen view={updates} />;
  if (!git.ready) return <GitSetupScreen />;
  return (
    <>
      <App />
      <FindBar />
    </>
  );
}
