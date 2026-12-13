// A note's claims table (M33): one entry per cited claim in the note, with the basis the
// claim rests on. It is saved beside the note as `<id>.claims.json` and committed with it,
// so the note and its claims never drift apart.
//
// Only a sentence that a saved source (or a computation, or reasoning from other claims)
// backs is a claim. A sentence with no anchor is the writer's own addition and needs no
// mark: a note may explain, connect and give examples beyond its sources.
//
// A claim's place in the note is an anchor at the end of its sentence: `⟦c3⟧` marks the
// text before it, back to the start of its sentence, as claim c3. For example:
//
//   Water moves toward the saltier side.⟦c1⟧ The membrane lets water through but not salt.⟦c2⟧
//
// The anchors stay in the file. The Library screen replaces each one with the claim's
// visible mark, such as "(web: Khan Academy)" or "(disputed)"; code renders every mark from
// this table, so a mark can never disagree with it. The Teacher reads the text with
// unusable claims taken out (M33.2), from `teacherText` below.
//
// Both the Librarian (which writes claims) and the Teacher (which reads only usable ones)
// use this file, so its format is fixed here, in one place.

import { withoutFigures } from "./figures.ts";

/** Where a claim comes from. */
export type ClaimBasis =
  /** A passage of a saved source, as the writer quoted it; code does not check it against the saved text. */
  | { kind: "quote"; source: string; quote: string; page?: number }
  /** A number or result that code worked out, with how. */
  | { kind: "computed"; detail: string }
  /** Reasoning from other claims of this note (shown as "beyond the source, from ..."). */
  | { kind: "reasoned"; from: string[] };

/**
 * "cited": the writer cited the claim, and code checked its source exists (or its
 * arithmetic, or its reasoning's claims). "disputed": the writer marked it
 * because trustworthy sources truly disagree (M33.1); a disputed claim is never taught
 * or tested.
 */
export const CLAIM_STATUSES = ["cited", "disputed"] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export interface Claim {
  /** Stable within the note: c1, c2, ... */
  id: string;
  basis: ClaimBasis;
  status: ClaimStatus;
}

export interface ClaimsFile {
  claims: Claim[];
}

/** The anchor at the end of a claim's sentence: ⟦c3⟧. */
export const CLAIM_ANCHOR = /⟦(c\d+)⟧/g;

/** A claim's stretch of the note text: `start` to `anchorStart` is the claim, `anchorStart` to `end` is its anchor. */
export interface ClaimSpan {
  id: string;
  start: number;
  anchorStart: number;
  end: number;
}

/**
 * Finds each anchored claim in a note's text. A claim's text runs back from its anchor to
 * the nearest of: the end of the previous anchor, the start of the line, or the end of
 * the previous sentence (a ".", "!" or "?" followed by a space).
 */
export function claimSpans(body: string): ClaimSpan[] {
  const spans: ClaimSpan[] = [];
  let previousEnd = 0;
  for (const m of body.matchAll(CLAIM_ANCHOR)) {
    const anchorStart = m.index;
    let start = Math.max(previousEnd, body.lastIndexOf("\n", anchorStart - 1) + 1);
    const before = body.slice(start, anchorStart);
    // The last sentence end inside the stretch, ignoring one at the very end (the claim's own full stop).
    const ends = [...before.trimEnd().slice(0, -1).matchAll(/[.!?]\s+/g)];
    const last = ends.at(-1);
    if (last !== undefined) start += last.index + last[0].length;
    // Leading spaces belong to the gap between sentences, not to the claim.
    while (start < anchorStart && body[start] === " ") start += 1;
    const end = anchorStart + m[0].length;
    spans.push({ id: m[1]!, start, anchorStart, end });
    previousEnd = end;
  }
  return spans;
}

/** A claim may be taught or tested: it is cited (not disputed), and so is every claim it reasons from. */
export function usableClaimIds(claims: readonly Claim[]): Set<string> {
  const byId = new Map(claims.map((c) => [c.id, c]));
  const memo = new Map<string, boolean>();
  const usable = (id: string, seen: Set<string>): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    const claim = byId.get(id);
    // A claim that reasons in a circle rests on nothing.
    if (claim === undefined || seen.has(id)) return false;
    seen.add(id);
    let ok = claim.status === "cited";
    if (ok && claim.basis.kind === "reasoned") ok = claim.basis.from.every((f) => usable(f, seen));
    seen.delete(id);
    memo.set(id, ok);
    return ok;
  };
  return new Set(claims.filter((c) => usable(c.id, new Set())).map((c) => c.id));
}

/**
 * The note's text as the Teacher gets it (M33.2): every claim that is not usable is taken
 * out, and every anchor is removed. Text outside claims (headings, links, code) stays.
 * A line left empty but for a list marker is dropped.
 *
 * With `keepAnchors`, each usable claim keeps its anchor, so the Teacher can name the claim
 * a lesson line draws on (a line cites a claim by its id). A figure's line is left out
 * (`withoutFigures`).
 */
export function teacherText(noteBody: string, claims: readonly Claim[], keepAnchors = false): string {
  // A figure's line is left out: the Teacher's page cannot show the drawing.
  const body = withoutFigures(noteBody);
  const usable = usableClaimIds(claims);
  let out = "";
  let at = 0;
  for (const span of claimSpans(body)) {
    out += body.slice(at, span.start);
    if (usable.has(span.id)) out += body.slice(span.start, keepAnchors ? span.end : span.anchorStart);
    at = span.end;
    // A dropped claim mid-line must not leave a double space between its neighbours.
    if (!usable.has(span.id) && /[ 	]$/.test(out) && body[at] === " ") at += 1;
  }
  out += body.slice(at);
  return out
    .split("\n")
    .filter((line) => !/^\s*(?:[-*+]|\d+\.)\s*$/.test(line))
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n");
}

/**
 * A note is ready to study (M31.1, as simplified for v2) once it has a claims file: the
 * file is written in the same commit as the note, and only after the writer's output
 * passed the code checks (sources saved, anchors and claims matching, prerequisites
 * without a loop, arithmetic right). Claims that are disputed stay in the
 * note and are left out of teaching by `teacherText`.
 */
export function isReady(file: ClaimsFile | null): boolean {
  return file !== null;
}
