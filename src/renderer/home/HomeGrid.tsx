// Home's grid of boxes: one per mode in HOME_BOXES' order, two to a row, all four one size whatever each holds (home.css). Where
// the page is narrow they are one column in the same order. Review, Practice and Lessons show today's work; Explore is not
// built yet (milestone 6), so its box says only that.
import { Fragment, type ReactElement } from "react";
import { HomeBox } from "./HomeBox.tsx";
import { HomeLessons } from "./HomeLessons.tsx";
import { HOME_BOXES, type HomeBoxMode } from "./home-boxes.ts";
import { PracticeHomeCard } from "./PracticeHomeCard.tsx";
import { ReviewCard } from "./ReviewCard.tsx";
import "./home.css";

interface Props {
  onOpenReview: () => void;
  onKeepGoing: (count: number | "all") => void;
  onOpenGoals: () => void;
  onOpenPractice: (entryId?: number) => void;
  onOpenConversation: () => void;
  onStartLesson: (noteId: string, title: string, courseCode?: string) => void;
}

/** What the Explore box says until Explore is built. */
export function ExploreBox(): ReactElement {
  return (
    <HomeBox mode="explore">
      <p className="home-empty muted">Explore is not built yet.</p>
    </HomeBox>
  );
}

export function HomeGrid(props: Props): ReactElement {
  const boxes: Record<HomeBoxMode, ReactElement> = {
    review: <ReviewCard onOpenReview={props.onOpenReview} onKeepGoing={props.onKeepGoing} onOpenGoals={props.onOpenGoals} />,
    practice: <PracticeHomeCard onOpenPractice={props.onOpenPractice} onOpenConversation={props.onOpenConversation} />,
    learn: <HomeLessons onStart={props.onStartLesson} />,
    explore: <ExploreBox />,
  };
  return (
    <div className="home-grid-frame">
      <div className="home-grid">
        {HOME_BOXES.map((mode) => (
          <Fragment key={mode}>{boxes[mode]}</Fragment>
        ))}
      </div>
    </div>
  );
}
