// Settings, "Checking code" (RD-59): whether Docker Desktop is there and running, which the app
// needs to check answers by running code in a sealed container. When it is missing, Install Docker Desktop
// installs it with Windows' own installer (winget), and a link to Docker's page is there for installing it
// by hand. When it is installed but stopped, Start Docker Desktop opens it (the app also does that by itself
// when it needs to run code). Below, the list of the containers the app downloaded or built, each with Remove (RD-62).
// The page looks again by itself (look-again.ts), so what it says follows Docker with no press. An install and a Remove go on when Settings is closed, so
// the app keeps how each stands (lasting.ts), and opening the page again shows the install still running or how it ended.
import { useCallback, useEffect, useState } from "react";
import { checkingMessage, type CheckingState, type ContainerRowView, type ContainersView, type DockerInstallResult, type DockerStartStatus } from "../../shared/checking.ts";
import { sizeText } from "../../shared/finder.ts";
import { useDockerStart, useOwnDockerLine } from "../DockerStart.tsx";
import { readForWork, useLasting, useUntilSeen } from "../lasting.ts";
import { useLookAgain } from "../look-again.ts";
import { RemoveAsk } from "../RemoveAsk.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { useDestination } from "../banner-target.ts";

/** Where an install from this page stands: not asked, running, or how it ended. */
export type InstallState = { kind: "idle" } | { kind: "installing" } | { kind: "done"; result: DockerInstallResult };

interface ViewProps {
  /** Null while Docker is being looked for. */
  state: CheckingState | null;
  /** The recorded containers; null while they are being read. */
  containers?: ContainersView | null;
  /** Remove after the user's yes; resolves to the reason when it did not work. */
  onRemove?: (reference: string) => Promise<string | null>;
  /** The app's start of Docker Desktop, if one is going or has ended; null when not known. */
  start?: DockerStartStatus | null;
  onStart?: () => void;
  startingHere?: boolean;
  install?: InstallState;
  onInstall?: () => void;
}

/** The words for an install that ended, and whether they are good news. */
function installOutcome(result: DockerInstallResult): { text: string; good: boolean } {
  if (!result.ok) return { text: result.message, good: false };
  if (result.restartNeeded) return { text: "Docker Desktop is installed. Restart Windows to finish, then open the app again.", good: true };
  return { text: "Docker Desktop is installed. The first time it opens it asks you to accept Docker's terms.", good: true };
}

export function CheckingView({ state, containers = null, onRemove, start = null, onStart, startingHere = false, install = { kind: "idle" }, onInstall }: ViewProps) {
  const message = state === null ? null : checkingMessage(state);
  const root = useDestination<HTMLDivElement>("settings");
  const installing = install.kind === "installing";
  const starting = startingHere || start?.state === "starting";
  const outcome = install.kind === "done" ? installOutcome(install.result) : null;
  // An install that needs Windows to restart first leaves Docker Desktop unable to start until then, so Start is not offered.
  const restartFirst = install.kind === "done" && install.result.ok && install.result.restartNeeded;
  const canInstall = state?.docker === "missing" && onInstall !== undefined && !restartFirst;
  const canStart = state?.docker === "stopped" && onStart !== undefined && !restartFirst;
  return (
    <>
      <div role="status" ref={message === null ? undefined : root}>
        {message === null ? (
          <p className="settings-codex">Looking for Docker Desktop…</p>
        ) : restartFirst && outcome !== null ? (
          // Until Windows restarts, the restart is all there is to say.
          <p className="settings-codex">{outcome.text}</p>
        ) : (
          // Each state is said plainly, not as a fault: the buttons under it start or install Docker Desktop.
          <p className="settings-codex" data-destination="checking">
            {starting && state?.docker === "stopped" ? "Docker Desktop can take a minute to start." : message.text}
          </p>
        )}
      </div>
      {/* One button at most: what the user can do about Docker Desktop now. A running Docker needs none. */}
      {canInstall && (
        <div className="button-row settings-docker-actions">
          <WorkButton className="primary" working={installing} workingLabel="Installing Docker Desktop…" tick={false} onClick={onInstall}>
            Install Docker Desktop
          </WorkButton>
        </div>
      )}
      {canStart && (
        <div className="button-row settings-docker-actions">
          <WorkButton className="primary" working={starting} workingLabel="Starting Docker Desktop…" tick={false} onClick={onStart}>
            Start Docker Desktop
          </WorkButton>
        </div>
      )}
      {/* How the press ended stands right under its button. */}
      {outcome !== null &&
        !restartFirst &&
        (outcome.good ? (
          <p className="settings-codex" role="status">
            {outcome.text}
          </p>
        ) : (
          <WorkError>{outcome.text}</WorkError>
        ))}
      {start?.state === "failed" && state?.docker !== "running" && <WorkError>{start.reason}</WorkError>}
      {canInstall && (
        <p className="hint settings-docker-how">
          Windows asks for your permission and may need to restart. The download is several hundred megabytes and can take ten minutes or more. Keep the app open until it finishes.
        </p>
      )}
      {/* The other way in stands under the button, as on the page that sets up Git; the installer's own failures name this link. */}
      {message?.showDownload === true && state !== null && !restartFirst && (
        <p className="settings-docker-own">
          {canInstall && "Or "}
          <a href={state.downloadUrl} target="_blank" rel="noreferrer">
            Download Docker Desktop
          </a>
          {canInstall && " and install it yourself"}.
        </p>
      )}
      {containers === null ? <p className="settings-codex">Reading the containers from Docker…</p> : <ContainerList view={containers} onRemove={onRemove} />}
    </>
  );
}

