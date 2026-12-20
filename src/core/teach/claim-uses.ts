// A writer may read many notes. Only the cited parts of those notes can make its work go stale.
// The saved work itself, including its passages and the writer's input, stays as it was written.
import { readFileSync } from "node:fs";
import { usableClaimIds } from "../../shared/claims.ts";
import type { Lesson } from "../../shared/lesson.ts";
import { NOTE_ID_PATTERN } from "../../shared/notes.ts";
import { parseNote } from "../notes/format.ts";
import { notePath } from "../notes/paths.ts";
import { claimHashes, fileHash, noteHash, readClaims } from "./claims-io.ts";

interface NoteUse {
  hash: string;
  revision: number;
  claims: Record<string, string>;
  prose?: string;
}
export type NoteUses = Record<string, NoteUse>;

function version(studyDir: string, id: string) {
  const text = readFileSync(notePath(studyDir, id), "utf8");
  const note = parseNote(text);
  const file = readClaims(studyDir, id);
  const claims = file?.claims ?? [];
  return {
    hash: fileHash(text, file), revised: note.revised, ...claimHashes(note.body, file),
    usable: usableClaimIds(claims),
    premises: new Map(claims.flatMap((c) => c.basis.kind === "reasoned" ? [[c.id, c.basis.from] as const] : [])),
  };
}

type Versions = Map<string, ReturnType<typeof version>>;

/** Snapshot before the first await. A writer can still be running when a note changes. */
export function noteVersions(studyDir: string, ids: Iterable<string>): Versions {
  const versions: Versions = new Map();
  for (const id of ids) {
    if (!NOTE_ID_PATTERN.test(id) || versions.has(id)) continue;
    versions.set(id, version(studyDir, id));
  }
  return versions;
}

/** Lessons (including examples and excerpts) and Review keys keep every citation. */
export function citedUses(versions: Versions, target: string, work: Pick<Lesson, "citations" | "noteTitles">): NoteUses {
  const refs = Object.values(work.citations ?? {}).map((c) => c.ref);
  const prose = Object.keys(work.noteTitles ?? {});
  const uses: NoteUses = {};
  for (const [id, v] of versions) {
    const claims: Record<string, string> = {};
    const add = (claim: string): void => {
      if (claims[claim] !== undefined || v.claims[claim] === undefined) return;
      claims[claim] = v.claims[claim];
      for (const from of v.premises.get(claim) ?? []) add(from);
    };
    for (const ref of refs) if (ref.note === id) add(ref.claim);
    const words = prose.includes(id) || (id === target && v.usable.size === 0);
    if (id === target || words || Object.keys(claims).length > 0) {
      uses[id] = { hash: v.hash, revision: v.revised.length, claims, ...(words ? { prose: v.prose } : {}) };
    }
  }
  return uses;
}

/**
 * A formatting revision advances all fingerprints together (the user, 2026-12-16).
 * For other edits, including a change on disk with no revision, check the actual claims.
 * A later formatting pass must never clear an earlier correction that still needs a rewrite.
 */
export function refreshUses(studyDir: string, uses: NoteUses): boolean {
  for (const [id, use] of Object.entries(uses)) {
    if (!NOTE_ID_PATTERN.test(id)) return false;
    const hash = noteHash(studyDir, id);
    if (hash === use.hash) continue;
    let now: ReturnType<typeof version>;
    try {
      now = version(studyDir, id);
    } catch {
      return false;
    }
    const edits = now.revised.slice(use.revision);
    const wording = edits.length > 0 && edits.every((r) => !r.meaningChanged);
    for (const [claim, old] of Object.entries(use.claims)) {
      const next = now.claims[claim];
      if (!next || !now.usable.has(claim) || (!wording && old !== next)) return false;
      use.claims[claim] = next;
    }
    if (use.prose !== undefined) {
      if (!wording && use.prose !== now.prose) return false;
      use.prose = now.prose;
    }
    use.hash = hash;
    use.revision = now.revised.length;
  }
  return true;
}
