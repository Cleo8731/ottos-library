// What the user sees of Practice for a course (PD-12, PD-15, PD-36): the settings as a form to send while Practice is not set up,
// the stages of the plan, the yes page, and the settings with the ladders. The views come from the real planner over a fake model;
// the components are rendered to HTML.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { practiceView } from "../src/core/practice/view.ts";
import type { SubjectCourse } from "../src/shared/courses.ts";
import { NO_MATERIAL_NEEDS } from "../src/shared/materials.ts";
import { NO_TIMETABLE_NEEDS } from "../src/shared/timetable.ts";
import type { SubjectPracticeView } from "../src/shared/practice.ts";
import { LIST, goodStep1, capstone, practiceRig, startConcept, withUserList, type PracticeRig } from "./helpers/practice-fixture.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

let r: Renderer;
let PracticeCard: ComponentType<{ practice: SubjectPracticeView; inWindow?: boolean }>;
let courseNeeds: (c: SubjectCourse, t: null, p: SubjectPracticeView | null) => { text: string }[];
let setFolds: (ids: readonly string[], open: boolean) => void;

before(async () => {
  r = await startRenderer();
  const mod = await r.load<{ PracticeCard: typeof PracticeCard }>("src/renderer/practice/PracticeCard.tsx");
  PracticeCard = mod.PracticeCard;
  courseNeeds = (await r.load<{ courseNeeds: typeof courseNeeds }>("src/renderer/courses/course-needs.ts")).courseNeeds;
  // The folds share this module's state with the components, so a test can open what it wants to read.
  setFolds = (await r.load<{ setFolds: typeof setFolds }>("src/renderer/Fold.tsx")).setFolds;
});
after(async () => {
  await r.close();
});

const view = (rig: PracticeRig): SubjectPracticeView => practiceView(rig.f.study.db, rig.planner).subjects.find((s) => s.subject === "cd")!;
// What the course's row in the Library says about this Practice, for a course that is confirmed and holds nothing else.
const practiceNeed = (rig: PracticeRig): string | null => courseNeeds({ stage: "writing", sections: [], queue: [], more: null, materials: NO_MATERIAL_NEEDS, timetable: NO_TIMETABLE_NEEDS } as unknown as SubjectCourse, null, view(rig))[0]?.text ?? null;
const html = (rig: PracticeRig): string => r.html(createElement(PracticeCard, { practice: view(rig) }));
// The yes page draws its sections expanded; its files and the ladders are folds a test opens.
const FOLDS = ["practice/cd/ladders/Basics", "practice/cd/ladders/Patterns"];
const opened = (rig: PracticeRig): string => {
  setFolds(FOLDS, true);
  try {
    return html(rig);
  } finally {
    setFolds(FOLDS, false);
  }
};

test("a course whose Practice is not set up shows the settings as a form with Set up Practice; switched off it says so and keeps the way back in", async () => {
  const rig = await practiceRig();
  try {
    const offer = html(rig);
    assert.match(offer, />Set up Practice</);
    assert.match(offer, />No thanks</);
    // The form the plan is made from: the ways, the user's words, the links and the files.
    for (const label of ["Ways to practise", "Outside sites", "The code box", "Paper with photos", "The microphone", "How do you want to practise this course?", "Links", "Files with problems"]) assert.ok(offer.includes(label), label);
    assert.equal(practiceNeed(rig), "Set up Practice");
    rig.planner.setWanted("cd", false);
    const off = html(rig);
    assert.match(off, /Practice is off for this course\./);
    assert.match(off, />Set up Practice</);
    assert.ok(!off.includes("No thanks"), "the user already said no");
    assert.equal(practiceNeed(rig), null, "a course switched off asks for nothing");
  } finally {
    rig.dispose();
  }
  const none = await practiceRig({}, { approveCourse: false });
  try {
    none.f.librarian.setDepth("cd", "binary-search", "Understand");
    none.f.librarian.setDepth("cd", "two-pointers", "Understand");
    none.f.librarian.approve("cd");
    await none.f.librarian.idle();
    assert.match(html(none), /This course has no concept at Apply depth, so it has no Practice\./);
  } finally {
    none.dispose();
  }
});

test("a failed plan shows its reason with Try again", async () => {
  const rig = await practiceRig({ step1: () => "error" });
  try {
    rig.planner.setUp("cd");
    await rig.planner.idle();
    const page = html(rig);
    assert.match(page, /did not work out/);
    assert.match(page, />Try again</);
    assert.equal(practiceNeed(rig), "Practice plan did not work out");
  } finally {
    rig.dispose();
  }
});

