import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import type { QueueItemView, SubjectCourse } from "../src/shared/courses.ts";
import type { MaterialFile, MaterialIntake, MaterialsView } from "../src/shared/materials.ts";
import type { PracticePageView, PracticeRow } from "../src/shared/practice-lists.ts";
import type { DayPlan } from "../src/shared/review.ts";
import type { SubjectToolsView } from "../src/shared/finder.ts";
import { pointAt, reveal, destinationOf } from "../src/renderer/banner-target.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let renderer: Renderer;
before(async () => { renderer = await startRenderer(); });
after(() => renderer.close());

test("a destination waits for its own page, scrolls and marks once, then loses the mark", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const actions: string[] = [];
  const root = {
    querySelector(selector: string) {
      actions.push(selector);
      return {
        scrollIntoView: ({ block }: ScrollIntoViewOptions) => actions.push(block!),
        classList: { add: (name: string) => actions.push(name), remove: (name: string) => actions.push("remove " + name) },
      };
    },
  } as unknown as HTMLElement;
  pointAt("materials/xy", "copy");
  reveal("materials/zz", root);
  assert.deepEqual(destinationOf("materials/xy"), { kind: "copy" });
  reveal("materials/xy", root);
  reveal("materials/xy", root);
  assert.equal(destinationOf("materials/xy"), null);
  assert.deepEqual(actions, ['[data-destination~="copy"]', "center", "is-marked"]);
  t.mock.timers.runAll();
  assert.equal(actions.at(-1), "remove is-marked");
});

test("a named row supersedes an earlier request for the same page", () => {
  pointAt("practice", "schedule", "2");
  pointAt("practice", "schedule", "7");
  assert.deepEqual(destinationOf("practice"), { kind: "schedule", id: "7" });
});

test("only the checking tools page confirms a group of library requests", async () => {
  const { ToolsCard } = await renderer.load<typeof import("../src/renderer/courses/ToolsCard.tsx")>("src/renderer/courses/ToolsCard.tsx");
  const tools: SubjectToolsView = {
    subject: "xy", stage: "ready", containers: [], log: null, note: null, pick: null,
    requests: [1, 2].map((id) => ({ id, name: "library" + id, languageName: "Python", version: "1", why: "For sums.", downloadBytes: 1000, problem: null, adding: false })),
  };
  const html = () => renderer.html(createElement(ToolsCard, { tools, docker: "running" }));
  assert.match(html(), /Please confirm 2 libraries.*>Confirm all<.*data-destination="libraries"/);
  tools.requests[0]!.adding = true;
  assert.doesNotMatch(html(), /Confirm all/);
});

test("the Review plan window puts the retry at one missing question or above several", async () => {
  const { WhyPlan } = await renderer.load<typeof import("../src/renderer/home/ReviewCard.tsx")>("src/renderer/home/ReviewCard.tsx");
  const html = (count: number) => {
    const trace = Array.from({ length: count }, (_, i) => ({
      noteId: String(i), title: "Question " + i, cut: "no_question", dueDay: "2026-01-01", recall: 0.3, target: 0.8, minutes: 2,
    }));
    const plan = { trace, order: [], leftOut: [] } as unknown as DayPlan;
    return renderer.html(createElement(WhyPlan, { plan }));
  };
  assert.match(html(1), /<table>.*Question could not be written.*>Try again</);
  assert.match(html(2), /Questions that couldn&#x27;t be written \(2\).*Try all again<.*<table>/);
});

test("the settings window lists each failure and puts a group retry first only for several", async () => {
  const { Progress } = await renderer.load<typeof import("../src/renderer/courses/Progress.tsx")>("src/renderer/courses/Progress.tsx");
  const failed = (key: string) => ({ key, title: key, status: "failed", problem: "Stopped" }) as QueueItemView;
  const html = (queue: QueueItemView[]) => renderer.html(createElement(Progress, {
    course: { code: "xy", queue, keepAhead: null } as SubjectCourse, pause: null, atOnce: 1,
  }));
  const one = html([failed("one")]);
  assert.match(one, /data-destination="notes" data-destination-id="one"/);
  assert.doesNotMatch(one, /Try all again/);
  const both = html([failed("one"), { ...failed("two"), status: "existing", sharedStatus: "failed" }]);
  assert.match(both, /2 notes could not be written.*Try all again.*data-destination-id="one"/);
  assert.equal(both.match(/>Try again</g)?.length, 2);
});

test("Materials groups failed intakes separately from problem reads and leaves pathless failures visible", async () => {
  const { MaterialsContent } = await renderer.load<typeof import("../src/renderer/materials/MaterialsPage.tsx")>("src/renderer/materials/MaterialsPage.tsx");
  const intake = (id: number, canRetry: boolean): MaterialIntake => ({
    id, name: "Workbook " + id, what: "file", taken: 0, already: 0, failed: [{ name: "Workbook", reason: "Unreadable" }], leftOut: [], notes: [], canRetry, at: "2026-01-01",
  });
  const file = (id: number): MaterialFile => ({
    id: "yours-" + id, name: "Exercises " + id, kind: "Exercises", uses: ["problems"], intake: null, sortedBy: "user", path: null, notes: 0,
    problems: 0, read: { state: "failed", reason: "Stopped" }, practiceRow: id, unread: false, copyOf: null, replacedBy: null, sorting: false, removable: true, takenAt: "2026-01-01",
  });
  const html = (intakes: MaterialIntake[], files: MaterialFile[]) => {
    const view: MaterialsView = { subject: "xy", name: "Navigation", intakes, files, taking: [], pages: [], sites: [], sorting: false, sortProblem: null, additions: [], solutionAsks: [] };
    return renderer.html(createElement(MaterialsContent, { subject: "xy", view }));
  };
  const single = html([intake(1, false)], [file(1)]);
  assert.match(single, /data-destination="intake".*Unreadable/);
  assert.match(single, /data-destination="source read".*Read again/);
  assert.doesNotMatch(single, /Try again|all again/);
  const both = html([intake(1, true), intake(2, false), intake(3, true)], [file(1), file(2)]);
  assert.match(both, /3 files you gave could not be read.*Try all again/);
  assert.match(both, /2 files could not be read for problems.*Read all again/);
  assert.equal(both.match(/>Read again</g)?.length, 2);
  assert.equal(both.match(/>Try again</g)?.length, 2);
});

test("Practice groups visible problem failures and counts each failed section only once", async () => {
  const { PracticeFailures } = await renderer.load<typeof import("../src/renderer/practice/PracticeScreen.tsx")>("src/renderer/practice/PracticeScreen.tsx");
  const row = (entryId: number, section?: string) => ({ entryId, subject: "xy", section, ladderFailed: !!section, state: section ? "no_ladder" : "write_failed" }) as PracticeRow;
  const list = { tier1: [], tier2: [] };
  const view = { inProgress: list, due: list, fresh: { tier1: [], tier2: [row(1), row(2), row(3, "Maps"), row(4, "Maps"), row(5, "Charts")] }, mastered: [row(6)] } as unknown as PracticePageView;
  const html = (mastered: boolean) => renderer.html(createElement(PracticeFailures, { view, mastered }));
  assert.match(html(false), /2 problems could not be written.*Try all again.*2 sections could not be planned.*Try all again/);
  assert.equal(html(true), "");
});