/** The size line: from Docker when it is running, else the noted size, said plainly. */
function sizeLine(row: ContainerRowView): string {
  if (row.presence === "gone") return "Docker no longer has it";
  return row.sizeBytes === null ? "Size unknown" : `${sizeText(row.sizeBytes)} on disk`;
}

function ContainerList({ view, onRemove }: { view: ContainersView; onRemove: ViewProps["onRemove"] }) {
  const [asking, setAsking] = useState<string | null>(null);
  /** The container last kept: its Remove button comes back with the keyboard. */
  const [kept, setKept] = useState<string | null>(null);
  // A Remove may start Docker Desktop first, which takes a while: which one is being removed, and why one failed, are the app's to keep.
  const [working, setWorking] = useLasting<string | null>("container-remove/working", null);
  const [problem, setProblem] = useUntilSeen<{ reference: string; reason: string } | null>("container-remove/problem", null);
  if (view.rows.length === 0) return <p className="settings-codex settings-containers-none">The app has not downloaded or built any containers yet.</p>;
  const remove = (reference: string): void => {
    setWorking(reference);
    setProblem(null);
    void (onRemove?.(reference) ?? Promise.resolve(null)).then((reason) => {
      setWorking(null);
      setAsking(null);
      setProblem(reason ? { reference, reason } : null);
    });
  };
  return (
    <div className="settings-containers">
      <h2 className="settings-heading">Containers and base images</h2>
      {view.docker !== "running" && (
        <p className="settings-container-note">
          Sizes are from the last download or build. {view.docker === "stopped" ? "Remove starts Docker Desktop first." : "Docker Desktop is needed to remove containers."}
        </p>
      )}
      {problem && !view.rows.some((row) => row.reference === problem.reference) && <WorkError>{problem.reason}</WorkError>}
      <ul className="tray">
        {view.rows.map((row) => (
          <li key={row.reference} className="tray-card settings-container">
            <p className="settings-container-name">
              <b>{row.kind === "image" ? `Base image ${row.reference}` : `${row.languageName} checking container`}</b>
              {row.kind === "image" && <span className="muted"> for {row.languageName}</span>}
              {row.kind === "checking" && <code>{row.reference}</code>}
            </p>
            {row.kind === "checking" && (
              <p>
                Built on {row.base}, with {row.libraries.length === 0 ? "no extra libraries" : row.libraries.map((l) => `${l.name} ${l.version}`).join(", ")}.
              </p>
            )}
            <p>
              {sizeLine(row)}.{" "}
              {row.unused
                ? "No longer used: replaced by a newer one."
                : row.courses.length === 0
                  ? row.kind === "image"
                    ? "No course uses it now."
                    : ""
                  : `Used by ${row.courses.join(", ")}.`}
              {row.kind === "image" && row.builtOn > 0 && ` ${row.builtOn} checking container${row.builtOn === 1 ? " is" : "s are"} built on it.`}
              {row.kept && " It was in Docker before the app asked for it."}
            </p>
            {problem?.reference === row.reference && <WorkError>{problem.reason}</WorkError>}
            {working === row.reference ? (
              <p role="status">Removing…</p>
            ) : asking === row.reference ? (
              <RemoveAsk
                question={row.removeSentence}
                onKeep={() => {
                  setKept(row.reference);
                  setAsking(null);
                }}
                onRemove={() => remove(row.reference)}
              />
            ) : (
              <button
                type="button"
                className="quiet danger-quiet"
                aria-label={`Remove ${row.reference}`}
                disabled={view.docker === "missing" || working !== null}
                autoFocus={kept === row.reference}
                onClick={() => setAsking(row.reference)}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The name the install is kept under; there is one Docker Desktop, so one name. */
const DOCKER_INSTALL = "docker-install";
const NOT_ASKED: InstallState = { kind: "idle" };
/** What is not forgotten when the page is left: a running install, and one that waits for Windows to restart (Start stays off until then). */
const installStays = (install: InstallState): boolean => install.kind === "installing" || (install.kind === "done" && install.result.ok && install.result.restartNeeded);

/** Work can outlive this tab. A start requested elsewhere has its own corner notice. */
export function useCheckingBusy(): boolean {
  const [install] = useUntilSeen<InstallState>(DOCKER_INSTALL, NOT_ASKED, installStays);
  const [removing] = useLasting<string | null>("container-remove/working", null);
  const start = useWork("docker-start");
  return install.kind === "installing" || removing !== null || start.working;
}

export function CheckingSection() {
  const [state, setState] = useState<CheckingState | null>(null);
  const [containers, setContainers] = useState<ContainersView | null>(null);
  const [install, setInstall] = useUntilSeen<InstallState>(DOCKER_INSTALL, NOT_ASKED, installStays);
  const start = useDockerStart();
  const launch = useWork("docker-start", state);
  // This page says itself how a start of Docker Desktop is going.
  useOwnDockerLine(true);
  // What is shown stays until the new answer is here, so a look the page makes by itself never blanks it.
  const look = useCallback(async (): Promise<void> => {
    const [docker, list] = await Promise.all([readForWork(window.otto.getCheckingState()), window.otto.getContainers()]);
    setState(docker);
    setContainers(list);
  }, []);
  useEffect(() => void look(), [look]);
  // An install that ended, here or while Settings was closed, changes what Docker says.
  const installKind = install.kind;
  useEffect(() => {
    if (installKind === "done") void look();
  }, [installKind, look]);
  // While Docker Desktop is missing or stopped the user may be installing or starting it by hand, so the page keeps looking.
  useLookAgain(look, state !== null && state.docker !== "running" && installKind !== "installing" && !launch.working);
  // A start that ends, here or anywhere in the app, changes what this page says.
  const startState = start?.state;
  useEffect(() => {
    if (startState === "started" || startState === "failed") void look();
  }, [startState, look]);
  const startDocker = (): void => void launch.run(async () => {
    const end = await window.otto.startDocker();
    // When Docker is running already the starter may keep its status, so there is no change to trigger a look.
    if (end.state === "idle" || end.state === startState) await look();
  });
  const installDocker = useCallback(() => {
    setInstall({ kind: "installing" });
    void window.otto.installDocker().then((result) => setInstall({ kind: "done", result }));
  }, [setInstall]);
  const remove = useCallback(async (reference: string): Promise<string | null> => {
    const result = await window.otto.removeContainer(reference);
    setContainers(await window.otto.getContainers());
    return result.ok ? null : result.reason;
  }, []);
  return <CheckingView state={state} containers={containers} onRemove={remove} start={start} startingHere={launch.working} onStart={startDocker} install={install} onInstall={installDocker} />;
}
