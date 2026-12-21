// The tool finder (RD-61, RD-64): after a course plan's yes it names the languages the subject's questions could be
// checked in, and the libraries for each language that has a library index. The app checks each name in the public
// registries, and the user decides whether to download.
//
// What it does, in order:
// 1. `find`: one model call (finder-job.ts), then a registry check of the base image and of each library. A name
//    the registry does not have is dropped and listed as not found. The pick waits on the course's card for the
//    user's yes. It follows the user's press (the yes of the plan, "Find tools again", the one-time offer), so it
//    runs past the usage stop, and it runs in the background: nothing waits for it.
// 2. `download`: after the user's yes, for each ticked language pulls its base if Docker lacks it and builds the
//    subject's checking container for that language with the ticked libraries (downloads.ts), and records it.
// 3. A writer may ask for a library it lacks (library-request.ts): each request is looked up, shown as a small
//    yes card, and `addRequest` rebuilds the language's checking container with the library added.
//
// A failed call shows on the card with Try again; nothing here starts again by itself.
import { noAnswerWords, type CallDeps } from "../calls/call.ts";
import { describeOutage } from "../calls/outage.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { conceptRows, planRow } from "../librarian/state.ts";
import type { SubjectMode } from "../../shared/first-run.ts";
import { spawnRunner, type CommandRunner } from "./command-runner.ts";
import { dockerCliOf, findDocker, type DockerCli, type DockerState } from "./docker.ts";
import { buildCheckingContainer, localImageSize, pullImage, type Progress } from "./downloads.ts";
import { TermLogs } from "../term-log.ts";
import type { TermLine } from "../../shared/terminal.ts";
import { sizeText } from "../../shared/finder.ts";
import { runFinder, type FinderAnswer } from "./finder-job.ts";
import { subjectTools } from "./finder-view.ts";
import {
  allFinds,
  dismissOffer,
  getFind,
  getRequest,
  requestsOf,
  saveFind,
  setCurrentReference,
  updateRequest,
  currentRecipe,
  type FinderPick,
  type NotFoundName,
  type PickedLanguage,
  type PickedLibrary,
} from "./finder-state.ts";
import { languageById, normalizeLibraryName, requireLanguage, type Language, type LanguageId } from "./languages.ts";
import { checkImage, checkLibrary, checkNpmLibrary, DEFAULT_PYTHON, fetchNetwork, type CheckResult, type LibraryFound, type RegistryNetwork } from "./registry.ts";
import type { PinnedLibrary } from "./store.ts";

export interface FinderOptions {
  db: StudyDb;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. */
  call?: Omit<CallDeps, "db" | "clock">;
  /** Given to every call, which reports its readings to it (the finder itself never waits on the usage stop). */
  usage?: PlanUsage;
  /** Asks the registries about a name; tests pass a fake. */
  network?: RegistryNetwork;
  /** Runs the Docker program; tests pass a fake. */
  runner?: CommandRunner;
  /** Looks at Docker where the app is about to use it (Download, Add), starting Docker Desktop first if it is installed but not running. Default: only looks. */
  ensureDocker?: () => Promise<DockerState>;
  /** Called after what the window shows has changed. */
  onChange?: () => void;
}

/** The Python version a base image carries: "3.13" for "python:3.13-slim". */
export function pythonOfBase(base: string): string {
  return /^python:(\d+\.\d+)/.exec(base)?.[1] ?? DEFAULT_PYTHON;
}

/** Asks a language's library index about one library (PyPI for Python, npm for JavaScript); `base` is the language's image, which PyPI's wheel choice needs. */
function checkLibraryIn(network: RegistryNetwork, language: Language, name: string, base: string): Promise<CheckResult<LibraryFound>> {
  if (language.index === "npm") return checkNpmLibrary(network, name);
  return checkLibrary(network, name, undefined, pythonOfBase(base));
}

