// Reading a note's claims file and the saved sources it quotes, for the Teacher.
// The notes store writes the claims file (the Librarian fills it); the Teacher only reads.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as z from "zod/v4";
import { CLAIM_STATUSES, claimSpans, type ClaimsFile } from "../../shared/claims.ts";
import { claimsPath, notePath, sourcePath } from "../notes/paths.ts";

const claimSchema = z.object({
  id: z.string().regex(/^c\d+$/),
  basis: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("quote"), source: z.string(), quote: z.string(), page: z.number().optional() }),
    z.object({ kind: z.literal("computed"), detail: z.string() }),
    z.object({ kind: z.literal("reasoned"), from: z.array(z.string()) }),
  ]),
  status: z.enum(CLAIM_STATUSES),
});

const claimsFileSchema = z.object({
  claims: z.array(claimSchema),
});

export function claimsIn(value: unknown): ClaimsFile | null {
  const parsed = claimsFileSchema.safeParse(value);
  return parsed.success ? (parsed.data as ClaimsFile) : null;
}

/** A note's claims file, or null when it has none (or it cannot be read as one: such a note is not ready). */
export function readClaims(studyDir: string, noteId: string): ClaimsFile | null {
  const path = claimsPath(studyDir, noteId);
  if (!existsSync(path)) return null;
  try {
    return claimsIn(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}

/** A change to the note's file or claims calls for a look at the claims each piece of work used. */
export function noteHash(studyDir: string, noteId: string): string {
  const path = notePath(studyDir, noteId);
  return fileHash(existsSync(path) ? readFileSync(path) : "", readClaims(studyDir, noteId));
}

export function fileHash(text: string | Buffer, file: ClaimsFile | null): string {
  const hash = createHash("sha256");
  hash.update(text);
  hash.update("\u0000");
  hash.update(JSON.stringify(file?.claims ?? null));
  return hash.digest("hex").slice(0, 32);
}

const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);

/** An anchor's sentence lives in the Markdown. Its status and evidence live in the claims file.
 * Keep the unmarked text apart for references to the note writer's own words. */
export function claimHashes(body: string, file: ClaimsFile | null) {
  const sentences = new Map<string, string>();
  const ids = new Set(file?.claims.map((c) => c.id));
  let at = 0;
  let prose = "";
  for (const span of claimSpans(body)) {
    if (!ids.has(span.id)) continue;
    sentences.set(span.id, body.slice(span.start, span.anchorStart).trim());
    prose += body.slice(at, span.start);
    at = span.end;
  }
  const claims: Record<string, string> = {};
  for (const c of file?.claims ?? []) claims[c.id] = fingerprint([sentences.get(c.id), c.status, c.basis]);
  return { claims, prose: fingerprint((prose + body.slice(at)).trim().replace(/\s+/gu, " ")) };
}

/** The saved text of a source, or null when it is not saved (or the id is not a valid source id). */
export function readSourceText(studyDir: string, sourceId: string): string | null {
  try {
    const path = join(sourcePath(studyDir, sourceId), "text.txt");
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}
