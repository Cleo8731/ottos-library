// What the Notifications page and the bell's number are read from. The number is read after every change of a course, so it has a light
// reading of its own; it must find the same needs as the views that the course's own pages show.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { SubjectCourse } from "../src/shared/courses.ts";
import type { SubjectToolsView } from "../src/shared/finder.ts";
import type { CourseFacts, CourseNotifications, PracticeFacts } from "../src/shared/notifications.ts";
import { toolsView } from "../src/core/containers/finder-view.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { notificationsView, type NotificationDeps } from "../src/core/notifications/view.ts";
import { practiceView } from "../src/core/practice/view.ts";
import { fixture, firstRun, type Fixture } from "./helpers/librarian-fixture.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

interface Need {
  text: string;
  kind: string;
}
let r: Renderer;
let courseNeeds: (c: CourseFacts | SubjectCourse, t: SubjectToolsView | null, p: PracticeFacts | null) => Need[];
let courseNotifications: (c: CourseNotifications) => Need[];
before(async () => {
  r = await startRenderer();
  ({ courseNeeds, courseNotifications } = await r.load<{ courseNeeds: typeof courseNeeds; courseNotifications: typeof courseNotifications }>("src/renderer/courses/course-needs.ts"));
});
after(async () => {
  await r.close();
});

const told = (n: Need): boolean => n.kind !== "offer";
const idle = { logOf: () => null, addingOf: () => false };
const deps = (f: Fixture, over: Partial<NotificationDeps> = {}): NotificationDeps => ({
  db: f.study.db, sources: f.sources, tools: idle, refiningPractice: () => false, schedules: { waiting: () => [], passed: () => [] }, questionFailures: () => new Map(), ...over,
});

test("the light reading finds what the course's own pages find, for a plan that waits, a course being written and a failed plan", async () => {
  const f = await fixture();
  try {
    firstRun(f, { cd: "taught", sd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    const { db } = f.study;
    const same = async (): Promise<string[][]> => {
      const whole = coursesView(db, f.sources).subjects;
      const tools = (await toolsView(db, idle, async () => "running")).subjects;
      const practice = practiceView(db).subjects;
      const light = notificationsView(deps(f)).courses;
      assert.deepEqual(light.map((c) => c.course.code), whole.map((c) => c.code));
      return whole.map((c, i) => {
        const full = courseNeeds(c, tools.find((t) => t.subject === c.code) ?? null, practice.find((p) => p.subject === c.code) ?? null);
        const { course, tools: t, practice: p } = light[i]!;
        // An offer (Set up Practice) is no notification, so the light reading may leave it out.
        assert.deepEqual(courseNeeds(course, t, p).filter(told), full.filter(told), c.code);
        return courseNotifications(light[i]!).map((n) => n.text);
      });
    };
    assert.deepEqual(await same(), [[], ["Please confirm the course plan"]]);

    // The Practice plan waits, one note could not be written, and the other course's planning stopped.
    db.prepare("INSERT INTO practice_plans (subject_code, status, started_at) VALUES ('cd', 'ready', ?)").run("2026-12-01T00:00:00.000Z");
    db.prepare("UPDATE plan_concepts SET status = 'failed' WHERE subject_code = 'cd' AND key = 'two-pointers'").run();
    db.prepare("UPDATE course_plans SET status = 'failed', note = 'The planner gave no plan.' WHERE subject_code = 'sd'").run();
    assert.deepEqual(await same(), [["Please confirm the Practice plan", "1 note could not be written"], ["Planning stopped"]]);
    assert.deepEqual(notificationsView(deps(f)).courses[0]!.failedNotes, ["two-pointers"]);
  } finally {
    f.dispose();
  }
});

test("a refine of the Practice plan that runs asks for nothing, and failed Review questions come with their course", async () => {
  const f = await fixture();
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    f.study.db.prepare("INSERT INTO practice_plans (subject_code, status, note, started_at) VALUES ('cd', 'ready', 'An old failure', ?)").run("2026-12-01T00:00:00.000Z");
    const failure = { ids: ["cd-01"], reason: null, retrying: false };
    const [cd] = notificationsView(deps(f, { refiningPractice: () => true, questionFailures: () => new Map([["cd", failure]]) })).courses;
    assert.deepEqual(cd!.practice, { subject: "cd", stage: "ready", note: null, refining: true });
    assert.deepEqual(cd!.questions, failure);
    assert.deepEqual(courseNotifications(cd!), []);
  } finally {
    f.dispose();
  }
});
