// "What do you want from this course?" (the user, 2026-12-22): the user's own words about one course, asked when it is made and open to
// change later from its three dots. Its planner follows them first.
import type { RefObject } from "react";

/** What the words do, for the "?" beside the question. */
export const WANTS_ABOUT =
  "The course is planned from these words first: what it covers, how deep each idea goes, and how your material is used. Say what you want to be able to do at the end, what it is for, and what you know already.";

interface Props {
  id: string;
  words: string;
  disabled?: boolean;
  field?: RefObject<HTMLTextAreaElement | null>;
  onChange: (words: string) => void;
}

export function CourseWants({ id, words, disabled = false, field, onChange }: Props) {
  return (
    <textarea
      ref={field}
      id={id}
      className="course-wants"
      rows={3}
      value={words}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      placeholder="For example: I want to understand how each method works and when to use it. I won’t have to solve exercises by hand."
    />
  );
}
