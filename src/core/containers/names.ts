// The names the container code accepts, checked before any of them reaches a command line, a web
// address or a generated Dockerfile. Each pattern is strict on purpose: a name that does not match is
// refused, so a stray character can never change what a command does.
import { createHash } from "node:crypto";

/** One part of a Docker name: lowercase letters and digits, joined by single ".", "_" or "-". */
const NAME_PART = "[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*";
const TAG = "[A-Za-z0-9_][A-Za-z0-9._-]{0,127}";

/** A reference to an image in Docker's own store: "python:3.13-slim", "otto-check/cd:3fa9c1d2b7e0". */
const IMAGE_REFERENCE = new RegExp(`^${NAME_PART}(?:/${NAME_PART})*(?::${TAG})?$`);

export function isImageReference(text: string): boolean {
  return text.length <= 255 && IMAGE_REFERENCE.test(text);
}

/** An image on Docker Hub, split into the parts its web address needs. */
export interface HubImage {
  /** "library" for an official image such as python. */
  namespace: string;
  repository: string;
  tag: string;
  /** The name as Docker takes it, always with its tag: "python:3.13-slim". */
  reference: string;
}

/**
 * Reads a Docker Hub image name: "python", "python:3.13-slim", "library/python:3.13-slim" or
 * "someone/tool:1.2". A name with a registry host (such as ghcr.io/…) or a digest is not on Docker Hub
 * and gives null.
 */
export function parseHubImage(text: string): HubImage | null {
  const trimmed = text.trim();
  if (!isImageReference(trimmed)) return null;
  const colon = trimmed.lastIndexOf(":");
  const hasTag = colon > trimmed.lastIndexOf("/");
  const path = hasTag ? trimmed.slice(0, colon) : trimmed;
  const tag = hasTag ? trimmed.slice(colon + 1) : "latest";
  const parts = path.split("/");
  if (parts.length > 2) return null;
  const [first, second] = parts;
  if (first === undefined) return null;
  // A first part with a dot or a colon is a registry host, not a Docker Hub account.
  if (second !== undefined && first.includes(".")) return null;
  const namespace = second === undefined ? "library" : first;
  const repository = second ?? first;
  const reference = namespace === "library" ? `${repository}:${tag}` : `${namespace}/${repository}:${tag}`;
  return { namespace, repository, tag, reference };
}

/** A name on PyPI, the Python package index (PEP 508's rule for a project name). */
const PYPI_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;

export function isPypiName(text: string): boolean {
  return PYPI_NAME.test(text);
}

/** PyPI's normal form of a name, which its web address uses: lowercase, with runs of "-", "_" and "." as one "-". */
export function normalizePypiName(text: string): string {
  return text.toLowerCase().replace(/[-_.]+/g, "-");
}

/**
 * A package name on npm, the JavaScript package index: a plain name ("lodash") or one under a scope ("@types/node").
 * Letters, digits, ".", "-" and "_" only (npm also allows "~", which a shell treats as special, so it is left out), at most
 * 214 characters in all, as npm limits it.
 */
const NPM_NAME = /^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function isNpmName(text: string): boolean {
  return text.length <= 214 && NPM_NAME.test(text);
}

/** A release number such as "2.1.0", "1.14.1.post1" or "2025.1": letters, digits, ".", "+", "-" and "_" only. */
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

export function isVersion(text: string): boolean {
  return VERSION.test(text);
}

/** A subject's code as a Docker repository name part. Subject codes are two to four lowercase letters, so this rarely changes anything. */
export function containerSlug(subject: string): string {
  const slug = subject.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug === "" ? "subject" : slug;
}

/** A short, stable hash of any text: the first 12 hex digits of its SHA-256. */
export function shortHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}