/** What a call that did not work comes to, in plain words for the card. */
function failureText(result: { outcome: string; reason: string; outage?: Parameters<typeof describeOutage>[0] }): string {
  if (result.outage !== undefined) return `${describeOutage(result.outage)} Press Try again when that is fixed.`;
  if (result.outcome === "declined") return result.reason;
  if (result.outcome === "timeout") return "The tool finder took too long and was stopped. Press Try again.";
  const none = noAnswerWords(result);
  if (none !== null) return `${none} Press Try again.`;
  if (result.outcome === "refused_shape") return `The tool finder's answer did not pass the app's checks, even after a rewrite (${result.reason.replace(/^the output was refused twice: /, "")}). Press Try again.`;
  return `The tool finder's call failed (${result.reason}). Press Try again.`;
}

export class ToolFinder {
  private readonly o: FinderOptions;
  private readonly clock: Clock;
  private readonly network: RegistryNetwork;
  private readonly runner: CommandRunner;
  private readonly ensureDocker: () => Promise<DockerState>;
  private readonly finding = new Set<string>();
  private readonly downloading = new Set<string>();
  private readonly adding = new Set<number>();
  /**
   * What the latest download or Add of a subject's tools printed, by subject, for the card's terminal box: Docker's own lines under
   * the app's line for each stage, and how it ended. Kept until the app closes or the subject's next download or Add starts.
   */
  private readonly logs: TermLogs<string>;
  private looking: Promise<void> | null = null;
  private running = new Set<Promise<unknown>>();

