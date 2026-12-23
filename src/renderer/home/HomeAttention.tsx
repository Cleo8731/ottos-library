// The top of Home: what a provider in use needs from the user (a sign-in, an install, another model), a banner for each schedule whose day
// has passed and each course that waits on the user, then a backup that failed, stacked. Each banner is a card of its own, distinct
// enough that the stack needs no box around it. The stack takes no room (home.css) when no banner shows.
import type { ReactElement } from "react";
import { BackupFailed } from "../BackupNotice.tsx";
import type { CoursePageKind } from "../courses/course-needs.ts";
import { CourseBanners } from "./CourseBanners.tsx";
import { PassedSchedules } from "./PassedSchedules.tsx";
import { HomeProviderAsks } from "./ProviderAsks.tsx";
import "./home.css";

export function HomeAttention({ onOpenCourse }: { onOpenCourse: (code: string, page: CoursePageKind) => void }): ReactElement {
  return (
    <section className="home-attention" aria-label="Needs you">
      <HomeProviderAsks />
      <PassedSchedules />
      <CourseBanners onOpenCourse={onOpenCourse} />
      <BackupFailed />
    </section>
  );
}
