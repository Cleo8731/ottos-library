// Registry checks (RD-61): before anything is downloaded, ask whether a name exists and how big it is.
// A container image is looked up on Docker Hub, a Python library on PyPI and a JavaScript library on npm. Each request is a plain
// GET of a public web address built from the name alone; nothing about the user is sent, and the
// requests carry no custom headers or names. Tests give the code a fake RegistryNetwork instead.
import { normalizePypiName, isNpmName, isPypiName, isVersion, parseHubImage } from "./names.ts";

export interface RegistryReply {
  status: number;
  json: unknown;
}

export interface RegistryNetwork {
  /** Gets one web address and reads its JSON. Throws when the registry cannot be reached or does not answer in JSON. */
  getJson(url: string): Promise<RegistryReply>;
}

/**
 * How long a registry may take to answer. A guard against a hung connection. Not measured against the
 * real registries yet: one Docker Hub and one PyPI reply came back in under a second on 2026-11-30, so
 * 20 s is a generous guess.
 */
export const REGISTRY_TIMEOUT_MS = 20_000;

export const fetchNetwork: RegistryNetwork = {
  async getJson(url) {
    const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS) });
    const text = await response.text();
    let json: unknown = null;
    // A "not found" reply may not be JSON; only a successful reply has to be.
    try {
      json = JSON.parse(text);
    } catch {
      if (response.ok) throw new Error("the registry's reply was not JSON");
    }
    return { status: response.status, json };
  },
};

/** What a check found. "unreachable" means the registry could not be asked, which is not the same as the name not existing. */
export type CheckResult<T> =
  | ({ status: "found" } & T)
  | { status: "not_found"; reason: string }
  | { status: "invalid"; reason: string }
  | { status: "unreachable"; reason: string };

export interface ImageFound {
  /** The image as Docker takes it, with its tag: "python:3.13-slim". */
  reference: string;
  /** The download size in bytes (compressed, for the computer's own kind of processor), or null when the registry does not say. */
  downloadBytes: number | null;
}

