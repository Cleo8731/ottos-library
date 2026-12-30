// Which of a course's ideas the learner has met, and which they have not, for every call that writes something the learner must read
// and answer: a Review question, a lesson, a turn of the conversation, a re-teach (the user, 2026-12-29). A writer is given its note in
// full, and a note may use a neighbour's notation or be written again after its lesson, so without these lists the writer took all of it
// as known. Practice has its own lists, with the stricter test of a skill that has opened (practice/item-writer.ts).
//
// The writer is told both lists, names in `alsoUses` the ideas its text needs, and is sent back when one of them is not learned yet.
import * as z from "zod/v4";
import type { StudyDb } from "../db.ts";
import type { NoteStore } from "../notes/store.ts";
import { conceptPlaces } from "../librarian/sections.ts";
import type { CourseIdea, KnownIdeas } from "../../shared/review.ts";
import { startsOf } from "./taught.ts";

/** The note ids of a note's prerequisites and their prerequisites, nearest first. */
export function prerequisiteChain(notes: NoteStore, noteId: string): string[] {
  const seen: string[] = [];
  const todo = [noteId];
  while (todo.length > 0) {
    const note = notes.read(todo.shift() as string);
    for (const id of note?.prerequisites ?? []) {
      if (!seen.includes(id) && id !== noteId) {
        seen.push(id);
        todo.push(id);
      }
    }
  }
  return seen;
}

/**
 * The other ideas of every course that holds one of these notes, in the courses' order. What the notes build on counts as learned, all
 * the way down: a lesson is written ahead, and by the time the learner opens it they have been through what it builds on. Undefined
 * for notes no course holds.
 */
export function knownIdeas(db: StudyDb, notes: NoteStore, about: readonly string[]): KnownIdeas | undefined {
  const places = conceptPlaces(db).filter((c) => c.status !== "dropped");
  const courses = new Set(places.filter((c) => about.includes(c.noteId)).map((c) => c.subject));
  if (courses.size === 0) return undefined;
  const builtOn = about.flatMap((id) => prerequisiteChain(notes, id));
  const has = new Set([...startsOf(db).keys(), ...builtOn]);
  const others = new Map<string, CourseIdea>(places.filter((c) => courses.has(c.subject)).map((c) => [c.noteId, { id: c.noteId, title: c.title }]));
  // A note can build on one that only another course holds; the writer is given that one in full, so it is listed too.
  for (const id of builtOn) if (!others.has(id)) others.set(id, { id, title: notes.read(id)?.title ?? id });
  for (const id of about) others.delete(id);
  return { about: [...about], learned: [...others.values()].filter((i) => has.has(i.id)), unlearned: [...others.values()].filter((i) => !has.has(i.id)) };
}

/** The field a writer names the ideas in. `what` is what it wrote: "the question", "the lesson". */
export const alsoUsesField = (what: string) =>
  z
    .array(z.string().trim().min(1))
    .optional()
    .describe(
      `When the request lists the course's ideas: the ids of the course's other ideas a reader must know to follow ${what} and to answer it, found by going through every term, notation and label in it and through your own way to the answer. An idea ${what} itself explains where it is used does not count. An empty list when there is none. Never an idea the user has not learned yet.`,
    );

/** What is wrong with the ideas a writer named, or left unnamed. */
export function alsoUsesProblems(named: readonly string[] | undefined, ideas: KnownIdeas | undefined, what: string): string[] {
  if (ideas === undefined) return [];
  if (named === undefined) return [`alsoUses: name, by id, the course's other ideas a reader must know to follow ${what} and to answer it, or give an empty list when there is none.`];
  return named.flatMap((id) => {
    const ahead = ideas.unlearned.find((i) => i.id === id);
    if (ahead !== undefined) return [`alsoUses: ${what} needs "${ahead.title}" (${id}), which the user has not learned yet. Write it without that idea and its notation, or explain in it the little it needs of them.`];
    return ideas.about.includes(id) || ideas.learned.some((i) => i.id === id) ? [] : [`alsoUses: "${id}" is not one of the course's other ideas. Name only ids from the lists in the request.`];
  });
}

/** The two lists in a writer's request. */
export function knownIdeasSection(ideas: KnownIdeas | undefined): string[] {
  if (ideas === undefined) return [];
  const list = (of: readonly CourseIdea[]): string => (of.length === 0 ? "(None.)" : of.map((i) => `- ${i.id}: ${i.title}`).join("\n"));
  return [
    "",
    "THE COURSE'S OTHER IDEAS THE USER HAS LEARNED (or the notes above build on them; name in alsoUses each one your text needs)",
    list(ideas.learned),
    "",
    "THE COURSE'S IDEAS THE USER HAS NOT LEARNED YET (nothing you write needs one of these, its terms and its notation included, unless you explain it there, even where a note above uses it)",
    list(ideas.unlearned),
  ];
}
