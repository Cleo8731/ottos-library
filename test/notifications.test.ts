// The Notifications page and the number on the side bar's bell: a notification for each thing that waits for the user or went wrong,
// under its course's name, and never an offer. The needs themselves are tested in course-needs.test.ts, and what the page is read
// from in notifications-view.test.ts.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { VIEWS } from "../src/shared/api.ts";
import type { MoreCourse } from "../src/shared/courses.ts";
import type { SubjectToolsView } from "../src/shared/finder.ts";
import { NO_MATERIAL_NEEDS } from "../src/shared/materials.ts";
import type { CourseFacts, CourseNotifications, NotificationsView, PracticeFacts } from "../src/shared/notifications.ts";
import { NO_TIMETABLE_NEEDS } from "../src/shared/timetable.ts";
import type { Notifications } from "../src/renderer/notifications/notifications.ts";
import { VIEW_INFO } from "../src/renderer/views.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let list: ComponentType<{ all: Notifications; onOpenCourse: () => void }>;
let badge: ComponentType<{ count: number; trouble: boolean }>;
let count: (all: Notifications) => { count: number; trouble: boolean };

before(async () => {
  r = await startRenderer();
  list = (await r.load<{ NotificationsList: typeof list }>("src/renderer/notifications/NotificationsScreen.tsx")).NotificationsList;
  badge = (await r.load<{ BadgeView: typeof badge }>("src/renderer/notifications/NotificationBadge.tsx")).BadgeView;
  count = (await r.load<{ notificationCount: typeof count }>("src/renderer/notifications/notifications.ts")).notificationCount;
});
after(async () => {
  await r.close();
});

const course = (over: Partial<CourseFacts>): CourseFacts => ({
  code: "sd", name: "System design", stage: "writing", note: null, sections: [], refine: { stage: "idle", note: null }, more: null, depths: null, materials: NO_MATERIAL_NEEDS, timetable: NO_TIMETABLE_NEEDS, ...over,
});
const tools = (over: Partial<SubjectToolsView>): SubjectToolsView => ({ subject: "sd", stage: "idle", requests: [], containers: [], note: null, pick: null, log: null, ...over });
const practice = (stage: PracticeFacts["stage"]): PracticeFacts => ({ subject: "sd", stage, note: null, refining: false });
const one = (facts: Partial<CourseFacts>, over: Partial<CourseNotifications> = {}): CourseNotifications => ({ course: course(facts), tools: null, practice: null, failedNotes: [], questions: null, ...over });
const viewOf = (courses: CourseNotifications[], over: Partial<NotificationsView> = {}): NotificationsView => ({ courses, schedules: [], passed: [], today: "2027-01-15", ...over });
const all = (view: Notifications["view"], over: Partial<Notifications> = {}): Notifications => ({ view, signIn: null, tools: { codex: null, gemini: null }, inUse: [], lookAgain: async () => undefined, figures: null, backup: undefined, ...over });
const draw = (a: Notifications): string => r.html(createElement(list, { all: a, onOpenCourse: () => undefined }));
/** What each banner drawn says it is about, in order. */
const banners = (html: string): string[] => [...html.matchAll(/<section class="banner[^"]*"[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]!);
const headings = (html: string): string[] => [...html.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]!);

test("each thing a course waits for is a notification of its own, with its own buttons, under the course's name", () => {
  const a = all(viewOf([
    one({ materials: { ...NO_MATERIAL_NEEDS, failedReads: 1 } }, { tools: tools({ stage: "pick" }), practice: practice("ready") }),
    one({ code: "cd", name: "Coding" }),
    one({ code: "ml", name: "Statistics", stage: "ready" }),
  ]));
  const html = draw(a);
  assert.deepEqual(headings(html), ["System design", "Statistics"], "a course that needs nothing is not named");
  assert.deepEqual(banners(html), ["Please confirm the checking tools", "Please confirm the Practice plan", "1 file could not be read for problems", "Please confirm the course plan"]);
  assert.equal([...html.matchAll(/>Open<\/button>/g)].length, 4, "each opens its own page");
  assert.equal([...html.matchAll(/>Read again<\/button>/g)].length, 1, "and only the failure is tried again");
  assert.doesNotMatch(html, /more<|\+\d/, "nothing is counted instead of shown");
  assert.deepEqual(count(a), { count: 4, trouble: true });
});

