// Downloads, builds and removals in Docker's own store. Every function here is called only after the
// user's yes (step 3's card asks); nothing in this file asks and nothing is downloaded by itself.
// Everything lands in Docker's store: nothing is written into the app's folder or the study folder.
import type { StudyDb } from "../db.ts";
import { systemClock, type Clock } from "../clock.ts";
import { lookAtImage, type DockerCli, type EngineWait } from "./docker.ts";
import { isLibraryName, languageById, normalizeLibraryName, requireLanguage, type Language, type LanguageId } from "./languages.ts";
import { isImageReference, isVersion, parseHubImage, shortHash } from "./names.ts";
import { forgetContainer, getContainer, listContainers, recordContainer, type CheckingRecipe, type PinnedLibrary } from "./store.ts";

/**
 * How long a download or a build may print nothing before it is stopped. A guard against a hung
 * connection, not a limit on how long a download may take: a slow download keeps printing. The first real
 * pull (python:3.13-slim, 43 MB, 2026-11-30) took 7.3 s in all, so no quiet gap came near 5 minutes. The
 * first real build (the drawing tools for figures, 122 packages, 162 MB, 2026-12-13) took 69 s in all, so
 * no quiet gap came near 10 minutes.
 */
export const PULL_IDLE_TIMEOUT_MS = 5 * 60_000;
export const BUILD_IDLE_TIMEOUT_MS = 10 * 60_000;

/** The most output kept of a pull or a build, for the error message. A guard; a build prints a few hundred lines. */
export const PROGRESS_OUTPUT_BYTES = 1024 * 1024;

/** How long a removal may take. Docker answered `docker version` in 0.22 s on 2026-11-30. */
const QUICK_TIMEOUT_MS = 30_000;

export interface Progress {
  /** The line Docker just printed. */
  line: string;
  /** For a pull: how many layers (pieces of the image) have been seen, and how many of them are fully downloaded. */
  layersTotal: number;
  layersDone: number;
}

export type DownloadResult =
  | { ok: true; reference: string; sizeBytes: number | null; /** True when the image was in Docker already, so nothing was downloaded. */ alreadyThere: boolean }
  | { ok: false; reason: string; /** True when the stop was a quiet spell, not an error: Docker keeps the layers it fetched, so a later yes carries on. */ stalled: boolean };

const lastLine = (text: string): string => text.trim().split(/\r?\n/).filter((l) => l.trim() !== "").at(-1) ?? "";

/**
 * The size Docker reports on disk for an image in its store, or null when the image is not there. An engine that Docker
 * Desktop's Resource Saver has put to sleep is waited for (`lookAtImage`); a look Docker never answers counts as not there.
 */
export async function localImageSize(docker: DockerCli, reference: string, wait: EngineWait = {}): Promise<{ present: boolean; sizeBytes: number | null }> {
  if (!isImageReference(reference)) return { present: false, sizeBytes: null };
  const look = await lookAtImage(docker, reference, wait);
  return look.kind === "present" ? { present: true, sizeBytes: look.sizeBytes } : { present: false, sizeBytes: null };
}

/** A layer line from `docker pull` without a terminal: "3f9c1a2b4d5e: Pull complete". */
const LAYER_LINE = /^([0-9a-f]{12}): (.+)$/;
const LAYER_DONE = /^(Pull complete|Already exists)/;

/**
 * Pulls an image from Docker Hub into Docker's store, for a subject and the language it is the base of, and records it. Docker prints no
 * byte counts without a terminal, so progress is in layers. An image that is already in Docker is not
 * pulled; it is recorded as "already there", so Remove later leaves it alone.
 */
