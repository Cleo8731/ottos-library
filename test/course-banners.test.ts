// Home's banners for the courses that wait on the user, and the page of the course each opens in the Library. A banner follows the
// same list of needs as a course's page in the Library (course-needs.ts), without the offers, which wait in the Library.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { VIEWS } from "../src/shared/api.ts";
import type { CoursesView, MoreCourse, SubjectCourse } from "../src/shared/courses.ts";
import { NO_MATERIAL_NEEDS } from "../src/shared/materials.ts";
import { NO_TIMETABLE_NEEDS } from "../src/shared/timetable.ts";
import type { SubjectToolsView, ToolsView } from "../src/shared/finder.ts";
import type { PracticeView, SubjectPracticeView } from "../src/shared/practice.ts";
import { VIEW_INFO } from "../src/renderer/views.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

type Banner = import("../src/renderer/courses/course-banners.ts").CourseBanner;
let r: Renderer;
let waits: (c: SubjectCourse, t: SubjectToolsView | null, p: SubjectPracticeView | null) => { text: string; page: string } | null;
/** The words of a course's banner, or null when it has none. */
const attention = (c: SubjectCourse, t: SubjectToolsView | null, p: SubjectPracticeView | null): string | null => waits(c, t, p)?.text ?? null;
let courseBanners: (c: CoursesView, t: ToolsView | null, p: PracticeView | null) => Banner[];
let CourseBannerList: ComponentType<{ banners: Banner[]; onOpen: (code: string, page: string) => void }>;

before(async () => {
  r = await startRenderer();
  waits = (await r.load<{ attention: typeof waits }>("src/renderer/courses/course-needs.ts")).attention;
  courseBanners = (await r.load<{ courseBanners: typeof courseBanners }>("src/renderer/courses/course-banners.ts")).courseBanners;
  CourseBannerList = (await r.load<{ CourseBannerList: typeof CourseBannerList }>("src/renderer/home/CourseBanners.tsx")).CourseBannerList;
});
after(async () => {
  await r.close();
});

const course = (over: Partial<SubjectCourse>): SubjectCourse => ({ code: "sd", name: "System design", stage: "writing", sections: [], queue: [], more: null, additions: [], unsure: [], keepAhead: 10, materials: NO_MATERIAL_NEEDS, timetable: NO_TIMETABLE_NEEDS, ...over }) as unknown as SubjectCourse;
const toolsOf = (subject: string, over: Partial<SubjectToolsView>): SubjectToolsView => ({ subject, stage: "idle", requests: [], containers: [], ...over }) as unknown as SubjectToolsView;
const practiceOf = (subject: string, stage: SubjectPracticeView["stage"]): SubjectPracticeView => ({ subject, stage }) as unknown as SubjectPracticeView;
const more = (stage: MoreCourse["stage"]): MoreCourse => ({ stage, sections: [], note: null }) as unknown as MoreCourse;
const coursesOf = (...subjects: SubjectCourse[]): CoursesView => ({ subjects, pause: null });
const toolsView = (...subjects: SubjectToolsView[]): ToolsView => ({ subjects, docker: null }) as unknown as ToolsView;
const practiceView = (...subjects: SubjectPracticeView[]): PracticeView => ({ subjects }) as unknown as PracticeView;

test("a plan ready for the user's yes, and a plan that stopped, each get a banner line", () => {
  assert.equal(attention(course({ stage: "ready" }), null, null), "Please confirm the course plan");
  assert.equal(attention(course({ stage: "failed" }), null, null), "Planning stopped");
});

test("what waits inside a course after its yes (new concepts, tools, a library, a Practice plan, a failure) gets a banner line", () => {
  const writing = course({});
  assert.equal(attention(course({ more: more("ready") }), null, null), "Please confirm the new concepts");
  assert.equal(attention(writing, toolsOf("sd", { stage: "pick" }), null), "Please confirm the checking tools");
  assert.equal(attention(writing, toolsOf("sd", { requests: [{}] as never }), null), "Please confirm a library");
  assert.equal(attention(writing, null, practiceOf("sd", "ready")), "Please confirm the Practice plan");
  assert.equal(attention(course({ more: more("failed") }), null, null), "New pages could not be planned");
  assert.equal(attention(writing, null, practiceOf("sd", "failed")), "Practice plan did not work out");
});

test("an offer, work in hand and a finished course get no banner", () => {
  const writing = course({});
  assert.equal(attention(writing, toolsOf("sd", { stage: "offer" }), practiceOf("sd", "offer")), null);
  assert.equal(attention(writing, null, practiceOf("sd", "planning")), null);
  assert.equal(attention(course({ stage: "planning" }), null, null), null);
  assert.equal(attention(course({ stage: "done" }), null, null), null);
});

test("when several things wait the banner names the most urgent and each one its retry acts on, counts the rest, and never counts an offer", () => {
  const writing = course({ more: more("failed") });
  assert.equal(attention(writing, toolsOf("sd", { stage: "pick" }), practiceOf("sd", "offer")), "Please confirm the checking tools · New pages could not be planned");
  assert.equal(attention(course({ stage: "ready", more: more("ready") }), null, null), "Please confirm the course plan");
  assert.equal(attention(course({ stage: "ready", more: more("failed") }), null, null), "Please confirm the course plan · New pages could not be planned");
});

