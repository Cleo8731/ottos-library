// Dropping an idea from a course, asked first: in the course's list of notes that could not be written (Progress.tsx) and on the note's
// own page (library/ShellReader.tsx). `question` is null until the button is pressed, and stands in the place of the buttons then. A drop
// that still runs, or that was refused, shows its question again when the user comes back to the page.
import type { ReactElement, RefObject } from "react";
import { forgetLasting, useWork } from "../lasting.ts";
import { RemoveAsk, useRemoveAsk } from "../RemoveAsk.tsx";

interface Idea {
  /** The course's code, and the idea's key in that course's plan. */
  course: string;
  key: string;
  noteId: string;
  title: string;
  /** What the course is called in the question: its name, or "this course" on its own page. */
  courseName: string;
}

export function useDropIdea({ course, key, noteId, title, courseName }: Idea): { question: ReactElement | null; opener: RefObject<HTMLButtonElement | null>; ask: () => void } {
  const name = `drop-note/${course}/${noteId}`;
  const drop = useWork(name, null);
  const { asking, opener, ask, keep } = useRemoveAsk();
  if (!asking && !drop.working && drop.error === null) return { question: null, opener, ask };
  const question = (
    <RemoveAsk
      question={`Drop ${title} from ${courseName}? The course will no longer teach it.`}
      action="Drop"
      doing="Dropping…"
      working={drop.working}
      error={drop.error}
      onKeep={() => {
        forgetLasting(name);
        keep();
      }}
      onRemove={() => void drop.run(() => window.otto.dropNote(course, key))}
    />
  );
  return { question, opener, ask };
}