export async function pullImage(docker: DockerCli, db: StudyDb, name: string, subject: string, language: LanguageId, onProgress?: (p: Progress) => void, clock: Clock = systemClock): Promise<DownloadResult> {
  const image = parseHubImage(name);
  if (image === null) return { ok: false, reason: `"${name}" is not a Docker Hub image name.`, stalled: false };
  const before = await localImageSize(docker, image.reference);
  if (before.present) {
    recordContainer(db, { reference: image.reference, kind: "image", language, sizeBytes: before.sizeBytes, alreadyThere: true }, subject, clock);
    return { ok: true, reference: image.reference, sizeBytes: before.sizeBytes, alreadyThere: true };
  }
  const layers = new Map<string, boolean>();
  const result = await docker.run(["pull", image.reference], {
    idleTimeoutMs: PULL_IDLE_TIMEOUT_MS,
    maxOutputBytes: PROGRESS_OUTPUT_BYTES,
    onLine: (line) => {
      const match = LAYER_LINE.exec(line);
      if (match !== null) layers.set(match[1] ?? "", LAYER_DONE.test(match[2] ?? "") || layers.get(match[1] ?? "") === true);
      onProgress?.({ line, layersTotal: layers.size, layersDone: [...layers.values()].filter(Boolean).length });
    },
  });
  if (result.timedOut) return { ok: false, reason: "The download stopped moving, so the app stopped it. Docker keeps the pieces it already fetched; try again to carry on.", stalled: true };
  if (result.exitCode !== 0) return { ok: false, reason: lastLine(result.stderr) || `Docker could not download ${image.reference}.`, stalled: false };
  const after = await localImageSize(docker, image.reference);
  recordContainer(db, { reference: image.reference, kind: "image", language, sizeBytes: after.sizeBytes }, subject, clock);
  return { ok: true, reference: image.reference, sizeBytes: after.sizeBytes, alreadyThere: false };
}

/**
 * The Dockerfile for a checking container: the base image, then the pinned libraries. Python's come from wheels only (no
 * compiling); JavaScript's from npm with no install scripts (no compiling either), into /opt/otto/node_modules, which a
 * link at /node_modules makes the place Node looks for them from any folder, for both `require` and `import`.
 * A language with no library index has no libraries, so its container is its base with a label.
 */
export function checkingDockerfile(recipe: CheckingRecipe): string {
  const language = languageById(recipe.language);
  const names = recipe.libraries.map((l) => (language?.index === "npm" ? `${l.name}@${l.version}` : `${l.name}==${l.version}`)).join(" ");
  const install =
    names === ""
      ? []
      : language?.index === "npm"
        ? [`RUN mkdir -p /opt/otto && npm install --prefix /opt/otto --no-audit --no-fund --no-package-lock --ignore-scripts --cache /tmp/npm-cache ${names} && rm -rf /tmp/npm-cache && ln -s /opt/otto/node_modules /node_modules`]
        : // Wheels only: the slim base has no compiler, and a build that needs one should fail plainly instead of taking an hour.
          [`RUN pip install --no-cache-dir --disable-pip-version-check --root-user-action=ignore --only-binary=:all: ${names}`];
  const prepare = language?.prepare === undefined ? [] : [`RUN ${language.prepare}`];
  return [`FROM ${recipe.base}`, 'LABEL otto-check="1"', ...install, ...prepare, ""].join("\n");
}

/** Compare the whole recipe, including the language (C and C++ can use the same base) and each release. */
function recipeKey(recipe: CheckingRecipe): string {
  const language = requireLanguage(recipe.language);
  const libraries = recipe.libraries.map((l) => [normalizeLibraryName(language, l.name), l.version]).sort();
  return JSON.stringify({ language: recipe.language, base: recipe.base, libraries });
}

/** The course's permission lives in container_subjects. The Docker name belongs to the recipe alone. */
export function checkingReference(recipe: CheckingRecipe): string {
  return `otto-check/${recipe.language}:${shortHash(recipeKey(recipe))}`;
}

/** Why a recipe cannot be built, or null when every part of it is a name the app accepts. */
export function recipeProblem(recipe: CheckingRecipe): string | null {
  const language: Language | null = languageById(recipe.language);
  if (language === null) return `"${recipe.language}" is not a language the app can run.`;
  if (parseHubImage(recipe.base) === null) return `"${recipe.base}" is not a Docker Hub image name.`;
  if (!language.basePattern.test(recipe.base)) return `${recipe.base} is not an image the app uses for ${language.name}.`;
  if (language.index === null && recipe.libraries.length > 0) return `The app cannot add libraries for ${language.name} yet.`;
  for (const l of recipe.libraries) {
    if (!isLibraryName(language, l.name)) return `"${l.name}" is not a ${language.name} library name.`;
    if (!isVersion(l.version)) return `"${l.version}" is not a release number for ${l.name}.`;
  }
  return null;
}

export interface CheckingRequest {
  subject: string;
  /** The language the container runs code in. */
  language: LanguageId;
  /** The base image, already downloaded: "python:3.13-slim". */
  base: string;
  /** Each library pinned to one release, so the same recipe always builds the same container. */
  libraries: PinnedLibrary[];
}

