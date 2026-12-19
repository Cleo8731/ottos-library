// Standard notations a drawn answer may be typed in (stage F2 of "Answers that fit the problem", docs/later.md): a way in for a learner
// who knows the notation, never one they must learn to answer (the user, 2026-12-18). A problem whose drawing has such a notation names
// it, and the pad then offers to type the drawing in it: the app draws what was typed in the sealed drawing tools and puts the picture
// on the page, and the judge reads the typed text itself, which says exactly what the picture shows. A netlist has no picture: code
// reads it into which parts join which nodes. Nothing here touches the disk.

export const NOTATION_NAMES = ["fen", "smiles", "abc", "dot", "netlist"] as const;
export type NotationName = (typeof NOTATION_NAMES)[number];

/** How each notation is named to the learner and the judge, what it writes, and a line that shows its form. */
export const NOTATIONS: Record<NotationName, { label: string; writes: string; example: string }> = {
  fen: { label: "FEN", writes: "a chess position", example: "4k3/8/4K3/8/8/8/8/R7 w - - 0 1" },
  smiles: { label: "SMILES", writes: "a molecule", example: "CC(=O)O" },
  abc: { label: "ABC", writes: "music in staff notation", example: "X:1\nK:G\nGABc d2 B2|" },
  dot: { label: "DOT", writes: "a graph of nodes and edges", example: "digraph { a -> b; b -> c; a -> c }" },
  netlist: { label: "Netlist", writes: "a circuit, as its parts and the nodes each joins", example: "V1 1 0 9V\nR1 1 2 100\nR2 2 0 200" },
};

export const isNotation = (v: unknown): v is NotationName => typeof v === "string" && (NOTATION_NAMES as readonly string[]).includes(v);

/** Whether the app draws a notation into a picture: every one but a netlist, which code reads into joins instead. */
export const drawsPicture = (kind: NotationName): boolean => kind !== "netlist";

/** The most text a typed drawing keeps: a guard against a paste of something else; a long netlist or tune is a few hundred letters. */
export const NOTATION_MOST = 4000;

/** One line of a netlist: a part's name, the nodes it joins (two or more), and its value when one is given. */
export interface NetlistPart {
  name: string;
  nodes: string[];
  value: string | null;
}

/** How many nodes a part joins, by its name's first letter, as SPICE reads a netlist: a transistor three, a MOSFET four, most parts two. */
const NODES_OF: Record<string, number> = { r: 2, c: 2, l: 2, v: 2, i: 2, d: 2, s: 2, f: 2, b: 2, q: 3, j: 3, m: 4 };

/**
 * A netlist read into its parts, or what is wrong with it. Each line is a part's name, the nodes it joins, then its value if it has one
 * ("R1 1 2 100", "Q1 c b e", "V1 1 0 9V"). A part's first letter says how many nodes it joins, as SPICE reads it; a part of another
 * letter joins every word after its name, but for a last word that starts with a digit and holds a letter ("4.7k"). Blank lines and lines
 * starting with * or # are comments.
 */
export function readNetlist(text: string): { ok: true; parts: NetlistPart[] } | { ok: false; problem: string } {
  const parts: NetlistPart[] = [];
  const names = new Set<string>();
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === "" || line.startsWith("*") || line.startsWith("#")) continue;
    const words = line.split(/\s+/);
    const name = words[0] as string;
    if (!/^[A-Za-z][\w.-]*$/.test(name)) return { ok: false, problem: `Line ${i + 1}: a part's name starts with a letter ("R1").` };
    if (names.has(name.toLowerCase())) return { ok: false, problem: `Line ${i + 1}: ${name} is named twice.` };
    names.add(name.toLowerCase());
    const after = words.slice(1);
    const count = NODES_OF[name[0]!.toLowerCase()] ?? (after.length > 2 && /^\d/.test(after.at(-1)!) && /[A-Za-z]/.test(after.at(-1)!) ? after.length - 1 : after.length);
    if (after.length < Math.max(2, count)) return { ok: false, problem: `Line ${i + 1}: ${name} joins ${Math.max(2, count)} nodes ("${name} ${["1", "2", "3", "4"].slice(0, Math.max(2, count)).join(" ")}").` };
    const value = after.slice(count).join(" ");
    parts.push({ name, nodes: after.slice(0, count), value: value === "" ? null : value });
  }
  if (parts.length === 0) return { ok: false, problem: "The netlist has no parts." };
  return { ok: true, parts };
}

/** A FEN position's own problems, read by code before it is drawn; empty when it can be drawn. Only the board's field is needed. */
export function fenProblems(text: string): string[] {
  const board = text.trim().split(/\s+/)[0] ?? "";
  const ranks = board.split("/");
  if (ranks.length !== 8) return ["A FEN position has eight ranks, parted by /."];
  for (const [i, rank] of ranks.entries()) {
    if (!/^[prnbqkPRNBQK1-8]+$/.test(rank)) return [`Rank ${8 - i} holds a letter that is not a piece (p r n b q k, capitals for White) or a count of empty squares.`];
    const squares = [...rank].reduce((n, c) => n + (/\d/.test(c) ? Number(c) : 1), 0);
    if (squares !== 8) return [`Rank ${8 - i} has ${squares} squares, not 8.`];
  }
  const rest = text.trim().split(/\s+/).slice(1);
  if (rest.length > 0 && !/^[wb]$/.test(rest[0] as string)) return ["After the board, a FEN position says who moves: w or b."];
  return [];
}

/** What is wrong with a typed drawing before it is drawn, in the learner's words; empty when it may be drawn. */
export function notationProblems(kind: NotationName, text: string): string[] {
  const t = text.trim();
  if (t === "") return ["Type the drawing first."];
  if (t.length > NOTATION_MOST) return [`That is longer than ${NOTATION_MOST} letters, which no drawing of this kind needs.`];
  if (kind === "fen") return fenProblems(t);
  if (kind === "smiles") return /^[A-Za-z0-9@+\-[\]()=#$%:./\\*]+$/.test(t) ? [] : ["A SMILES string is one line of atoms, bonds, brackets and ring numbers, with no spaces."];
  if (kind === "netlist") {
    const read = readNetlist(t);
    return read.ok ? [] : [read.problem];
  }
  return [];
}