export interface LibraryFound {
  /** The name as its index (PyPI or npm) spells it. */
  name: string;
  /** The release the check looked at: the one asked for, or the latest. */
  version: string;
  /**
   * The size in bytes, or null when the index lists none. It leaves out the libraries this one depends on. For PyPI it is the
   * size of the file Docker's Python would fetch (a download). For npm it is the unpacked size, because npm's JSON does not
   * give the size of the download itself; that is larger than what is fetched.
   */
  downloadBytes: number | null;
  /** What the size is of. */
  file: "wheel" | "source" | "unpacked" | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const asNumber = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** Docker Hub's name for a processor kind, from Node's. */
export function hubArchitecture(arch: string = process.arch): string {
  return arch === "x64" ? "amd64" : arch;
}

/** Checks that an image (such as `python:3.13-slim`) exists on Docker Hub and reads its download size. */
export async function checkImage(network: RegistryNetwork, name: string, arch: string = hubArchitecture()): Promise<CheckResult<ImageFound>> {
  const image = parseHubImage(name);
  if (image === null) return { status: "invalid", reason: `"${name}" is not a Docker Hub image name.` };
  const url = `https://hub.docker.com/v2/repositories/${image.namespace}/${image.repository}/tags/${image.tag}`;
  let reply: RegistryReply;
  try {
    reply = await network.getJson(url);
  } catch (e) {
    return { status: "unreachable", reason: `Docker Hub could not be reached: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (reply.status === 404) return { status: "not_found", reason: `Docker Hub has no image ${image.reference}.` };
  if (reply.status !== 200 || !isRecord(reply.json)) return { status: "unreachable", reason: `Docker Hub answered with status ${reply.status}.` };
  const builds = Array.isArray(reply.json["images"]) ? reply.json["images"].filter(isRecord) : [];
  const mine = builds.find((b) => b["os"] === "linux" && b["architecture"] === arch);
  return { status: "found", reference: image.reference, downloadBytes: asNumber(mine?.["size"]) ?? asNumber(reply.json["full_size"]) };
}

/** The Python the checking container runs: the number in the base image's tag (python:3.13-slim). */
export const DEFAULT_PYTHON = "3.13";

interface WheelTags {
  python: string;
  abi: string;
  platform: string;
}

/** The three tags at the end of a wheel's file name: `numpy-2.5.5-cp313-cp313-manylinux_2_27_x86_64.whl`. */
function wheelTags(filename: string): WheelTags | null {
  if (!filename.endsWith(".whl")) return null;
  const parts = filename.slice(0, -4).split("-");
  if (parts.length < 5) return null;
  return { python: parts.at(-3) ?? "", abi: parts.at(-2) ?? "", platform: parts.at(-1) ?? "" };
}

/** Whether a wheel installs on Debian's Python of the given version ("3.13") and processor kind ("x86_64" or "aarch64"). */
function wheelFits(tags: WheelTags, python: string, linuxArch: string): boolean {
  const none = tags.abi === "none" && tags.platform === "any";
  if (none) return true;
  if (!tags.platform.split(".").some((p) => p.startsWith("manylinux") && p.endsWith(`_${linuxArch}`))) return false;
  const [, minor] = python.split(".");
  if (minor === undefined) return false;
  // The ordinary build for this Python (cp313-cp313), not the free-threaded one (cp313-cp313t).
  if (tags.python === `cp3${minor}` && tags.abi === tags.python) return true;
  // A stable-ABI wheel (cp39-abi3) works with its Python and every newer one.
  const abi3 = /^cp3(\d+)$/.exec(tags.python);
  return tags.abi === "abi3" && abi3 !== null && Number(abi3[1]) <= Number(minor);
}

interface PypiFile {
  filename: string;
  packagetype: string;
  size: number | null;
  yanked: boolean;
}

function pypiFiles(urls: unknown): PypiFile[] {
  if (!Array.isArray(urls)) return [];
  return urls.filter(isRecord).map((u) => ({
    filename: typeof u["filename"] === "string" ? u["filename"] : "",
    packagetype: typeof u["packagetype"] === "string" ? u["packagetype"] : "",
    size: asNumber(u["size"]),
    yanked: u["yanked"] === true,
  }));
}

/** The file pip would fetch for a release: the smallest wheel that fits, else the source archive. */
export function pickPypiFile(files: readonly PypiFile[], python: string = DEFAULT_PYTHON, arch: string = hubArchitecture()): { bytes: number | null; file: "wheel" | "source" } | null {
  const linuxArch = arch === "arm64" ? "aarch64" : "x86_64";
  const live = files.filter((f) => !f.yanked);
  const wheels = live.filter((f) => {
    const tags = f.packagetype === "bdist_wheel" ? wheelTags(f.filename) : null;
    return tags !== null && wheelFits(tags, python, linuxArch);
  });
  const smallest = [...wheels].sort((a, b) => (a.size ?? Infinity) - (b.size ?? Infinity))[0];
  if (smallest !== undefined) return { bytes: smallest.size, file: "wheel" };
  const source = live.find((f) => f.packagetype === "sdist");
  return source === undefined ? null : { bytes: source.size, file: "source" };
}

/** Checks that a Python library exists on PyPI (at a given release, or its latest) and reads the size of its download. */
export async function checkLibrary(network: RegistryNetwork, name: string, version?: string, python: string = DEFAULT_PYTHON, arch: string = hubArchitecture()): Promise<CheckResult<LibraryFound>> {
  if (!isPypiName(name)) return { status: "invalid", reason: `"${name}" is not a Python library name.` };
  if (version !== undefined && !isVersion(version)) return { status: "invalid", reason: `"${version}" is not a release number.` };
  const url = `https://pypi.org/pypi/${normalizePypiName(name)}/${version === undefined ? "" : `${version}/`}json`;
  let reply: RegistryReply;
  try {
    reply = await network.getJson(url);
  } catch (e) {
    return { status: "unreachable", reason: `PyPI could not be reached: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (reply.status === 404) return { status: "not_found", reason: version === undefined ? `PyPI has no library ${name}.` : `PyPI has no release ${version} of ${name}.` };
  if (reply.status !== 200 || !isRecord(reply.json) || !isRecord(reply.json["info"])) return { status: "unreachable", reason: `PyPI answered with status ${reply.status}.` };
  const info = reply.json["info"];
  const foundVersion = typeof info["version"] === "string" ? info["version"] : version;
  if (foundVersion === undefined) return { status: "unreachable", reason: "PyPI's reply did not say which release it described." };
  const picked = pickPypiFile(pypiFiles(reply.json["urls"]), python, arch);
  return {
    status: "found",
    name: typeof info["name"] === "string" ? info["name"] : name,
    version: foundVersion,
    downloadBytes: picked?.bytes ?? null,
    file: picked?.file ?? null,
  };
}

/** The npm registry's web address for a package at a release, or at its latest. A scoped name keeps its "@" and has its "/" written as %2f. */
function npmUrl(name: string, version: string | undefined): string {
  return `https://registry.npmjs.org/${name.replace("/", "%2f")}/${version ?? "latest"}`;
}

/**
 * Checks that a JavaScript library exists on npm (at a given release, or its latest) and reads its size. The reply is the
 * package's manifest for that one release, which is small; its `dist.unpackedSize` is the only size npm's JSON gives.
 */
export async function checkNpmLibrary(network: RegistryNetwork, name: string, version?: string): Promise<CheckResult<LibraryFound>> {
  if (!isNpmName(name)) return { status: "invalid", reason: `"${name}" is not a JavaScript library name.` };
  if (version !== undefined && !isVersion(version)) return { status: "invalid", reason: `"${version}" is not a release number.` };
  let reply: RegistryReply;
  try {
    reply = await network.getJson(npmUrl(name, version));
  } catch (e) {
    return { status: "unreachable", reason: `npm could not be reached: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (reply.status === 404) return { status: "not_found", reason: version === undefined ? `npm has no library ${name}.` : `npm has no release ${version} of ${name}.` };
  if (reply.status !== 200 || !isRecord(reply.json)) return { status: "unreachable", reason: `npm answered with status ${reply.status}.` };
  const foundVersion = typeof reply.json["version"] === "string" ? reply.json["version"] : version;
  if (foundVersion === undefined || !isVersion(foundVersion)) return { status: "unreachable", reason: "npm's reply did not say which release it described." };
  const unpacked = isRecord(reply.json["dist"]) ? asNumber(reply.json["dist"]["unpackedSize"]) : null;
  return {
    status: "found",
    name: typeof reply.json["name"] === "string" && isNpmName(reply.json["name"]) ? reply.json["name"] : name,
    version: foundVersion,
    downloadBytes: unpacked,
    file: unpacked === null ? null : "unpacked",
  };
}
