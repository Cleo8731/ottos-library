// What the Notifications page lists and the number on the side bar's bell counts. Both read it here, so the number is always that of
// the banners on the page. The app reads it again whenever a part of it says that something has changed, whatever page is shown.
import { useEffect } from "react";
import type { BackupStatus } from "../../shared/api.ts";
import type { FiguresView } from "../../shared/figures.ts";
import type { NotificationsView } from "../../shared/notifications.ts";
import type { ProviderName } from "../../shared/settings.ts";
import { signInNeedsYou, type SignInView } from "../../shared/sign-in.ts";
import { useBackupStatus } from "../BackupNotice.tsx";
import { courseNotifications, type CoursePageKind, type Need } from "../courses/course-needs.ts";
import { readForWork, setLasting, useLasting } from "../lasting.ts";
import { figuresAsk, useFigures } from "../library/FiguresBanner.tsx";
import { useModelSettings } from "../model-settings.ts";
import { providersInUse, toolAsk, TOOLS, useToolsInUse, type ToolInfos } from "../providers/Providers.tsx";
import { useSignIn } from "../signin/SignInControls.tsx";

const KEY = "notifications/view";
/** Several changes that come together (a press changes a course and its Practice) are read once. */
const TOGETHER_MS = 100;

/** The notifications as last read, and the page of a course that the user has answered since. */
export type NotificationsShown = NotificationsView & { answered?: { course: string; page: CoursePageKind } };

/** Reads the notifications again in a moment; the watch sets it. */
let readAgain: () => void = () => undefined;

/**
 * The user has answered what a page of a course asked. A yes starts work that keeps the app busy for a moment (half a second for a
 * Practice plan of 232 skills, 2026-12-28), so what the page answered is taken off here at once, until the next read says how things stand.
 */
export function answered(course: string, page: CoursePageKind): void {
  setLasting<NotificationsShown | null>(KEY, (now) => now && { ...now, answered: { course, page } }, null);
  readAgain();
}

/** Keeps the notifications as they are now. The app runs it once, above the pages. */
export function useNotificationsWatch(): void {
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    let again = false;
    let live = true;
    const read = (): void => {
      // A change that comes while a read is out may not be in its answer, so one more read follows it.
      if (reading) return void (again = true);
      reading = true;
      void readForWork(window.otto.getNotifications())
        .then((view) => live && setLasting<NotificationsShown | null>(KEY, view, null))
        // The notifications shown stay until the next read works.
        .catch(() => undefined)
        .finally(() => {
          reading = false;
          if (again && live) readSoon();
          again = false;
        });
    };
    const readSoon = (): void => {
      soon ??= setTimeout(() => {
        soon = undefined;
        read();
      }, TOGETHER_MS);
    };
    readAgain = readSoon;
    read();
    const o = window.otto;
    const stops = [o.onCoursesChanged, o.onInboxChanged, o.onMaterialsChanged, o.onPracticeChanged, o.onPracticeSchedulesChanged, o.onReviewChanged].map((listen) => listen(readSoon));
    // A schedule's day passes while the app stays open: the user coming back to the window is when it matters.
    window.addEventListener("focus", readSoon);
    return () => {
      live = false;
      readAgain = () => undefined;
      clearTimeout(soon);
      stops.forEach((stop) => stop());
      window.removeEventListener("focus", readSoon);
    };
  }, []);
}

/** Everything the notifications come from; the parts of the app that already kept their own state (a sign-in, the backups) keep it. */
export interface Notifications {
  view: NotificationsShown | null;
  signIn: SignInView | null;
  /** What the tools of ChatGPT and Gemini said, and the providers that a job is set to. */
  tools: ToolInfos;
  inUse: readonly ProviderName[];
  lookAgain: () => Promise<void>;
  figures: FiguresView | null;
  backup: BackupStatus | undefined;
}

export function useNotifications(): Notifications {
  const [view] = useLasting<NotificationsShown | null>(KEY, null);
  const settings = useModelSettings();
  const { tools, again } = useToolsInUse(settings);
  return { view, signIn: useSignIn(), tools, inUse: settings === null ? [] : providersInUse(settings), lookAgain: again, figures: useFigures(), backup: useBackupStatus() };
}

/** A course that has a notification, with its needs. Its failed Review questions are one more, which the page draws itself. */
export interface CourseGroup {
  code: string;
  name: string;
  needs: Need[];
  questions: NotificationsView["courses"][number]["questions"];
}

export function courseGroups(view: NotificationsShown | null): CourseGroup[] {
  const done = view?.answered;
  return (view?.courses ?? [])
    .map((c): CourseGroup => ({
      code: c.course.code,
      name: c.course.name,
      needs: courseNotifications(c).filter((n) => done?.course !== c.course.code || done.page !== n.page),
      questions: c.questions,
    }))
    .filter((g) => g.needs.length > 0 || g.questions !== null);
}

/** How many notifications there are, and whether one of them is about something that went wrong: the number on the bell is red then. */
export function notificationCount({ view, signIn, tools, inUse, figures, backup }: Notifications): { count: number; trouble: boolean } {
  const groups = courseGroups(view);
  const asks = TOOLS.map((tool) => toolAsk(tool, tools, inUse));
  const figure = figures === null ? null : figuresAsk(figures);
  const red =
    asks.filter((a) => a === "models").length +
    (figure === "docker-stopped" || figure === "failed" ? 1 : 0) +
    groups.reduce((n, g) => n + g.needs.filter((need) => need.kind === "trouble").length + (g.questions === null ? 0 : 1), 0) +
    (view?.schedules.filter((s) => s.kind === "failed").length ?? 0) +
    (view?.passed.length ?? 0);
  const others =
    (signIn !== null && inUse.includes("claude") && signInNeedsYou(signIn) ? 1 : 0) +
    asks.filter((a) => a === "run").length +
    (figure === "docker-missing" || figure === "download" ? 1 : 0) +
    groups.reduce((n, g) => n + g.needs.filter((need) => need.kind !== "trouble").length, 0) +
    (view?.schedules.filter((s) => s.kind === "look").length ?? 0) +
    // Amber on the page: worth knowing, with nothing for the user to do.
    (backup?.state === "failed" ? 1 : 0);
  return { count: red + others, trouble: red > 0 };
}