test("what a page of a course has just answered is taken off at once, before the next read", () => {
  const view = viewOf([one({}, { tools: tools({ stage: "pick" }), practice: practice("ready") }), one({ code: "cd", name: "Coding" }, { practice: practice("ready") })]);
  const a = all({ ...view, answered: { course: "sd", page: "practice" } });
  assert.deepEqual(banners(draw(a)), ["Please confirm the checking tools", "Please confirm the Practice plan"]);
  assert.deepEqual(headings(draw(a)), ["System design", "Coding"]);
  assert.deepEqual(count(a), { count: 2, trouble: false });
});

test("an offer is no notification, and work in hand asks for nothing", () => {
  const a = all(viewOf([one({ more: { stage: "nothing" as MoreCourse["stage"], note: null, text: "", sections: [], refine: { stage: "idle", note: null } } }, { tools: tools({ stage: "offer" }), practice: practice("planning") })]));
  assert.deepEqual(count(a), { count: 0, trouble: false });
  assert.match(draw(a), /You have no notifications\./);
  assert.deepEqual(banners(draw(a)), []);
});

test("the notes and the Review questions that could not be written are notifications of their course", () => {
  const html = draw(all(viewOf([one({}, { failedNotes: ["trees"], questions: { ids: ["n1", "n2"], reason: "The model was not there.", retrying: false } })])));
  assert.deepEqual(banners(html), ["1 note could not be written", "2 Review questions could not be written"]);
  assert.match(html, /title="The model was not there\."/);
  assert.match(html, />Try again<\/button>[\s\S]*>See why<\/button>[\s\S]*>Try all again<\/button>[\s\S]*>Open<\/button>/);
});

test("the app's own notifications stand first, and the schedules' last", () => {
  const a = all(
    viewOf([one({ stage: "ready" })], {
      schedules: [{ goalId: 1, name: "Final exam", kind: "look", failure: null }, { goalId: 2, name: "Midterm", kind: "failed", failure: "The planner gave no plan." }],
      passed: [{ goalId: 3, name: "Interviews", dueDate: "2027-01-14" }],
    }),
    { backup: { state: "failed", lastGoodAt: null } },
  );
  const html = draw(a);
  assert.deepEqual(headings(html), ["System design", "Practice schedules"]);
  assert.deepEqual(banners(html), ["The last backup did not work", "Please confirm the course plan", "Final exam: Please check the skills it covers", "Midterm: This schedule could not be planned", "Interviews has passed its date"]);
  assert.match(html, />Plan again<\/button>/);
  assert.deepEqual(count(a), { count: 5, trouble: true });
});

test("the figures' drawing tools ask once, and a download that runs is shown without being counted", () => {
  const figures = { waiting: 2, need: "tools" as const, getting: null, more: false, toolsProblem: null };
  const ask = all(viewOf([]), { figures: figures as never });
  assert.deepEqual(count(ask), { count: 1, trouble: false });
  assert.deepEqual(count(all(viewOf([]), { figures: { ...figures, toolsProblem: "No connection." } as never })), { count: 1, trouble: true });
  const runs = all(viewOf([]), { figures: { ...figures, getting: { phase: "downloading", total: null, downloaded: 0, installed: 0 } } as never });
  assert.deepEqual(count(runs), { count: 0, trouble: false });
  assert.deepEqual(banners(draw(runs)), ["Downloading the drawing tools"]);
});

test("a tool is counted once, for the providers the jobs run on alone", () => {
  const info = (state: string, notOffered: string[] = []) => ({ state, notOffered }) as never;
  const of = (inUse: Notifications["inUse"]) => count(all(viewOf([]), { inUse, tools: { codex: info("signed_out"), gemini: info("ready", ["Gemini 4 Neon"]) } }));
  assert.deepEqual(of(["claude"]), { count: 0, trouble: false });
  assert.deepEqual(of(["codex"]), { count: 1, trouble: false });
  assert.deepEqual(of(["codex", "gemini"]), { count: 2, trouble: true });
});

test("the number on the bell is red while something went wrong, blue while the app only asks, and absent with none", () => {
  assert.equal(r.html(createElement(badge, { count: 0, trouble: false })), "");
  assert.match(r.html(createElement(badge, { count: 3, trouble: false })), /<span class="nav-badge">3<span class="visually-hidden"> waiting<\/span><\/span>/);
  assert.match(r.html(createElement(badge, { count: 3, trouble: true })), /class="nav-badge is-trouble"/);
});

test("the courses have no place of their own: they are in the Library", () => {
  assert.ok(!(VIEWS as readonly string[]).includes("courses"));
  assert.ok(!("courses" in VIEW_INFO));
  assert.match(VIEW_INFO.library.blurb, /courses/);
});