test("the yes page is tabs over one box: every skill with its menu by section, the sites, the capstones or the way to ask for some, the settings and Refine", async () => {
  const rig = await practiceRig({ step1: () => goodStep1(withUserList()) });
  try {
    rig.planner.addLink("cd", LIST, "");
    rig.planner.setUp("cd");
    await rig.planner.idle();
    const page = opened(rig);
    // The tabs, each with how many rows it holds.
    for (const tab of ["Skills<span class=\"plan-count\">(2)</span>", "Sites<span class=\"plan-count\">(2)</span>", "Capstones<span class=\"plan-count\">(0)</span>", ">Settings<", ">Refine<"]) assert.ok(page.includes(tab), tab);
    // A skill's row is set in its section's; its menu leads with the planner's own way and holds the ways the course allows.
    assert.match(page, /Basics<\/span><span class="plan-count">\(1\)/);
    assert.match(page, /<option value="planned" selected="">On leetcode\.example or in the app, typed; checked by the site&#x27;s verdict and key points<\/option>/);
    assert.match(page, /<option value="paper">/);
    // A site's facts stand in columns; the user's own link carries a tag.
    assert.match(page, />Your link</);
    assert.match(page, />Sign-in</);
    assert.match(page, /This course has no capstones\. Binary search and two pointers are small tools/);
    assert.match(page, />Ask for capstones</);
    const busy = r.html(createElement(PracticeCard, { practice: { ...view(rig), refining: true } }));
    assert.match(busy, /<select disabled="" aria-label="How Binary search is practised"/);
    assert.match(busy, /aria-label="Use [^"]+"[^>]*disabled=""/);
    assert.match(busy, /disabled=""[^>]*>Yes, set up Practice</);
    assert.match(page, />Yes, set up Practice</);
    // A plan or a refine that failed is a red banner over the tabs, as every failure of a course is.
    assert.doesNotMatch(page, /is-trouble/);
    assert.match(r.html(createElement(PracticeCard, { practice: { ...view(rig), note: "The planner took too long." } })), /<section class="banner is-trouble" role="alert">.*The planner took too long\./);
    assert.match(page, /What should change\?/);
    assert.match(page, /Nothing is made until you confirm/);
    // The settings the plan was made from are on the page, without the files, which have a tab of their own.
    assert.match(page, /Ways to practise/);
    assert.ok(!page.includes("Files with problems"));
    assert.ok(!page.includes("You practise binary search on LeetCode"), "the planner's paragraph retells the table, so it is not drawn");
    assert.equal(practiceNeed(rig), "Please confirm the Practice plan");
  } finally {
    rig.dispose();
  }
  const caps = await practiceRig({ step1: () => goodStep1({ capstones: [capstone()], noCapstones: null }) });
  try {
    caps.planner.setUp("cd");
    await caps.planner.idle();
    const page = opened(caps);
    assert.match(page, /Capstones<span class="plan-count">\(1\)/);
    assert.match(page, /Whole searches/);
    assert.match(page, /Binary search, Two pointers/);
    assert.ok(!page.includes("This course has no capstones"));
  } finally {
    caps.dispose();
  }
});

test("the words of a refine that failed stand in its box again, once, before anything typed since", async () => {
  const { giveBack } = await r.load<typeof import("../src/renderer/courses/RefineArea.tsx")>("src/renderer/courses/RefineArea.tsx");
  const { setLasting, forgetLastingUnder } = await r.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const rig = await practiceRig();
  const fold = "refine/cd/practice";
  const type = (text: string): void => setLasting(`${fold}/text`, text, "");
  try {
    rig.planner.setUp("cd");
    await rig.planner.idle();
    const box = (): string | undefined => /<textarea id="refine-text-cd[^>]*>([^<]*)<\/textarea>/.exec(html(rig))?.[1];
    assert.equal(box(), "");
    giveBack(fold, "Free sites only.");
    assert.equal(box(), "Free sites only.");
    type("");
    giveBack(fold, "Free sites only.");
    assert.equal(box(), "", "words the user has cleared stay cleared");
    type("And paper.");
    giveBack(fold, "No LeetCode.");
    assert.equal(box(), "No LeetCode.\n\nAnd paper.");
  } finally {
    forgetLastingUnder(fold);
    rig.dispose();
  }
});

test("a link in progress belongs to one course and is kept across visits to its form", async () => {
  const { setLasting, forgetLasting } = await r.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const rig = await practiceRig();
  const key = "practice/new-link/cd";
  try {
    const draft = { url: "https://example.org/sets", line: "Free sets only" };
    setLasting(key, draft, { url: "", line: "" });
    const other = r.html(createElement(PracticeCard, { practice: { ...view(rig), subject: "xy" } }));
    assert.doesNotMatch(other, /Free sets only/);
    assert.match(html(rig), /aria-label="A link to add"[^>]*value="https:\/\/example.org\/sets"/);
    assert.match(html(rig), /value="Free sets only"/);
    forgetLasting(key);
    assert.doesNotMatch(html(rig), /Free sets only/);
  } finally {
    forgetLasting(key);
    rig.dispose();
  }
});

test("the Skills table offers recipe changes without a progress choice", async () => {
  const rig = await practiceRig();
  try {
    rig.planner.setUp("cd");
    await rig.planner.idle();
    const practice = view(rig);
    const page = r.html(createElement(PracticeCard, { practice }));
    assert.doesNotMatch(page, /Shared progress|Same as in|Separate progress/);
    assert.match(page, /How Two pointers is practised/);
    assert.match(page, /How Binary search is practised/);
  } finally {
    rig.dispose();
  }
});

test("after the yes the settings hold the links, the switches, the words and the ladders, with Plan it now for a section with none", async () => {
  const ok = await practiceRig();
  try {
    ok.planner.setUp("cd");
    await ok.planner.idle();
    ok.planner.approve("cd");
    startConcept(ok, "cd-02");
    ok.planner.conceptStarted("cd-02");
    await ok.planner.idle();
    ok.f.now.value = new Date(ok.f.now.value.getTime() + 60_000);
    ok.planner.addLink("cd", "https://mine.example/set", "Free problems only");
    const page = opened(ok);
    assert.match(page, /<p>2 skills\.<\/p>/);
    assert.match(page, /The plan was made before these settings changed\./);
    assert.match(page, />Plan Practice again</);
    assert.match(page, /https:\/\/mine\.example\/set/);
    assert.match(page, /value="Free problems only"/);
    assert.match(page, /How do you want to practise this course\?/);
    assert.match(page, /Ways to practise/);
    for (const label of ["Outside sites", "The code box", "Paper with photos", "The microphone"]) assert.ok(page.includes(label), label);
    assert.match(page, /This course has no checking container yet/);
    // The ladders, section by section: the planned one lists its rungs, the other says it is not planned and offers Plan it now.
    assert.match(page, /Rung <\/span>1<\/span><span class="ladder-rung-kind">Plain</);
    assert.match(page, /Rung <\/span>2<\/span><span class="ladder-rung-kind">Varied</);
    assert.match(page, /Not planned yet/);
    assert.match(page, />Plan this section again</);
    assert.match(page, />Plan it now</);
    assert.match(page, /Written by the app: The same idea on a list of names/);
    // A section whose planning failed is named as on the lists, with the same button; a way the app proposed says whose it is.
    const practice = view(ok);
    const troubled = { ...practice, sections: practice.sections.map((s) => (s.entries.some((e) => e.rungs === null) ? { ...s, status: "failed" as const, note: "The planner stopped.", entries: s.entries.map((e) => ({ ...e, recipeProposed: true })) } : s)) };
    setFolds(FOLDS, true);
    const ladders = r.html(createElement(PracticeCard, { practice: troubled }));
    setFolds(FOLDS, false);
    assert.match(ladders, /Planning failed/);
    assert.match(ladders, />Try again</);
    assert.doesNotMatch(ladders, />Plan it now</);
    assert.match(ladders, /You added this concept after the plan, so the app proposed this way to practise it\./);
  } finally {
    ok.dispose();
  }
});

test("in the Practice settings window the part is two cards with no heading of its own, and a plan that waits points to the course's page", async () => {
  const inWindow = (rig: PracticeRig): string => r.html(createElement(PracticeCard, { practice: view(rig), inWindow: true }));
  const rig = await practiceRig();
  try {
    rig.planner.setUp("cd");
    await rig.planner.idle();
    const waiting = inWindow(rig);
    assert.match(waiting, /Please confirm the Practice plan.*>Open<\/button>/);
    assert.ok(!waiting.includes("Yes, set up Practice"), "the yes page is on the course's page, never in the window");
    rig.planner.approve("cd");
    const page = inWindow(rig);
    // The window's title names the part, so it carries no "Practice" heading; the settings and the ladders are a card each.
    assert.equal(page.split('class="settings-window-section"').length - 1, 1);
    assert.match(page, /class="practice-ladders settings-window-section" aria-label="The ladders"><h3>The ladders<\/h3>/);
    assert.match(page, /Ways to practise/);
  } finally {
    rig.dispose();
  }
});
