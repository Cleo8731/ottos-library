// A course link works both across the Library and inside a settings window.
// The window asks about unsaved changes before leaving for the course.
import { createContext, useContext } from "react";
import { useApplyScope } from "../applying.tsx";
import { pointAt, type BannerTarget } from "../banner-target.ts";
import { useLibraryPage } from "../library/library-state.ts";
import type { CoursePageKind } from "./course-needs.ts";

export const CourseFromSettings = createContext<((subject: string, page: CoursePageKind) => void) | null>(null);

export function useCourseLink(subject: string) {
  const fromWindow = useContext(CourseFromSettings);
  const scope = useApplyScope();
  const [, setPage] = useLibraryPage();
  return (page: CoursePageKind, target: BannerTarget) => {
    const open = () => {
      pointAt(`${page}/${subject}`, target);
      if (fromWindow) fromWindow(subject, page);
      else setPage({ kind: "course", code: subject, what: page });
    };
    if (fromWindow && scope) scope.leave(open);
    else open();
  };
}
