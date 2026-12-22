// What every course planner is told about the concepts it writes, whether the course is taught from the web, made from the learner's
// pages, extended or refined. The note, the lesson and the questions are written from a concept's entry, so a fault in the entry comes
// back in each of them. Each rule answers a fault that two models made in plans of the same courses (the user, 2026-12-21).

/** How a concept's entry is written: its idea line, its size, its prerequisites and its passages. */
export const CONCEPT_RULES = `What a concept's entry says. The note, the lesson and the questions are written from it, so a fault in it comes back in all of them.
- True as written. The idea holds the conditions it needs to be true. Try it on the awkward cases of its subject (nothing at all, zero, one, equal or repeated things, the largest and the smallest case, a known exception) and mend the sentence when a case breaks it. Say what is exact and what is only a limit, what is certain and what is only likely. When the conditions do not fit, write two sentences, or give a special case a concept of its own.
- A rule or a piece of advice. A definition, a law or a guarantee is written as one, with its conditions. A usual choice, a habit or a rule of thumb is written as one, with the situation it suits. Never write advice as something that always works.
- One skill a concept. Ask what the learner could do and still fail at the rest: when they could manage one part and not another, those are two concepts. Doing a method, showing why it works and working out what it costs are often separate, and so are two ways to do one job. Small steps that are always learned together share a concept. A name in a title, in the terms or in an example does not count as teaching it.
- Prerequisites. A concept needs another only when a learner who knows everything else could still not learn it. An idea it is compared with, an example it borrows, another way to do the same job, or something that only comes earlier in the material is not a prerequisite. Then look the other way: each term, thing, method and sign that the idea, its key insight or a forward link uses is taught in this concept, taught by an earlier one that it names, or known to this learner already.
- Enough to teach from. The passages together hold what the note must say: the idea itself with its conditions, the reasoning or the method step by step, and for Apply a worked example where the material has one. A passage that only introduces the topic, or only sets the problem, needs the passage that does the work beside it. Read each passage before you name it.`;

/** The last look over a course's first plan, or over a plan for new pages. `files`: the learner gave files. `web`: the planner found references. */
export function planCheckRule(of: { files: boolean; web: boolean }): string {
  return [
    "Before you give the plan, look it over once more:",
    ...(of.files
      ? [
          "- Nothing is dropped unseen. Go through the headings, worked examples, tables and figures of every file you plan from, and name for yourself the concept that teaches each part. A part that teaches something no concept holds gets a concept of its own. A part needs none when a concept you planned or the course already holds what it teaches, or when it is padding. A real case (an incident, an experiment, an event) that shows why a rule holds or how it fails is not padding.",
        ]
      : []),
    ...(of.web ? ["- Nothing is dropped unseen. Go through the tables of contents you found, and name for yourself the concept that teaches each topic of theirs that belongs to this course. A topic with none gets one."] : []),
    "- Enough practice. List for yourself what the learner should be able to do alone at the end: each kind of problem, calculation, argument, text, design or other piece of work that the material sets or their goals ask for. Files of problems and solutions show this too, even when no note is written from them. Each has a concept at Apply whose passages show it being done. A concept is not Apply only because its topic is important.",
  ].join("\n");
}
