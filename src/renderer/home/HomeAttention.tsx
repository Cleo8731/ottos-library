// The top of Home: the sign-in card when Claude is signed out, a banner for each goal whose date has passed and each course that waits on the user, stacked. Each banner is
// a card of its own, distinct enough that the stack needs no box around it. The stack takes no room (home.css) when no banner shows.
import type { ReactElement } from "react";
import type { CoursePageKind } from "../courses/course-needs.ts";
import { CourseBanners } from "./CourseBanners.tsx";
import { GoalDateCards } from "../goals/GoalDateCards.tsx";
import { SignInCard } from "./SignInCard.tsx";
import "./home.css";

export function HomeAttention({ onOpenCourse }: { onOpenCourse: (code: string, page: CoursePageKind) => void }): ReactElement {
  return (
    <section className="home-attention" aria-label="Needs you">
      <SignInCard />
      <GoalDateCards />
      <CourseBanners onOpenCourse={onOpenCourse} />
    </section>
  );
}