/**
 * Puts together a subject's checking container: the base image plus its pinned libraries, built from a
 * generated Dockerfile sent on standard input (no folder of the user's is sent to Docker). The build
 * may use the internet, because it downloads the libraries; the container it makes never may (the
 * sealed run). The base must already be in Docker, so the build downloads nothing the user has not
 * said yes to besides the libraries named in the recipe. A recipe built before is not built again.
 */
export async function buildCheckingContainer(docker: DockerCli, db: StudyDb, request: CheckingRequest, onProgress?: (p: Progress) => void, clock: Clock = systemClock): Promise<DownloadResult> {
  const base = parseHubImage(request.base);
  const recipe: CheckingRecipe = { language: request.language, base: base?.reference ?? request.base, libraries: request.libraries.map((l) => ({ ...l })) };
  const problem = recipeProblem(recipe);
  if (problem !== null) return { ok: false, reason: problem, stalled: false };
  // Two courses can be downloading at once. Share the build, but record each yes separately.
  const key = recipeKey(recipe);
  const pending = builds.get(db) ?? new Map<string, Promise<DownloadResult>>();
  builds.set(db, pending);
  const earlier = pending.get(key);
  const build = earlier ?? findOrBuild(docker, db, recipe, onProgress).finally(() => pending.delete(key));
  pending.set(key, build);
  const result = await build;
  if (!result.ok) return result;
  recordContainer(db, { reference: result.reference, kind: "checking", recipe, sizeBytes: result.sizeBytes }, request.subject, clock);
  return earlier === undefined ? result : { ...result, alreadyThere: true };
}

const builds = new WeakMap<StudyDb, Map<string, Promise<DownloadResult>>>();

async function findOrBuild(docker: DockerCli, db: StudyDb, recipe: CheckingRecipe, onProgress?: (p: Progress) => void): Promise<DownloadResult> {
  // A working image may still have a course's name. Reuse it in place, so the courses using it keep their references.
  const key = recipeKey(recipe);
  const reference = checkingReference(recipe);
  const matches = listContainers(db).filter((c) => c.kind === "checking" && c.recipe !== null && recipeKey(c.recipe) === key);
  for (const name of new Set([...matches.map((c) => c.reference), reference])) {
    const built = await localImageSize(docker, name);
    if (built.present) return { ok: true, reference: name, sizeBytes: built.sizeBytes, alreadyThere: true };
  }
  if (!(await localImageSize(docker, recipe.base)).present) return { ok: false, reason: `The base image ${recipe.base} is not downloaded yet.`, stalled: false };
  const result = await docker.run(["build", "--pull=false", "--progress=plain", "--tag", reference, "-"], {
    input: checkingDockerfile(recipe),
    idleTimeoutMs: BUILD_IDLE_TIMEOUT_MS,
    maxOutputBytes: PROGRESS_OUTPUT_BYTES,
    onLine: (line) => onProgress?.({ line, layersTotal: 0, layersDone: 0 }),
  });
  if (result.timedOut) return { ok: false, reason: "The build stopped moving, so the app stopped it.", stalled: true };
  if (result.exitCode !== 0) return { ok: false, reason: lastLine(result.stderr) || "Docker could not build the checking container.", stalled: false };
  const after = await localImageSize(docker, reference);
  return { ok: true, reference, sizeBytes: after.sizeBytes, alreadyThere: false };
}

export type RemoveResult = { ok: true; /** True when Docker's copy was left alone because the image was there before the app asked for it. */ left: boolean } | { ok: false; reason: string };

/**
 * Removes a container the app recorded, from Docker's store and from the record. Only a recorded
 * container is ever removed, so an image the user keeps for their own use is never touched; one that
 * was in Docker before the app asked is forgotten but left in place.
 */
export async function removeContainer(docker: DockerCli, db: StudyDb, reference: string): Promise<RemoveResult> {
  const record = getContainer(db, reference);
  if (record === null) return { ok: false, reason: `The app has no record of ${reference}.` };
  if (record.alreadyThere) {
    forgetContainer(db, reference);
    return { ok: true, left: true };
  }
  const result = await docker.run(["image", "rm", reference], { timeoutMs: QUICK_TIMEOUT_MS });
  // An image already gone from Docker (removed by hand) is the state the user wanted.
  const gone = result.exitCode === 0 || /no such image/i.test(result.stderr);
  if (!gone) return { ok: false, reason: lastLine(result.stderr) || `Docker could not remove ${reference}.` };
  forgetContainer(db, reference);
  return { ok: true, left: false };
}
