// Settings' list of containers and what Remove does (RD-62), and the removal a later "delete a subject" or
// "turn a subject Off" will call. Docker is asked only to read a size, to check an image is still there,
// and (through removeContainer) to remove an image the user said yes to.
import type { StudyDb } from "../db.ts";
import type { ContainerRowView, ContainersView, DockerStatus } from "../../shared/checking.ts";
import { sizeText } from "../../shared/finder.ts";
import type { DockerCli } from "./docker.ts";
import { localImageSize, removeContainer, type RemoveResult } from "./downloads.ts";
import { allFinds, getFind, saveFind } from "./finder-state.ts";
import { languageById } from "./languages.ts";
import { containersOnlyUsedBy, listContainers, releaseSubject, type ContainerRecord } from "./store.ts";

/** The names of courses by their codes. A code with no course (one that was deleted) reads as "a deleted course". */
function courseNames(db: StudyDb): Map<string, string> {
  const rows = db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[];
  return new Map(rows.map((r) => [r.code, r.name]));
}

const nameOf = (names: Map<string, string>, code: string): string => names.get(code) ?? "a deleted course";

const joinNames = (names: string[]): string => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** The subjects whose current checking container for some language this is (the code tool runs a subject's checks in its current ones). */
function currentUsers(db: StudyDb, reference: string): string[] {
  return allFinds(db)
    .filter((f) => Object.values(f.references).includes(reference))
    .map((f) => f.subject);
}

/** The recorded checking containers built on a base image. */
function builtOnBase(records: ContainerRecord[], base: string): ContainerRecord[] {
  return records.filter((r) => r.kind === "checking" && r.recipe?.base === base);
}

/** The sentence Remove asks before it removes: what goes, how big it is, and which courses then lose their checking. */
function removeSentence(record: ContainerRecord, ctx: { present: boolean | null; sizeBytes: number | null; courses: string[]; builtOn: number }): string {
  const size = ctx.sizeBytes === null ? "" : ` (${sizeText(ctx.sizeBytes)})`;
  const who = joinNames(ctx.courses);
  const lose = ctx.courses.length === 0 ? "" : ` ${who} will have no checking by running code until you download its tools again, from its Checking tools page in the Library.`;
  if (ctx.present === false) return `Docker no longer has this container, so you probably removed it in Docker Desktop. Remove the app's record of it?${lose}`;
  if (record.kind === "image" && record.alreadyThere) {
    return `The app found ${record.reference} in Docker before it needed it, so it will not delete it. Remove only makes the app forget it. Continue?`;
  }
  if (record.kind === "image") {
    const children =
      ctx.builtOn === 0
        ? ""
        : ` The ${ctx.builtOn} checking container${ctx.builtOn === 1 ? "" : "s"} built on it keep${ctx.builtOn === 1 ? "s" : ""} working, because Docker keeps the pieces they share, so most of this space is freed only when ${ctx.builtOn === 1 ? "that container is" : "those containers are"} removed too.`;
    const again = ctx.courses.length === 0 ? "" : ` ${who} will download it again the next time its tools are downloaded.`;
    return `Remove the base image ${record.reference}${size} from Docker?${children}${again}`;
  }
  if (ctx.courses.length === 0) return `Remove this older checking container${size}? No course uses it any more: a newer one replaced it.`;
  return `Remove the checking container for ${who}${size}?${lose}`;
}

/**
 * Every recorded container, oldest first, as Settings lists it. With Docker running, each size is read from Docker and a
 * container Docker no longer has is marked gone; otherwise the size noted when it was made is shown.
 */
export async function containerList(db: StudyDb, docker: DockerCli | null, dockerStatus: DockerStatus): Promise<ContainersView> {
  const names = courseNames(db);
  const records = listContainers(db);
  // Docker is asked about every container at once: each question takes about two seconds on Windows.
  const lives = await Promise.all(records.map((r) => (docker === null ? Promise.resolve(null) : localImageSize(docker, r.reference))));
  const rows: ContainerRowView[] = [];
  for (const [i, record] of records.entries()) {
    const live = lives[i] ?? null;
    const present = live === null ? null : live.present;
    const sizeBytes = live?.present === true && live.sizeBytes !== null ? live.sizeBytes : present === false ? null : record.sizeBytes;
    const builtOn = record.kind === "image" ? builtOnBase(records, record.reference).length : 0;
    const users = record.kind === "checking" ? currentUsers(db, record.reference) : record.subjects;
    const courses = [...new Set(users.map((u) => nameOf(names, u)))];
    rows.push({
      reference: record.reference,
      kind: record.kind,
      language: record.language,
      languageName: languageById(record.language)?.name ?? record.language,
      base: record.recipe?.base ?? null,
      libraries: record.recipe?.libraries.map((l) => ({ ...l })) ?? [],
      sizeBytes,
      sizeFrom: sizeBytes === null ? "none" : live?.present === true && live.sizeBytes !== null ? "docker" : "recorded",
      presence: present === null ? "unknown" : present ? "present" : "gone",
      courses,
      unused: record.kind === "checking" && users.length === 0,
      builtOn,
      kept: record.alreadyThere,
      removeSentence: removeSentence(record, { present, sizeBytes, courses, builtOn }),
    });
  }
  return { docker: dockerStatus, rows };
}

/**
 * Sends a subject whose checking container was removed back to a state the card can act on. A subject with a
 * pick goes back to "picked", so its card shows the yes card with Download; one without a pick has its row cleared, so
 * its card shows the one-time offer or "Find tools again". A pick's base is marked not downloaded when the base
 * image itself was removed, so the card's size is right.
 */
function resetSubject(db: StudyDb, subject: string, removed: { reference: string; imageGone: boolean }): void {
  const row = getFind(db, subject);
  if (row === null) return;
  const mine = Object.entries(row.references).filter(([, reference]) => reference === removed.reference);
  if (mine.length > 0) {
    const references = Object.fromEntries(Object.entries(row.references).filter(([, reference]) => reference !== removed.reference));
    if (row.pick === null && Object.keys(references).length === 0) db.prepare("DELETE FROM tool_finds WHERE subject_code = ?").run(subject);
    else saveFind(db, subject, { references, status: row.pick !== null && row.status === "ready" ? "picked" : row.status, note: null });
  }
  const fresh = getFind(db, subject);
  if (removed.imageGone && fresh?.pick != null && fresh.pick.languages.some((l) => l.base.name === removed.reference)) {
    saveFind(db, subject, { pick: { ...fresh.pick, languages: fresh.pick.languages.map((l) => (l.base.name === removed.reference ? { ...l, base: { ...l.base, present: false } } : l)) } });
  }
}

/** What removing a container reaches: the subjects whose card changes, and whether one of them is downloading right now. */
function reach(db: StudyDb, record: ContainerRecord): { subjects: string[]; busy: boolean } {
  const records = listContainers(db);
  const subjects = new Set<string>();
  const direct = record.kind === "checking" ? [record] : builtOnBase(records, record.reference);
  for (const r of direct) for (const s of currentUsers(db, r.reference)) subjects.add(s);
  if (record.kind === "image") for (const f of allFinds(db)) if (f.pick?.languages.some((l) => l.base.name === record.reference)) subjects.add(f.subject);
  const busy = [...subjects].some((s) => getFind(db, s)?.status === "downloading");
  return { subjects: [...subjects], busy };
}

/**
 * Remove on a row. Takes the container out of Docker's store and the app's records (removeContainer), then sends each
 * subject that used it back to a state where its card can download again. Refused while a course's tools are being
 * downloaded, so a build is not pulled out from under itself. A container Docker no longer has is only forgotten.
 * Removing a base image by name only removes that name when checking containers are built on it: Docker keeps the
 * layers (pieces) they share, so those containers keep working.
 */
export async function removeListed(docker: DockerCli, db: StudyDb, reference: string): Promise<RemoveResult> {
  const record = listContainers(db).find((c) => c.reference === reference);
  if (record === undefined) return { ok: false, reason: `The app has no record of ${reference}.` };
  const { subjects, busy } = reach(db, record);
  if (busy) return { ok: false, reason: "A course's tools are being downloaded right now. Remove this when that is finished." };
  const result = await removeContainer(docker, db, reference);
  if (!result.ok) return result;
  for (const subject of subjects) resetSubject(db, subject, { reference, imageGone: record.kind === "image" && !result.left });
  return result;
}

/** What only this subject uses: the containers that nothing else needs, which deleting the subject or turning it Off can remove. */
export function containersOnlyForSubject(db: StudyDb, subject: string): ContainerRecord[] {
  const mine = containersOnlyUsedBy(db, subject);
  const mineRefs = new Set(mine.map((c) => c.reference));
  // A base image another subject's checking container is built on stays, even if only this subject pulled it.
  const stillNeeded = new Set(
    listContainers(db)
      .filter((c) => c.kind === "checking" && !mineRefs.has(c.reference))
      .map((c) => c.recipe?.base),
  );
  return mine.filter((c) => c.kind === "checking" || !stillNeeded.has(c.reference));
}

export interface SubjectRemoval {
  removed: string[];
  /** Containers Docker would not remove, with its reason; their records stay. */
  failed: { reference: string; reason: string }[];
}

/**
 * Removes what only one subject uses (its checking containers, including older ones, and base images nobody else needs)
 * and ends the subject's share of the rest. Nothing calls this yet: deleting a subject and turning it Off are not
 * built, and they will call it after the user's yes. Checking containers go before their base image.
 */
export async function removeSubjectContainers(docker: DockerCli, db: StudyDb, subject: string): Promise<SubjectRemoval> {
  const mine = containersOnlyForSubject(db, subject);
  const ordered = [...mine.filter((c) => c.kind === "checking"), ...mine.filter((c) => c.kind === "image")];
  const done: SubjectRemoval = { removed: [], failed: [] };
  for (const c of ordered) {
    const result = await removeListed(docker, db, c.reference);
    if (result.ok) done.removed.push(c.reference);
    else done.failed.push({ reference: c.reference, reason: result.reason });
  }
  const find = getFind(db, subject);
  // The subject's own row no longer points at a container that is gone.
  if (find !== null) {
    const kept = Object.fromEntries(Object.entries(find.references).filter(([, reference]) => listContainers(db).some((c) => c.reference === reference)));
    if (Object.keys(kept).length !== Object.keys(find.references).length) saveFind(db, subject, { references: kept });
  }
  const failedRefs = new Set(done.failed.map((f) => f.reference));
  // The subject's share in what other subjects still use ends, but a container that failed to go keeps its record.
  if (failedRefs.size === 0) releaseSubject(db, subject);
  return done;
}
