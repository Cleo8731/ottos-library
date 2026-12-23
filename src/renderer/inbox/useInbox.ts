// The window's view of the inbox (M40): the files dropped so far with their states,
// kept fresh while the main process takes them in (and while courses start planning, which
// ends the chance to remove a file), and the two ways to add files.
import { useCallback, useEffect, useState } from "react";
import type { InboxItem } from "../../shared/inbox.ts";

/** The paths of the files, zips and folders in a drop or a file picker's choice (an entry that has no path of its own is left out). */
export function pathsOf(files: FileList | readonly File[]): string[] {
  return [...files].map((f) => window.otto.pathOfFile(f)).filter((p) => p !== "");
}

/** The last part of a path: the name of the file, zip or folder. */
export const nameOfPath = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);

/** Gives files, zips and folders to a course; the main process takes them in one after another. */
export function addFiles(subject: string, files: FileList | readonly File[]): void {
  const paths = pathsOf(files);
  if (paths.length > 0) void window.otto.giveFiles(subject, paths);
}

/** True when a drag carries files from outside the window (not text or a link). */
export function dragHasFiles(event: { dataTransfer: DataTransfer | null }): boolean {
  return event.dataTransfer?.types.includes("Files") === true;
}

export function useInbox(): { items: InboxItem[] } {
  const [items, setItems] = useState<InboxItem[]>([]);
  const load = useCallback(() => {
    void window.otto.getInbox().then(setItems);
  }, []);
  useEffect(() => {
    load();
    const stopInbox = window.otto.onInboxChanged(load);
    // A plan starting changes which files can still be removed.
    const stopCourses = window.otto.onCoursesChanged(load);
    return () => {
      stopInbox();
      stopCourses();
    };
  }, [load]);
  return { items };
}