test("a banner's Open button shows the page of the course that answers the most urgent thing", () => {
  const writing = course({});
  assert.equal(waits(course({ stage: "ready" }), null, null)?.page, "plan");
  assert.equal(waits(course({ stage: "failed" }), null, null)?.page, "plan");
  assert.equal(waits(course({ more: more("ready") }), null, null)?.page, "more");
  assert.equal(waits(writing, toolsOf("sd", { stage: "pick" }), practiceOf("sd", "ready"))?.page, "tools");
  assert.equal(waits(writing, null, practiceOf("sd", "ready"))?.page, "practice");
});

test("only the courses that need the user get a banner, each with its tools and Practice, in the courses' order", () => {
  const banners = courseBanners(
    coursesOf(course({ code: "sd", name: "System design", stage: "ready" }), course({ code: "cd", name: "Coding", stage: "done" }), course({ code: "ml", name: "Statistics" }), course({ code: "ds", name: "Databases" })),
    toolsView(toolsOf("ml", { stage: "pick" }), toolsOf("ds", { stage: "offer" })),
    practiceView(practiceOf("ds", "offer")),
  );
  assert.deepEqual(banners, [
    { code: "sd", name: "System design", text: "Please confirm the course plan", kind: "yes", page: "plan", target: "proposal", retries: [] },
    { code: "ml", name: "Statistics", text: "Please confirm the checking tools", kind: "yes", page: "tools", target: "tools", retries: [] },
  ]);
  // Something that went wrong is told apart from an ask.
  assert.deepEqual(courseBanners(coursesOf(course({ stage: "failed" })), null, null), [{ code: "sd", name: "System design", text: "Planning stopped", kind: "trouble", page: "plan", target: "plan-failure", retries: [{ action: "plan", count: 1, text: "Planning stopped" }] }]);
  assert.deepEqual(courseBanners(coursesOf(), null, null), []);
  // Tools and Practice not read yet: only what the course says itself.
  assert.deepEqual(courseBanners(coursesOf(course({ stage: "ready" }), course({ code: "ml", name: "Statistics" })), null, null).map((b) => b.code), ["sd"]);
});

test("a banner is one thin line in the goal banners' style: the course's name in bold, what waits, and one quiet Open button", () => {
  const html = r.html(createElement(CourseBannerList, { banners: [{ code: "sd", name: "System design", text: "Please confirm the course plan", kind: "yes", page: "plan", target: "proposal", retries: [] }], onOpen: () => undefined }));
  assert.match(html, /<div class="goal-banners"><section class="goal-banner course-banner" aria-label="System design: Please confirm the course plan">/);
  assert.match(html, /<p class="goal-banner-question"><b class="banner-name">System design:<\/b> Please confirm the course plan<\/p>/);
  assert.deepEqual([...html.matchAll(/<button type="button" class="quiet">([^<]*)<\/button>/g)].map((m) => m[1]), ["Open"]);
  assert.equal(r.html(createElement(CourseBannerList, { banners: [], onOpen: () => undefined })), "");
  // A banner for something that went wrong is red, as a goal's banner is once its date has passed.
  const stopped = r.html(createElement(CourseBannerList, { banners: [{ code: "sd", name: "System design", text: "Planning stopped", kind: "trouble", page: "plan", target: "plan-failure", retries: [{ action: "plan", count: 1, text: "Planning stopped" }] }], onOpen: () => undefined }));
  assert.match(stopped, /<section class="goal-banner course-banner is-trouble" aria-label="System design: Planning stopped">/);
  assert.match(stopped, />Plan again<\/button>/);
});

test("a mixed banner opens the first ask and retries only its failures, with one verb for one kind", () => {
  const materials = { ...NO_MATERIAL_NEEDS, copies: 1, failedReads: 2, failedFiles: 1, retryableFiles: 1 };
  const banners = courseBanners(coursesOf(course({ materials })), null, null);
  assert.equal(banners[0]?.target, "copy");
  assert.deepEqual(banners[0]?.retries.map((r) => r.action), ["intake", "read"]);
  const render = (banners: Banner[]) => r.html(createElement(CourseBannerList, { banners, onOpen: () => undefined }));
  assert.match(render(banners), />Try all again<\/button>/);
  assert.doesNotMatch(render(banners), />Confirm/);
  for (const failedReads of [1, 2]) {
    const oneKind = courseBanners(coursesOf(course({ materials: { ...NO_MATERIAL_NEEDS, failedReads } })), null, null);
    assert.match(render(oneKind), failedReads === 1 ? />Read again</ : />Read all again</);
  }
});

test("the courses have no place of their own: they are in the Library", () => {
  assert.ok(!(VIEWS as readonly string[]).includes("courses"));
  assert.ok(!("courses" in VIEW_INFO));
  assert.match(VIEW_INFO.library.blurb, /courses/);
});
