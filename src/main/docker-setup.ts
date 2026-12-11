// The app's one Docker helper set: the runner every Docker look goes through, the starter that opens Docker Desktop when the app is about
// to use Docker, and the installer behind Settings' Install button. They are made once, where the app starts, and handed to what uses Docker.
import { callsSwitchedOff } from "../core/calls/no-calls.ts";
import { spawnRunner, type CommandRunner } from "../core/containers/command-runner.ts";
import { findDocker } from "../core/containers/docker.ts";
import { DockerStarter, launchDetached } from "../core/containers/docker-start.ts";
import { DockerInstaller } from "../core/docker-install.ts";
import { startProcess } from "../core/process.ts";
import type { DockerStartStatus } from "../shared/checking.ts";
import { fakeNoDocker, fakeStoppedDocker, refusingLaunch, refusingStarter, type Fakes } from "./fakes.ts";

export interface DockerSetup {
  runner: CommandRunner;
  starter: DockerStarter;
  installer: DockerInstaller;
}

export interface DockerSetupOptions {
  fakes: Fakes;
  /** Writes an event to the log. */
  log: (kind: string, data: Record<string, unknown>) => void;
  /** Told each time the start's status changes. */
  onStartChange: (status: DockerStartStatus) => void;
}

export function createDockerSetup(options: DockerSetupOptions): DockerSetup {
  const { fakes } = options;
  const off = callsSwitchedOff();
  const stopped = fakes.dockerStopped ? fakeStoppedDocker(spawnRunner, fakes.waitMs) : undefined;
  // A faked missing Docker stays missing until the fake installer has succeeded; then the looks go to what is under it.
  const missing = fakes.noDocker ? fakeNoDocker(stopped?.runner ?? spawnRunner, fakes.waitMs) : undefined;
  const runner = missing?.runner ?? stopped?.runner ?? spawnRunner;
  const starter = new DockerStarter({
    runner,
    // A copy of the app with its model calls switched off never opens a real Docker Desktop (its start then fails at once).
    launch: stopped?.launch ?? (off ? refusingLaunch : launchDetached),
    ...(stopped === undefined ? {} : { timeoutMs: stopped.timeoutMs }),
    onChange: options.onStartChange,
    log: options.log,
  });
  const installer = new DockerInstaller({
    start: missing?.start ?? (off ? refusingStarter : startProcess),
    find: () => findDocker(runner),
  });
  return { runner, starter, installer };
}
