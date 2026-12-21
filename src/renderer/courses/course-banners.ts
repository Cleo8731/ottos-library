// Which courses get a banner on Home: the ones with something that waits on the user (see `attention` in course-needs.ts,
// the same list the course's page in the Library shows). A course that only has an offer, or nothing, gets none.
import type { CoursesView } from "../../shared/courses.ts";
import type { ToolsView } from "../../shared/finder.ts";
import type { PracticeView } from "../../shared/practice.ts";
import { attention, type Attention } from "./course-needs.ts";

export interface CourseBanner extends Attention {
  /** The subject's code, which says which course the banner's Open button shows. */
  code: string;
  name: string;
}

/** One banner for each course that needs the user, in the courses' own order. */
export function courseBanners(courses: CoursesView, tools: ToolsView | null, practice: PracticeView | null): CourseBanner[] {
  const banners: CourseBanner[] = [];
  for (const course of courses.subjects) {
    const waits = attention(course, tools?.subjects.find((t) => t.subject === course.code) ?? null, practice?.subjects.find((p) => p.subject === course.code) ?? null);
    if (waits !== null) banners.push({ code: course.code, name: course.name, ...waits });
  }
  return banners;
}
