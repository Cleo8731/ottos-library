// Home's banners for the courses that wait on the user (a plan to confirm, new concepts, checking tools, a failure to act on).
// Each is one thin line in the goal banners' style: the course's name in bold with a colon, then what waits, with an Open button
// that shows the page that answers it (the plan's yes page, the checking tools, the Practice plan) in the Library. A banner for
// something that went wrong (a plan that stopped) is red, with a warning mark before its words, as it is on the course's page.
// What counts as waiting is `attention` in course-needs.ts. A course that only has an offer gets no banner; the offer waits on
// the course's page in the Library.
import { TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { CoursesView } from "../../shared/courses.ts";
import type { ToolsView } from "../../shared/finder.ts";
import type { PracticeView } from "../../shared/practice.ts";
import type { CoursePageKind } from "../courses/course-needs.ts";
import { courseBanners, type CourseBanner } from "../courses/course-banners.ts";
import { ICON } from "../icons.tsx";
import { loadPractice } from "../practice/usePractice.ts";
import "../goals/goals.css";

/** The banners themselves, drawn from a list so a test can draw them without the main process. */
export function CourseBannerList({ banners, onOpen }: { banners: readonly CourseBanner[]; onOpen: (code: string, page: CoursePageKind) => void }) {
  if (banners.length === 0) return null;
  return (
    <div className="goal-banners">
      {banners.map((b) => (
        <section key={b.code} className={`goal-banner course-banner${b.kind === "trouble" ? " is-trouble" : ""}`} aria-label={`${b.name}: ${b.text}`}>
          <p className="goal-banner-question">
            {b.kind === "trouble" && <TriangleAlert {...ICON} size={15} className="banner-mark" />}
            <b className="banner-name">{b.name}:</b> {b.text}
          </p>
          <div className="goal-banner-actions">
            <button type="button" className="quiet" onClick={() => onOpen(b.code, b.page)}>
              Open
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}

export function CourseBanners({ onOpenCourse }: { onOpenCourse: (code: string, page: CoursePageKind) => void }) {
  const [courses, setCourses] = useState<CoursesView | null>(null);
  const [tools, setTools] = useState<ToolsView | null>(null);
  const [practice, setPractice] = useState<PracticeView | null>(null);

  // The courses change as the Librarian works, and the tools and Practice cards change with them (the Library reads them the same way).
  const load = useCallback(() => {
    void window.otto.getCourses().then(setCourses);
    void window.otto.getTools().then(setTools);
    void loadPractice().then(setPractice);
  }, []);
  useEffect(() => {
    load();
    const stops = [window.otto.onCoursesChanged(load), window.otto.onInboxChanged(load), window.otto.onMaterialsChanged(load)];
    return () => stops.forEach((stop) => stop());
  }, [load]);

  if (courses === null) return null;
  return <CourseBannerList banners={courseBanners(courses, tools, practice)} onOpen={onOpenCourse} />;
}
