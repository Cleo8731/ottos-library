// Settings > "Checking code" (RD-59): whether the app can run code in a sealed container to check an
// answer. It needs Docker Desktop. The app can install it for the user (Windows' installer, winget) and
// start it when it is needed; the user can also do either by hand. This is what the window and the main
// process agree on; both import it.

/** Docker's page for downloading Docker Desktop. */
export const DOCKER_DOWNLOAD_URL = "https://www.docker.com/products/docker-desktop/";

/** missing: no Docker program found; stopped: found, but its engine does not answer; running: ready. */
export type DockerStatus = "missing" | "stopped" | "running";

export interface CheckingState {
  docker: DockerStatus;
  /** The engine's version when it is running; null otherwise. */
  engineVersion: string | null;
  downloadUrl: string;
}

/** What Settings says about the state, in plain words. `showDownload` adds the link to Docker's page. */
export function checkingMessage(state: CheckingState): { text: string; showDownload: boolean } {
  switch (state.docker) {
    case "missing":
      return {
        text: "The app can check some answers by running code in a sealed container, a box on your computer that has no internet and cannot see your files. That needs Docker Desktop, which is not installed here. Docker Desktop is free for personal use.",
        showDownload: true,
      };
    case "stopped":
      return { text: "Docker Desktop is installed but not running. The app starts it by itself when it needs to run code, or you can start it now.", showDownload: false };
    case "running":
      return {
        text: `Docker Desktop is running${state.engineVersion === null ? "" : ` (its engine, the part that runs containers, is version ${state.engineVersion})`}. The app can check answers by running code in a sealed container once a course has one.`,
        showDownload: false,
      };
  }
}

/** One container in Settings' list (RD-62): a base image the app downloaded, or a checking container it built. */
export interface ContainerRowView {
  /** The name in Docker's store. */
  reference: string;
  kind: "image" | "checking";
  /** The language it is for, by its id in the app's table, and its plain name ("Python"). A base image is the base of a language's containers. */
  language: string;
  languageName: string;
  /** For a checking container: the base image it was built on, and its libraries with their versions. */
  base: string | null;
  libraries: { name: string; version: string }[];
  sizeBytes: number | null;
  /** "docker": read from Docker just now; "recorded": the size noted when it was downloaded or built (Docker is not running); "none": never known. */
  sizeFrom: "docker" | "recorded" | "none";
  /** "gone": Docker no longer has it (removed by hand); "unknown": Docker is not running, so it could not be asked. */
  presence: "present" | "gone" | "unknown";
  /** The courses (by name) that use it now: for a checking container, the courses whose checks run in it. */
  courses: string[];
  /** A checking container no course uses any more, because a newer one replaced it. */
  unused: boolean;
  /** For a base image: how many checking containers the app built on it. */
  builtOn: number;
  /** True when the image was in Docker before the app asked for it, so Remove only makes the app forget it. */
  kept: boolean;
  /** The one plain sentence Remove asks before it removes. */
  removeSentence: string;
}

export interface ContainersView {
  docker: DockerStatus;
  rows: ContainerRowView[];
}

export type RemoveContainerResult = { ok: true } | { ok: false; reason: string };

/**
 * Whether the app is starting Docker Desktop, and how that went. `idle`: nothing has been started since the app opened (or Docker was
 * found running by itself after a failure). `started` stays until the next start.
 */
export type DockerStartStatus =
  | { state: "idle" }
  /** `since` is the time the start began, ISO 8601. */
  | { state: "starting"; since: string }
  | { state: "started" }
  /** `reason` is in plain words, for the screen. */
  | { state: "failed"; reason: string };

/** How the app's install of Docker Desktop (Windows' installer, winget) ended. Every `message` is in plain words, for the screen. */
export type DockerInstallResult =
  /** `restartNeeded`: Windows must restart before Docker Desktop works. */
  | { ok: true; restartNeeded: boolean }
  | { ok: false; why: "winget_missing" | "failed" | "timed_out" | "not_found_after" | "busy"; message: string };

/** The "Checking code" part of the bridge between the window and the main process. `OttoApi` extends this. */
export interface CheckingApi {
  /** Looks for Docker Desktop and asks whether its engine is running. Each call looks again. */
  getCheckingState(): Promise<CheckingState>;
  /** Every container the app recorded, with its size from Docker when Docker is running. */
  getContainers(): Promise<ContainersView>;
  /** Remove on a row, after the user said yes to its sentence. */
  removeContainer(reference: string): Promise<RemoveContainerResult>;
  /** Starts Docker Desktop when it is installed but not running, and resolves with how the start ended (at once when Docker already runs). */
  startDocker(): Promise<DockerStartStatus>;
  /** The start's status now, for a window that opens in the middle of one. */
  getDockerStart(): Promise<DockerStartStatus>;
  /** Called with each change of the start's status, in every window. Returns the function that stops listening. */
  onDockerStartChanged(listener: (status: DockerStartStatus) => void): () => void;
  /** Installs Docker Desktop with Windows' installer. Resolves when the installer has ended (it can take many minutes). */
  installDocker(): Promise<DockerInstallResult>;
}

export const CHECKING_CHANNELS = {
  getCheckingState: "otto:get-checking-state",
  getContainers: "otto:get-containers",
  removeContainer: "otto:remove-container",
  startDocker: "otto:start-docker",
  getDockerStart: "otto:get-docker-start",
  dockerStartChanged: "otto:docker-start-changed",
  installDocker: "otto:install-docker",
} as const;
