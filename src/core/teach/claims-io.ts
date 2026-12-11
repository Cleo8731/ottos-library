// Reading a note's claims file and the saved sources it quotes, for the Teacher.
// The notes store writes the claims file (the Librarian fills it); the Teacher only reads.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as z from "zod/v4";
import { CLAIM_STATUSES, type ClaimsFile } from "../../shared/claims.ts";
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

/** A note's claims file, or null when it has none (or it cannot be read as one: such a note is not ready). */
export function readClaims(studyDir: string, noteId: string): ClaimsFile | null {
  const path = claimsPath(studyDir, noteId);
  if (!existsSync(path)) return null;
  try {
    const parsed = claimsFileSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    return parsed.success ? (parsed.data as ClaimsFile) : null;
  } catch {
    return null;
  }
}

/**
 * A fingerprint of a note's file and its claims. A lesson is kept with it, and is written
 * fresh when the note has changed since (M22.6).
 */
export function noteHash(studyDir: string, noteId: string): string {
  const hash = createHash("sha256");
  const path = notePath(studyDir, noteId);
  hash.update(existsSync(path) ? readFileSync(path) : "");
  hash.update("\u0000");
  hash.update(JSON.stringify(readClaims(studyDir, noteId)?.claims ?? null));
  return hash.digest("hex").slice(0, 32);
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
