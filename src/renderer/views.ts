// The sidebar's places and what each placeholder screen says until its build arrives.
import type { View } from "../shared/api.ts";

export interface ViewInfo {
  label: string;
  /** One line on what the screen will be for. */
  blurb: string;
}

/** The side bar's upper group: Home, with the Library (which holds the courses) right under it, then Notifications. They are drawn plain, without a colour of their own. */
export const SIDEBAR_UPPER: readonly View[] = ["home", "library", "notifications"];

/** The side bar's middle group, top to bottom: the four modes of study, each in its own colour. It is its own list because the order here (Learn first) is not the order of MODES in shared/api.ts. */
export const SIDEBAR_MODES: readonly View[] = ["learn", "review", "practice", "explore"];

/** The side bar's foot, top to bottom: Background, Stats, Theme and Settings. They are drawn plain, as the upper group is. */
export const SIDEBAR_FOOT: readonly View[] = ["background", "lifetime", "theme", "settings"];

export const VIEW_INFO: Record<View, ViewInfo> = {
  home: { label: "Home", blurb: "Today's reviews, practice and lessons, and how far along you are." },
  review: { label: "Review", blurb: "Short quizzes that bring back what you have learned just before you would forget it." },
  practice: { label: "Practice", blurb: "Longer problems that use what you know, with hints when you are stuck." },
  learn: { label: "Learn", blurb: "A lesson on one new idea, written from your notes." },
  explore: { label: "Explore", blurb: "Follow your curiosity: ask, search and be taught along the way." },
  library: { label: "Library", blurb: "Your courses and their notes, as an outline and as a graph of connected ideas, with search." },
  notifications: { label: "Notifications", blurb: "What waits for you, and what went wrong and you can do something about." },
  background: { label: "Background", blurb: "What you say about yourself, which the app reads with everything it writes for you." },
  lifetime: { label: "Stats", blurb: "Numbers about all your studying since your library began, for fun." },
  theme: { label: "Theme", blurb: "How the whole app looks: its theme and its size." },
  settings: { label: "Settings", blurb: "Which model does each job, and the reading, checking and microphone options." },
};
