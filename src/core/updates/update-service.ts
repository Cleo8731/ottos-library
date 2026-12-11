// Updates of the installed app (the user, 2026-12-07; the shared shape and the rules are in src/shared/updates.ts). This is the logic
// alone: the updater itself (electron-updater on GitHub's releases, or a fake for the screenshot tours) and the backup are given to it,
// so it runs in a test without Electron.
//
// At the app's start, with automatic updates on, the app looks for a newer version and waits for the answer for a short while. When
// one is found, the window shows the update screen: the update is downloaded (or taken from an earlier download), a backup is taken,
// and the app closes and installs it, then opens again. The screen's "Open without updating" opens the app instead, and the update is
// offered by the title strip's Update button. In a session the app looks again every so often (src/main/updates-bridge.ts). A look only looks: a
// newer version shows the Update button at once, and nothing is downloaded until the user asks. The Update button's Update now (or Settings') then
// downloads, backs up and installs in one step. With automatic updates on, a version found in a session is also installed at the
// next start, on the update screen.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { UpdatePhase, UpdateView } from "../../shared/updates.ts";

/** A newer version, as the release describes it. */
export interface UpdateInfo {
  version: string;
  /** What the release says is new, as plain text; null when it says nothing. */
  notes: string | null;
}

/** What the service needs of an updater. */
export interface Updater {
  /** Looks for a version newer than the installed one; null when there is none. Throws when the releases cannot be reached. */
  check(): Promise<UpdateInfo | null>;
  /** Downloads the version the last check found, and checks the file; an earlier complete download is used again. */
  download(onProgress: (percent: number) => void): Promise<void>;
  /** Closes the app and runs the installer, which opens the app again when it is done. */
  install(): void;
}

export type BackupResult = { ok: true } | { ok: false; reason: string };

