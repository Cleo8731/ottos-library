// The courses the user is making on "Create new course" (AddCourse.tsx), for a file dropped on that page beside their blocks
// (DropHost.tsx). A course that is listed there has its code already. The one whose name is still in the add form gets its code from
// its whole name when it is added, so until then the app only keeps which files are for it, by their paths.
import type { NewSubject } from "../../shared/first-run.ts";
import { lasting, setLasting } from "../lasting.ts";

/** The names the parts of the page's form are kept under (lasting.ts). */
export const KEPT = "add-course/";
/** Under a form's own prefix: the files that wait for the course in the add form. */
export const WAITING_FILES = "waiting-files";

export interface NewCourse {
  /** Null while the course is still in the add form. */
  code: string | null;
  /** The name typed so far, which may be none in the add form. */
  name: string;
}

/** The courses on the page now: the ones listed, in their order, then the one in the add form while it is open. */
export function coursesBeingMade(): NewCourse[] {
  const listed = lasting<NewSubject[]>(`${KEPT}drafts`, []);
  const adding = lasting(`${KEPT}adding`, listed.length === 0);
  return [
    ...listed.map(({ code, name }) => ({ code, name })),
    ...(adding ? [{ code: null, name: lasting(`${KEPT}name`, "").trim() }] : []),
  ];
}

/** Keeps files for the course in the add form, each once; the form shows them and gives them to the course when it is added. */
export function keepForNewCourse(paths: readonly string[]): void {
  setLasting<string[]>(`${KEPT}${WAITING_FILES}`, (now) => [...new Set([...now, ...paths])], []);
}
