// Turns the notes' links into what the canvas draws: dots and lines (M36.1).
import type { NoteGraph } from "../../../shared/notes.ts";
import { junctionId, type GraphDot } from "./layout.ts";

/**
 * How a line is drawn:
 * - "prerequisite": a thin grey arrow from the note to study first to the one that needs it.
 * - "premise": a line from a premise to the argument's junction dot, with no arrowhead.
 * - "conclusion": an arrow from the junction dot to the argument's conclusion.
 * - "kindOf": a dashed line from a note to the idea it is a kind of.
 */
export type LineKind = "prerequisite" | "premise" | "conclusion" | "kindOf";

export interface GraphLine {
  from: string;
  to: string;
  kind: LineKind;
}

export interface DrawnGraph {
  /** Every note, then one small junction dot for each argument. */
  dots: GraphDot[];
  lines: GraphLine[];
}

/** The dots and lines for a graph of notes. Positions are filled in later by the layout. */
export function drawnGraphOf(graph: NoteGraph): DrawnGraph {
  const dots: GraphDot[] = graph.notes.map((n) => ({ id: n.id, kind: "note", label: n.title, ...(n.shell === true ? { shell: true } : {}) }));
  const lines: GraphLine[] = [];
  for (const p of graph.prerequisites) lines.push({ from: p.from, to: p.to, kind: "prerequisite" });
  for (const k of graph.kindOf) lines.push({ from: k.child, to: k.parent, kind: "kindOf" });
  for (const a of graph.arguments) {
    const junction = junctionId(a.id);
    dots.push({ id: junction, kind: "junction", label: "" });
    for (const premise of a.premises) lines.push({ from: premise, to: junction, kind: "premise" });
    lines.push({ from: junction, to: a.conclusion, kind: "conclusion" });
  }
  return { dots, lines };
}

/**
 * The part of a graph one course holds: its notes, and the links whose ends are both among them. An argument keeps the premises the
 * course holds, and goes when its conclusion or every premise is elsewhere. A note's links to other courses stay in its page.
 */
export function graphOfNotes(graph: NoteGraph, keep: ReadonlySet<string>): NoteGraph {
  return {
    notes: graph.notes.filter((n) => keep.has(n.id)),
    prerequisites: graph.prerequisites.filter((p) => keep.has(p.from) && keep.has(p.to)),
    kindOf: graph.kindOf.filter((k) => keep.has(k.child) && keep.has(k.parent)),
    arguments: graph.arguments.flatMap((a) => {
      const premises = a.premises.filter((id) => keep.has(id));
      return keep.has(a.conclusion) && premises.length > 0 ? [{ ...a, premises }] : [];
    }),
  };
}