export interface UpdateServiceDeps {
  /** The version installed now. */
  current: string;
  /** Null when the app runs from the project: nothing is installed, so nothing is updated. */
  updater: Updater | null;
  /** The saved "Update automatically". */
  auto: boolean;
  saveAuto(on: boolean): void;
  /** A backup of the study record, taken right before the installer runs. */
  backup(): Promise<BackupResult>;
  onChange(view: UpdateView): void;
  log?(kind: string, data: Record<string, unknown>): void;
  clock?: Clock;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class UpdateService {
  private readonly deps: UpdateServiceDeps;
  private readonly clock: Clock;
  private auto: boolean;
  private phase: UpdatePhase = "idle";
  private found: UpdateInfo | null = null;
  private percent: number | null = null;
  private problem: string | null = null;
  private checkedAt: string | null = null;
  private atStart = false;
  /** The user asked for the update (the Update button's window, or the update screen at the start), so its download is shown. */
  private asked = false;
  private checking: Promise<UpdateInfo | null> | null = null;
  private downloading: Promise<boolean> | null = null;
  /** Ends the wait at the start with "open" when the user presses Open without updating. */
  private openAnyway: (() => void) | null = null;
  /**
   * Counts the requests to install. An install that waits for its download goes on only while it is still the latest request, so
   * Open without updating (which counts one more) stops the start's install from running later, in the middle of the session.
   */
  private installRequests = 0;

  constructor(deps: UpdateServiceDeps) {
    this.deps = deps;
    this.clock = deps.clock ?? systemClock;
    this.auto = deps.auto;
  }

  view(): UpdateView {
    const version = this.found?.version ?? null;
    return {
      current: this.deps.current,
      supported: this.deps.updater !== null,
      auto: this.auto,
      phase: this.phase,
      version,
      notes: this.found?.notes ?? null,
      percent: this.phase === "downloading" ? this.percent : null,
      problem: this.problem,
      checkedAt: this.checkedAt,
      // The one download the user did not ask to watch (the start's, after Open without updating) runs unseen: the Update button shows once it is ready.
      offered: version !== null && this.phase !== "checking" && (this.phase !== "downloading" || this.asked),
      atStart: this.atStart,
    };
  }

  setAuto(on: boolean): UpdateView {
    this.auto = on;
    this.deps.saveAuto(on);
    this.changed();
    return this.view();
  }

  /**
   * At the app's start, before the study record opens. With automatic updates on, it looks for a newer version and waits up to
   * `waitMs` for the answer. "install": a newer version was found, and the update screen downloads it and installs it (the app closes).
   * "open": nothing newer, no answer in time (the look goes on in the background), automatic updates off, or the user pressed Open
   * without updating. `showScreen` is called when the update screen is needed, before the download starts.
   */
  async start(waitMs: number, showScreen: () => void): Promise<"install" | "open"> {
    if (this.deps.updater === null) return "open";
    // With automatic updates off the app opens at once, and the look runs in the background: a version found shows the Update button.
    if (!this.auto) {
      void this.check();
      return "open";
    }
    const late = Symbol("late");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = await Promise.race([this.check(), new Promise<typeof late>((resolve) => (timer = setTimeout(() => resolve(late), waitMs)))]);
    clearTimeout(timer);
    if (answer === late) {
      this.deps.log?.("update_check_late", { waitMs });
      return "open";
    }
    if (answer === null) return "open";
    this.atStart = true;
    this.asked = true;
    this.changed();
    showScreen();
    const opened = new Promise<"open">((resolve) => (this.openAnyway = () => resolve("open")));
    const installed = this.installNow().then((view) => (view.phase === "installing" ? ("install" as const) : undefined));
    // A failed download or backup leaves the screen up with the problem and its Open button; only that button or the install ends the wait.
    const result = await Promise.race([opened, installed.then((r) => r ?? opened)]);
    this.atStart = false;
    this.openAnyway = null;
    this.changed();
    return result;
  }

  /** The update screen's Open without updating. The download goes on in the background, and the Update button offers the update when it is ready. */
  skipAtStart(): void {
    this.asked = false;
    this.installRequests++;
    this.openAnyway?.();
  }

  /**
   * Looks for a newer version, unless a look is running. The releases' newest version is always the one taken: an app left open while
   * two releases come out swaps the version it found for the later one, and drops the earlier download. While a version is
   * downloading or installing, it is kept and no look is made. Nothing is downloaded here: that waits for Update now. A failed look is
   * kept as the problem (Settings shows it); nothing else shows it.
   */
  async check(): Promise<UpdateInfo | null> {
    const updater = this.deps.updater;
    if (updater === null) return null;
    if (this.checking !== null) return this.checking;
    if (this.phase === "downloading" || this.phase === "installing") return this.found;
    // A look made with nothing found yet shows as "checking"; a second look, with a version already offered, keeps the Update button as it is.
    const firstLook = this.found === null;
    if (firstLook) {
      this.phase = "checking";
      this.changed();
    }
    this.checking = updater
      .check()
      .then((info) => {
        this.problem = null;
        this.deps.log?.("update_checked", { current: this.deps.current, found: info?.version ?? null });
        // Null with a version already found means that version is still the newest: it stays offered.
        if (info !== null && info.version !== this.found?.version) {
          this.found = info;
          if (this.phase === "ready") this.phase = "available";
        }
        return this.found;
      })
      .catch((e: unknown) => {
        this.problem = `The app could not look for an update: ${message(e)}`;
        this.deps.log?.("update_check_failed", { error: message(e) });
        return this.found;
      })
      .finally(() => {
        this.checking = null;
        this.checkedAt = timestamp(this.clock());
        if (this.phase === "checking" || this.phase === "idle") this.phase = this.found === null ? "idle" : "available";
        this.changed();
      });
    return this.checking;
  }

  /**
   * The Update button's Update now, and the update screen at the start: downloads the update if it is not downloaded yet, takes a backup, and
   * runs the installer, which closes the app. A failed download or backup stops there with the problem; nothing is installed.
   */
  async installNow(): Promise<UpdateView> {
    const updater = this.deps.updater;
    if (updater === null || this.found === null || this.phase === "installing") return this.view();
    const request = ++this.installRequests;
    this.asked = true;
    this.problem = null;
    this.changed();
    if (this.phase !== "ready" && !(await this.download())) return this.view();
    if (request !== this.installRequests) return this.view();
    this.phase = "installing";
    this.changed();
    const backup = await this.deps.backup().catch((e: unknown): BackupResult => ({ ok: false, reason: message(e) }));
    if (!backup.ok) {
      this.phase = "ready";
      this.problem = `The backup before the update failed, so nothing was installed: ${backup.reason}`;
      this.deps.log?.("update_backup_failed", { version: this.found.version, error: backup.reason });
      this.changed();
      return this.view();
    }
    this.deps.log?.("update_installing", { from: this.deps.current, to: this.found.version, atStart: this.atStart });
    updater.install();
    return this.view();
  }

  /** Downloads the version found; true once it is ready. A second call while one runs waits for the same download. */
  private download(): Promise<boolean> {
    const updater = this.deps.updater;
    if (updater === null || this.found === null) return Promise.resolve(false);
    if (this.phase === "ready") return Promise.resolve(true);
    if (this.downloading !== null) return this.downloading;
    this.phase = "downloading";
    this.percent = 0;
    this.changed();
    this.downloading = updater
      .download((percent) => {
        this.percent = Math.max(0, Math.min(100, Math.round(percent)));
        this.changed();
      })
      .then(() => {
        this.phase = "ready";
        this.problem = null;
        this.deps.log?.("update_downloaded", { version: this.found?.version });
        return true;
      })
      .catch((e: unknown) => {
        this.phase = "available";
        this.problem = `The update could not be downloaded: ${message(e)}`;
        this.deps.log?.("update_download_failed", { error: message(e) });
        return false;
      })
      .finally(() => {
        this.downloading = null;
        this.percent = null;
        this.changed();
      });
    return this.downloading;
  }

  private changed(): void {
    this.deps.onChange(this.view());
  }
}

/**
 * A release's notes as plain text. GitHub gives them as HTML (from Markdown); the window shows text, never the release's HTML. Items
 * become "• " lines, paragraphs and line breaks become new lines, every other tag goes, and the common entities are read.
 */
export function releaseNotesText(notes: unknown): string | null {
  const html = Array.isArray(notes)
    ? notes.map((n: unknown) => (typeof n === "object" && n !== null && typeof (n as { note?: unknown }).note === "string" ? (n as { note: string }).note : "")).join("\n")
    : typeof notes === "string"
      ? notes
      : "";
  // The line breaks between tags are only the HTML's layout; the tags themselves say where the lines go.
  const text = html
    .replace(/>\s*\n\s*</g, "><")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/li>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|ul|ol)>/gi, "\n\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text === "" ? null : text;
}