  constructor(options: FinderOptions) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
    this.logs = new TermLogs(this.clock);
    this.network = options.network ?? fetchNetwork;
    this.runner = options.runner ?? spawnRunner;
    this.ensureDocker = options.ensureDocker ?? (() => findDocker(this.runner));
  }

  /**
   * At the app's start: a find or a download that was running when the app closed is shown as stopped, with its
   * button to press, and libraries a writer asked for that were never looked up are looked up now.
   */
  start(): void {
    for (const row of allFinds(this.o.db)) {
      if (row.status === "finding") {
        saveFind(this.o.db, row.subject, { status: "failed", note: "The app was closed while the tools were being looked for, so it stopped. Press Try again." });
      } else if (row.status === "downloading") {
        saveFind(this.o.db, row.subject, { status: "picked", note: "The app was closed during the download, so it stopped. Press Try again; Docker keeps the pieces it already fetched." });
      }
    }
    this.changed();
    this.track(this.checkRequests());
  }

  /** Resolves when nothing is running (tests wait on this). */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running]);
  }

  private track<T>(promise: Promise<T>): Promise<T> {
    const tracked = promise.finally(() => this.running.delete(tracked));
    this.running.add(tracked);
    return tracked;
  }

  private changed(): void {
    this.o.onChange?.();
  }

  /** The lines of this subject's latest download or Add since the app started, oldest first; null when there was none. */
  logOf(subject: string): TermLine[] | null {
    return this.logs.of(subject);
  }

  /** Whether an Add of this request is running. */
  addingOf(id: number): boolean {
    return this.adding.has(id);
  }

  // ---- Finding -------------------------------------------------------------------------------------------

  /**
   * Starts the finder for an approved course, in the background; returns false when it cannot start (the course has not
   * had its yes, or the finder or a download is already at work for it). A new pick replaces the card; a checking
   * container already built stays until the user downloads the new pick.
   */
  find(subject: string, after?: () => void): boolean {
    if (planRow(this.o.db, subject)?.status !== "approved") return false;
    if (this.finding.has(subject) || this.downloading.has(subject)) return false;
    this.finding.add(subject);
    saveFind(this.o.db, subject, { status: "finding", note: null, pick: null });
    this.changed();
    this.track(
      this.runFind(subject).finally(() => {
        this.finding.delete(subject);
        this.changed();
        // Whatever the find came to (a pick, none, a failure), the work that waited for it goes on (the Practice planner).
        after?.();
      }),
    );
    return true;
  }

  private async runFind(subject: string): Promise<void> {
    try {
      await this.findAndCheck(subject);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      try {
        saveFind(this.o.db, subject, { status: "failed", note: `The tool finder stopped by a program error: ${reason}. Press Try again.` });
        logEvent(this.o.db, "tool_finder_failed", { subject, outcome: "program_error", reason }, this.clock);
      } catch (inner) {
        // The app is closing and the database may already be shut; the row is repaired at the next start.
        void inner;
      }
    }
  }

  private async findAndCheck(subject: string): Promise<void> {
    const db = this.o.db;
    const info = db.prepare("SELECT name, mode FROM subjects WHERE code = ?").get(subject) as { name: string; mode: SubjectMode } | undefined;
    if (info === undefined) throw new Error(`no subject ${subject}`);
    const concepts = conceptRows(db, subject)
      .filter((r) => r.status !== "dropped")
      .map((r) => ({ title: r.title, idea: r.entry.idea }));
    logEvent(db, "tool_finder_started", { subject, concepts: concepts.length }, this.clock);
    const call: CallDeps = { ...this.o.call, db, clock: this.clock, ...(this.o.usage === undefined ? {} : { usage: this.o.usage }) };
    const result = await runFinder(call, { subjectName: info.name, mode: info.mode, concepts });
    if (!result.ok) {
      saveFind(db, subject, { status: "failed", note: failureText(result), callId: result.callId });
      logEvent(db, "tool_finder_failed", { subject, outcome: result.outcome, reason: result.reason, callId: result.callId }, this.clock);
      return;
    }
    const answer = result.value;
    if (!answer.checkable) {
      saveFind(db, subject, { status: "nothing", note: answer.summary.trim(), callId: result.callId, foundAt: timestamp(this.clock()) });
      logEvent(db, "tool_finder_picked", { subject, callId: result.callId, checkable: false }, this.clock);
      return;
    }
    const checked = await this.checkNames(answer);
    if (!checked.ok) {
      saveFind(db, subject, { status: "failed", note: `${checked.reason} Press Try again when you are online.`, callId: result.callId });
      logEvent(db, "tool_finder_failed", { subject, outcome: "registry", reason: checked.reason, callId: result.callId }, this.clock);
      return;
    }
    saveFind(db, subject, { status: "picked", note: null, callId: result.callId, foundAt: timestamp(this.clock()), pick: checked.pick });
    logEvent(
      db,
      "tool_finder_picked",
      {
        subject,
        callId: result.callId,
        checkable: true,
        languages: checked.pick.languages.map((l) => ({ language: l.language, base: l.base.name, libraries: l.libraries.map((x) => `${x.name} ${x.version}`) })),
        notFound: checked.pick.notFound.map((n) => n.name),
      },
      this.clock,
    );
  }

  /**
   * Asks the registries about every name the finder gave. A name that is not found (or is not a valid name) is dropped
   * and listed. A registry that cannot be reached is not "not found": the whole find then fails, so a good name is
   * never dropped because the network was down.
   */
  private async checkNames(answer: FinderAnswer): Promise<{ ok: true; pick: FinderPick } | { ok: false; reason: string }> {
    const notFound: NotFoundName[] = [];
    const docker = dockerCliOf(this.runner, await findDocker(this.runner));
    const languages: PickedLanguage[] = [];
    for (const entry of answer.languages) {
      // The finder's own checks refuse a language not in the table; this is the same rule kept at the point of use.
      const language = languageById(entry.language.trim());
      if (language === null) {
        notFound.push({ name: entry.language.trim(), kind: "language", reason: `"${entry.language}" is not a language the app can run.` });
        continue;
      }
      let baseName = entry.base.trim();
      let image = await checkImage(this.network, baseName);
      if (image.status === "not_found" || image.status === "invalid") {
        notFound.push({ name: baseName, kind: "container", language: language.id, reason: image.reason });
        baseName = language.image;
        image = await checkImage(this.network, baseName);
      }
      if (image.status !== "found") return { ok: false, reason: image.status === "unreachable" ? image.reason : `The base image ${baseName} could not be checked: ${image.reason}` };
      const base = image.reference;
      const checks = await Promise.all(entry.libraries.map(async (l) => ({ asked: l, result: await checkLibraryIn(this.network, language, l.name.trim(), base) })));
      const libraries: PickedLibrary[] = [];
      for (const { asked, result } of checks) {
        if (result.status === "unreachable") return { ok: false, reason: result.reason };
        if (result.status !== "found") {
          notFound.push({ name: asked.name.trim(), kind: "library", language: language.id, reason: result.reason });
          continue;
        }
        libraries.push({ name: result.name, version: result.version, downloadBytes: result.downloadBytes, why: asked.why.trim(), ticked: true });
      }
      const present = docker === null ? null : (await localImageSize(docker, base)).present;
      languages.push({ language: language.id, base: { name: base, downloadBytes: image.downloadBytes, present }, libraries, ticked: true });
    }
    return { ok: true, pick: { summary: answer.summary.trim(), languages, notFound } };
  }

  // ---- What the user decides on the yes card ----------------------------------------------------------------

  /** Ticks or unticks one library of one language of the waiting pick. */
  setTicked(subject: string, language: LanguageId, name: string, ticked: boolean): void {
    const row = getFind(this.o.db, subject);
    const lang = languageById(language);
    if (row?.status !== "picked" || row.pick === null || lang === null) return;
    const key = normalizeLibraryName(lang, name);
    const languages = row.pick.languages.map((p) => (p.language === language ? { ...p, libraries: p.libraries.map((l) => (normalizeLibraryName(lang, l.name) === key ? { ...l, ticked } : l)) } : p));
    saveFind(this.o.db, subject, { pick: { ...row.pick, languages } });
    this.changed();
  }

  /** Ticks or unticks a whole language of the waiting pick. */
  setLanguageTicked(subject: string, language: LanguageId, ticked: boolean): void {
    const row = getFind(this.o.db, subject);
    if (row?.status !== "picked" || row.pick === null) return;
    saveFind(this.o.db, subject, { pick: { ...row.pick, languages: row.pick.languages.map((p) => (p.language === language ? { ...p, ticked } : p)) } });
    this.changed();
  }

  /** "Not now": the pick is put aside; "Find tools again" brings the card back. */
  decline(subject: string): void {
    if (getFind(this.o.db, subject)?.status !== "picked") return;
    saveFind(this.o.db, subject, { status: "declined", note: null });
    logEvent(this.o.db, "tool_finder_declined", { subject }, this.clock);
    this.changed();
  }

  /** "No thanks" on the one-time offer: it is never shown for this subject again. */
  dismissOffer(subject: string): void {
    dismissOffer(this.o.db, subject, this.clock);
    this.changed();
  }

  // ---- Downloading ---------------------------------------------------------------------------------------------

  /**
   * The user's yes to the pick: for each ticked language, pulls its base when Docker lacks it, builds the subject's checking
   * container for it with the ticked libraries, and records it. Runs in the background. Says why it did not start, in plain
   * words, when it did not.
   */
  async download(subject: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    const row = getFind(this.o.db, subject);
    if (row?.status !== "picked" || row.pick === null) return { ok: false, reason: "There is nothing waiting to download for this course." };
    if (!row.pick.languages.some((l) => l.ticked)) return { ok: false, reason: "No language is ticked, so there is nothing to download." };
    if (this.downloading.has(subject) || this.finding.has(subject)) return { ok: false, reason: "The app is already at work on this course's tools." };
    const docker = dockerCliOf(this.runner, await this.ensureDocker());
    if (docker === null) return { ok: false, reason: "Docker Desktop did not start. Open it from the Start menu, then press Download." };
    this.downloading.add(subject);
    saveFind(this.o.db, subject, { status: "downloading", note: null });
    this.logs.start(subject);
    this.changed();
    this.track(
      this.runDownload(docker, subject, row.pick).finally(() => {
        this.downloading.delete(subject);
        this.changed();
      }),
    );
    return { ok: true };
  }

  private async runDownload(docker: DockerCli, subject: string, pick: FinderPick): Promise<void> {
    const db = this.o.db;
    // The reason a download stopped is shown with the language it stopped on; the languages done before it stay built and recorded.
    let stoppedOn = "";
    const fail = (stage: string, reason: string): void => {
      saveFind(db, subject, { status: "picked", note: `${stoppedOn}${reason} Press Try again.` });
      this.logs.add(subject, `Stopped: ${stoppedOn}${reason}`, "fail");
      logEvent(db, "tool_download_failed", { subject, stage, reason }, this.clock);
    };
    const print = (line: string): void => {
      if (line.trim() === "") return;
      this.logs.add(subject, line.trimEnd());
      this.changed();
    };
    try {
      for (const picked of pick.languages.filter((l) => l.ticked)) {
        const language = requireLanguage(picked.language);
        stoppedOn = pick.languages.filter((l) => l.ticked).length > 1 ? `${language.name}: ` : "";
        const libraries: PinnedLibrary[] = picked.libraries.filter((l) => l.ticked).map((l) => ({ name: l.name, version: l.version }));
        logEvent(db, "tool_download_started", { subject, language: language.id, base: picked.base.name, libraries: libraries.map((l) => `${l.name} ${l.version}`) }, this.clock);
        this.logs.add(subject, `Downloading the ${language.name} base, ${picked.base.name}`, "step");
        this.changed();
        const pulled = await pullImage(docker, db, picked.base.name, subject, language.id, (p: Progress) => print(p.line), this.clock);
        if (!pulled.ok) return fail("pull", pulled.reason);
        if (pulled.alreadyThere) print(`${picked.base.name} is on this computer already.`);
        logEvent(db, "tool_base_ready", { subject, language: language.id, reference: pulled.reference, sizeBytes: pulled.sizeBytes, alreadyThere: pulled.alreadyThere }, this.clock);
        this.logs.add(subject, `Building the ${language.name} checking container${libraries.length === 0 ? "" : ` with ${libraries.map((l) => `${l.name} ${l.version}`).join(", ")}`}`, "step");
        this.changed();
        const built = await buildCheckingContainer(docker, db, { subject, language: language.id, base: picked.base.name, libraries }, (p) => print(p.line), this.clock);
        if (!built.ok) return fail("build", built.reason);
        this.logs.add(subject, `${language.name} checking container ready${built.sizeBytes === null ? "" : ` (${sizeText(built.sizeBytes)})`}`, "ok");
        setCurrentReference(db, subject, language.id, built.reference);
        logEvent(db, "checking_container_built", { subject, language: language.id, reference: built.reference, sizeBytes: built.sizeBytes, alreadyThere: built.alreadyThere, libraries: libraries.map((l) => `${l.name} ${l.version}`) }, this.clock);
      }
      saveFind(db, subject, { status: "ready", note: null });
    } catch (e) {
      fail("program", `The download stopped by a program error: ${e instanceof Error ? e.message : String(e)}.`);
    }
  }

  // ---- Libraries a writer asked for -----------------------------------------------------------------------------------

  /** Looks up every library a writer asked for that has not been looked up; one that PyPI has becomes a yes card. */
  checkRequests(): Promise<void> {
    // One lookup at a time: a second call waits for the first, then looks for what is still unchecked.
    const run = async (): Promise<void> => {
      await this.looking;
      for (const request of requestsOf(this.o.db, null, ["asked"])) {
        const language = requireLanguage(request.language);
        const found = await checkLibraryIn(this.network, language, request.name, currentRecipe(this.o.db, request.subject, language.id)?.base ?? language.image);
        if (found.status === "unreachable") {
          // Not looked up yet; the next start (or the next ask) looks again.
          continue;
        }
        if (found.status === "found") {
          updateRequest(this.o.db, request.id, { status: "ready", version: found.version, sizeBytes: found.downloadBytes });
          logEvent(this.o.db, "library_request_ready", { subject: request.subject, language: request.language, name: found.name, version: found.version, job: request.job }, this.clock);
        } else {
          updateRequest(this.o.db, request.id, { status: "not_found", note: found.reason });
          logEvent(this.o.db, "library_request_not_found", { subject: request.subject, language: request.language, name: request.name, job: request.job }, this.clock);
        }
        this.changed();
      }
    };
    const next = run();
    this.looking = next.catch(() => undefined);
    return next;
  }

  /** A writer has just recorded a request: look it up in the background. */
  requestAsked(): void {
    this.track(this.checkRequests());
  }

  /** Confirm only requests shown at the press. Each build must see the preceding build's recipe. */
  async confirmLibraries(subject: string, ids: readonly number[]): Promise<{ ok: true } | { ok: false; reason: string }> {
    const shown = new Set(ids);
    for (const request of subjectTools(this.o.db, this, subject).requests) {
      if (!shown.has(request.id) || request.adding) continue;
      const result = await this.startAdd(request.id, true);
      if (!result.ok) return result;
    }
    return { ok: true };
  }

  /** "Add": rebuilds the subject's checking container for the request's language with the requested library in it. */
  async addRequest(id: number): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.startAdd(id, false);
  }

  private async startAdd(id: number, wait: boolean): Promise<{ ok: true } | { ok: false; reason: string }> {
    const request = getRequest(this.o.db, id);
    if (request?.status !== "ready" || request.version === null) return { ok: false, reason: "That library is not waiting to be confirmed." };
    if (this.adding.has(id)) return { ok: false, reason: "That library is already being added." };
    const recipe = currentRecipe(this.o.db, request.subject, request.language);
    if (recipe === null) return { ok: false, reason: `This course has no ${languageById(request.language)?.name ?? request.language} checking container to add it to.` };
    const docker = dockerCliOf(this.runner, await this.ensureDocker());
    if (docker === null) return { ok: false, reason: "Docker Desktop did not start. Open it from the Start menu, then press Add." };
    this.adding.add(id);
    this.logs.start(request.subject);
    updateRequest(this.o.db, id, { note: null });
    this.changed();
    const building = this.track(
      this.runAdd(docker, request.subject, id, recipe.language, recipe.base, recipe.libraries, { name: request.name, version: request.version }).finally(() => {
        this.adding.delete(id);
        this.changed();
      }),
    );
    if (wait) await building;
    return { ok: true };
  }

  private async runAdd(docker: DockerCli, subject: string, id: number, languageId: LanguageId, base: string, have: readonly PinnedLibrary[], extra: PinnedLibrary): Promise<void> {
    const db = this.o.db;
    try {
      const language = requireLanguage(languageId);
      const libraries = have.some((l) => normalizeLibraryName(language, l.name) === normalizeLibraryName(language, extra.name)) ? [...have] : [...have, extra];
      this.logs.add(subject, `Building the ${language.name} checking container again, with ${extra.name} ${extra.version}`, "step");
      this.changed();
      const built = await buildCheckingContainer(
        docker,
        db,
        { subject, language: language.id, base, libraries },
        (p) => {
          if (p.line.trim() === "") return;
          this.logs.add(subject, p.line.trimEnd());
          this.changed();
        },
        this.clock,
      );
      if (!built.ok) {
        this.logs.add(subject, `Stopped: ${built.reason}`, "fail");
        updateRequest(db, id, { note: `${built.reason} Press Add to try again.` });
        logEvent(db, "library_add_failed", { subject, name: extra.name, reason: built.reason }, this.clock);
        return;
      }
      // The subject's container for this language is now the new one; the old one stays in Docker until Settings removes it.
      this.logs.add(subject, `${extra.name} ${extra.version} added; ${language.name} checking container ready${built.sizeBytes === null ? "" : ` (${sizeText(built.sizeBytes)})`}`, "ok");
      setCurrentReference(db, subject, language.id, built.reference);
      updateRequest(db, id, { status: "added", note: null });
      logEvent(db, "library_added", { subject, language: language.id, name: extra.name, version: extra.version, reference: built.reference, sizeBytes: built.sizeBytes }, this.clock);
    } catch (e) {
      this.logs.add(subject, `Stopped by a program error: ${e instanceof Error ? e.message : String(e)}`, "fail");
      updateRequest(db, id, { note: `The build stopped by a program error: ${e instanceof Error ? e.message : String(e)}. Press Add to try again.` });
    }
  }

  /** "Not now" on a request: it is not shown again. */
  dismissRequest(id: number): void {
    const request = getRequest(this.o.db, id);
    if (request?.status !== "ready") return;
    updateRequest(this.o.db, id, { status: "dismissed", note: null });
    this.changed();
  }
}
