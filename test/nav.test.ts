// The list of places behind the title strip's Back and Forward buttons (src/renderer/nav.ts), and the side bar's collapse
// (src/renderer/sidebar-store.ts). The list is tried the way the app drives it: a press is counted (noteGesture), then the side
// bar opens a page (openView) or a page says where it is (reportAt).
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { finishReviewPlace, showReview, goBack, goForward, isReturn, keepScroll, leavePlace, navPlaces, navState, noteGesture, openView, placeIsOver, reportAt, resetNav, scrollOf, stepInPlace, wantedPlace } from "../src/renderer/nav.ts";
import { loadSidebar, setSidebarCollapsed } from "../src/renderer/sidebar-store.ts";
import type { View } from "../src/shared/api.ts";

/** One press on a side bar entry. */
function press(view: View): void {
  noteGesture();
  openView(view, "return");
}

/** One press inside a page that leads to another place of it. */
function inPage(view: View, at: string): void {
  noteGesture();
  reportAt(view, at);
}

/** The places kept, as "view" or "view:at", with the one shown in brackets. */
function list(): string[] {
  const { entries, index } = navPlaces();
  return entries.map((p, i) => {
    const words = p.at === "" ? p.view : `${p.view}:${p.at}`;
    return i === index ? `[${words}]` : words;
  });
}

beforeEach(resetNav);

test("the app opens on Home with nowhere to go back or forward to", () => {
  assert.deepEqual(navState(), { view: "home", canBack: false, canForward: false });
  assert.deepEqual(list(), ["[home]"]);
});

test("each press on a side bar entry adds a place, and Back and Forward move through them", () => {
  press("library");
  press("practice");
  assert.deepEqual(list(), ["home", "library", "[practice]"]);
  assert.deepEqual(navState(), { view: "practice", canBack: true, canForward: false });
  noteGesture();
  goBack();
  assert.deepEqual(navState(), { view: "library", canBack: true, canForward: true });
  assert.deepEqual(wantedPlace(), { view: "library", at: "", ticket: 1 }, "the page is asked to show the place");
  noteGesture();
  goBack();
  assert.deepEqual(navState(), { view: "home", canBack: false, canForward: true });
  goBack();
  assert.deepEqual(list(), ["[home]", "library", "practice"], "Back at the first place does nothing");
  noteGesture();
  goForward();
  noteGesture();
  goForward();
  goForward();
  assert.deepEqual(list(), ["home", "library", "[practice]"], "Forward at the last place does nothing");
});

test("steps through a course's notes take one entry, so one Back leaves them all, and they drop the places ahead", () => {
  press("library");
  inPage("library", "course");
  inPage("library", "note-1");
  const step = (at: string): void => {
    noteGesture();
    stepInPlace();
    reportAt("library", at);
  };
  step("note-2");
  step("note-3");
  assert.deepEqual(list(), ["home", "library", "library:course", "[library:note-3]"]);
  noteGesture();
  goBack();
  assert.deepEqual(list(), ["home", "library", "[library:course]", "library:note-3"], "Back lands where the run began");
  noteGesture();
  goForward();
  // A link in the note opens another note as a place of its own; after Back, a step leaves that link's place behind.
  inPage("library", "linked");
  noteGesture();
  goBack();
  step("note-4");
  assert.deepEqual(list(), ["home", "library", "library:course", "[library:note-4]"]);
  assert.equal(navState().canForward, false);
  // A press that is not a step adds a place as before.
  inPage("library", "other");
  assert.deepEqual(list(), ["home", "library", "library:course", "library:note-4", "[library:other]"]);
});

test("a place inside a page is a step of its own", () => {
  press("library");
  inPage("library", "course:cd");
  inPage("library", "materials:cd");
  assert.deepEqual(list(), ["home", "library", "library:course:cd", "[library:materials:cd]"]);
  noteGesture();
  goBack();
  assert.deepEqual(wantedPlace(), { view: "library", at: "course:cd", ticket: 1 });
  assert.deepEqual(navState(), { view: "library", canBack: true, canForward: true });
});

test("the pages one press passes through are not places: Home's Start opens Learn and then the lesson, and Back leads to Home", () => {
  noteGesture();
  openView("learn", "target");
  reportAt("learn", "");
  reportAt("learn", "lesson:7");
  assert.deepEqual(list(), ["home", "[learn:lesson:7]"]);
  noteGesture();
  goBack();
  assert.equal(navState().view, "home");
});

test("going somewhere new after Back drops the places that were ahead", () => {
  press("library");
  press("learn");
  noteGesture();
  goBack();
  press("practice");
  assert.deepEqual(list(), ["home", "library", "[practice]"]);
  assert.equal(navState().canForward, false);
  assert.equal(wantedPlace(), null, "nothing is asked of a page the user went to by themself");
});

test("a place that is over gives its entry to the place the user goes to next", () => {
  press("learn");
  inPage("learn", "lesson:7");
  placeIsOver();
  inPage("learn", "");
  assert.deepEqual(list(), ["home", "[learn]"], "the finished lesson is gone, and no step leads from the list to the list");
  // Said again as false, a place is kept: a problem's result that the user leaves and comes back to.
  inPage("learn", "lesson:8");
  placeIsOver();
  placeIsOver(false);
  press("home");
  assert.deepEqual(list(), ["home", "learn", "learn:lesson:8", "[home]"]);
});

test("a place whose work has started is left for the one before it, and nothing leads to it again", () => {
  press("library");
  inPage("library", "course");
  inPage("library", "files");
  noteGesture();
  assert.deepEqual(leavePlace("course"), { view: "library", at: "course" });
  assert.deepEqual(list(), ["home", "library", "[library:course]"], "Forward does not lead back to it either");
  assert.deepEqual(wantedPlace(), { view: "library", at: "course", ticket: 1 });

  // Home's banner opened the page: the user is back on Home, and the Library opens on the course the next time, not on the page left.
  resetNav();
  noteGesture();
  openView("library", "target");
  reportAt("library", "files");
  assert.deepEqual(list(), ["home", "[library:files]"]);
  noteGesture();
  assert.deepEqual(leavePlace("course"), { view: "home", at: "" });
  assert.deepEqual(list(), ["[home]"]);
  press("library");
  assert.deepEqual(wantedPlace(), { view: "library", at: "course", ticket: 2 });

  resetNav();
  assert.equal(leavePlace(""), null, "with no place before it nothing moves");
  assert.deepEqual(list(), ["[home]"]);
});

test("leaving a place that stood between two visits of one page keeps one of them", () => {
  press("library");
  inPage("library", "files");
  inPage("library", "");
  noteGesture();
  goBack();
  noteGesture();
  leavePlace("");
  assert.deepEqual(list(), ["home", "[library]"]);
});

test("a place that can no longer be shown gives its entry to what the page shows instead", () => {
  press("practice");
  inPage("practice", "item:7");
  press("home");
  noteGesture();
  goBack();
  assert.deepEqual(wantedPlace(), { view: "practice", at: "item:7", ticket: 1 });
  // The page could not open the problem and shows its lists.
  reportAt("practice", "", true);
  assert.deepEqual(list(), ["home", "[practice]", "home"]);
  assert.deepEqual(navState(), { view: "practice", canBack: true, canForward: true });
});

test("a side bar entry opens its page where it last was, and a press on the entry of the page shown leads to its first screen", () => {
  press("library");
  inPage("library", "course:cd");
  press("home");
  press("library");
  assert.deepEqual(list(), ["home", "library", "library:course:cd", "home", "[library:course:cd]"]);
  assert.deepEqual(wantedPlace(), { view: "library", at: "course:cd", ticket: 1 }, "the page is asked to show its last screen again");
  press("library");
  assert.deepEqual(list(), ["home", "library", "library:course:cd", "home", "library:course:cd", "[library]"]);
  assert.deepEqual(wantedPlace(), { view: "library", at: "", ticket: 2 }, "the page is asked for its first screen");
  press("library");
  assert.equal(navPlaces().entries.length, 6, "a press on the entry of a page at its first screen changes nothing");
});

test("a button that chose what a page shows asks nothing of it, and brings back no place", () => {
  press("learn");
  inPage("learn", "lesson:7");
  keepScroll("lesson/7", { top: 400 });
  press("home");
  noteGesture();
  openView("learn", "target");
  assert.equal(wantedPlace(), null, "Home's Start opens the lesson it chose, not the one left");
  assert.equal(isReturn(), false);
  assert.equal(scrollOf("lesson/7"), undefined);
});

test("a button that opens something in the page already shown stays on it: the page shows what was chosen", () => {
  press("library");
  inPage("library", "materials:cd");
  noteGesture();
  openView("library", "target");
  reportAt("library", "note:trees");
  assert.deepEqual(list(), ["home", "library", "library:materials:cd", "[library:note:trees]"]);
  assert.equal(wantedPlace(), null, "the page is not asked for its first screen");
});

test("each visit keeps where its boxes were scrolled to, so Back and Forward lead to the same passage of each", () => {
  press("library");
  inPage("library", "note:trees");
  keepScroll("note/trees", { top: 900, anchor: "example#2", offset: 30 });
  inPage("library", "note:recursion");
  assert.equal(isReturn(), false, "a note opened by the user starts at its top");
  assert.equal(scrollOf("note/trees"), undefined);
  keepScroll("note/recursion", { top: 300 });
  inPage("library", "note:trees");
  keepScroll("note/trees", { top: 100 });
  noteGesture();
  goBack();
  assert.equal(isReturn(), true);
  assert.deepEqual(scrollOf("note/recursion"), { top: 300 });
  noteGesture();
  goBack();
  assert.deepEqual(scrollOf("note/trees"), { top: 900, anchor: "example#2", offset: 30 }, "the first visit's place");
  noteGesture();
  goForward();
  noteGesture();
  goForward();
  assert.deepEqual(scrollOf("note/trees"), { top: 100 }, "the second visit's place");
  noteGesture();
  assert.equal(isReturn(), false, "a press after the move is the user's own");
  assert.equal(navPlaces().entries.length, 5, "scrolling adds no place");
});

test("a side bar press that returns to a page brings back its boxes' places, and scrolling then leaves the older visit's alone", () => {
  press("learn");
  inPage("learn", "lesson:7");
  keepScroll("lesson/7", { top: 1200 });
  press("library");
  press("learn");
  assert.equal(isReturn(), true);
  assert.deepEqual(scrollOf("lesson/7"), { top: 1200 });
  // What Learn shows while the lesson opens again takes the entry, which keeps the lesson's place.
  reportAt("learn", "");
  reportAt("learn", "lesson:7");
  assert.deepEqual(scrollOf("lesson/7"), { top: 1200 });
  keepScroll("lesson/7", { top: 50 });
  noteGesture();
  goBack();
  noteGesture();
  goBack();
  assert.deepEqual(scrollOf("lesson/7"), { top: 1200 }, "the first visit keeps its own place");
});

test("a page come back to by Back that shows its first screen on the way keeps the visit's places", () => {
  press("practice");
  inPage("practice", "item:7");
  keepScroll("practice/item/7", { top: 80 });
  press("home");
  noteGesture();
  goBack();
  // Practice opens at its lists before the problem is read again, which says the same as the entry before.
  reportAt("practice", "");
  reportAt("practice", "item:7");
  assert.deepEqual(scrollOf("practice/item/7"), { top: 80 });
});

test("a page not visited yet is not asked to show anything when its side bar entry is pressed", () => {
  press("practice");
  assert.equal(wantedPlace(), null);
  assert.equal(isReturn(), false);
});

test("a page that is not shown does not move the list", () => {
  press("library");
  reportAt("practice", "item:3");
  assert.deepEqual(list(), ["home", "[library]"]);
});

// ---- The side bar's collapse ---------------------------------------------------------------------------

// The store only needs a window with a local storage and a document with a root element; these stand in for them.
const g = globalThis as unknown as { window?: unknown; document?: unknown };
let stored: Map<string, string>;
let root: { dataset: Record<string, string> };

beforeEach(() => {
  stored = new Map();
  root = { dataset: {} };
  g.window = { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) } };
  g.document = { documentElement: root };
});
afterEach(() => {
  delete g.window;
  delete g.document;
});

test("the side bar starts expanded, and collapsing it is set on the page's root and remembered for the next start", () => {
  loadSidebar();
  assert.equal(root.dataset["sidebar"], "open");
  setSidebarCollapsed(true);
  assert.equal(root.dataset["sidebar"], "collapsed");
  assert.equal(stored.get("otto.sidebar"), "collapsed");
  root.dataset = {};
  loadSidebar();
  assert.equal(root.dataset["sidebar"], "collapsed", "the next start draws it collapsed before anything else");
  setSidebarCollapsed(false);
  assert.equal(root.dataset["sidebar"], "open");
  assert.equal(stored.get("otto.sidebar"), "open");
});

test("a storage that refuses does not stop the collapse: it lasts for this window only", () => {
  g.window = {
    localStorage: {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    },
  };
  loadSidebar();
  assert.equal(root.dataset["sidebar"], "open");
  setSidebarCollapsed(true);
  assert.equal(root.dataset["sidebar"], "collapsed");
});

test("Review always opens on the day, Forward resumes by id and a finish retires every visit to that sitting", () => {
  press("review");
  noteGesture();
  showReview(45);
  noteGesture();
  goBack();
  assert.deepEqual(list(), ["home", "[review]", "review:45"]);
  noteGesture();
  goForward();
  assert.equal(wantedPlace()?.at, "45");
  press("home");
  press("review");
  assert.equal(list().at(-1), "[review]");
  noteGesture();
  showReview(45);
  press("review");
  assert.equal(list().at(-1), "[review]");
  noteGesture();
  showReview(45);
  noteGesture();
  finishReviewPlace(45);
  assert.equal(list().at(-1), "[review:end/45]");
  assert.ok(!list().includes("review:45"));
  noteGesture();
  showReview();
  assert.equal(list().at(-1), "[review]");
  assert.ok(!list().includes("review:end/45"));
});

test("Back leaves a result behind, even after a direct resume from Home", () => {
  noteGesture();
  showReview(15);
  noteGesture();
  finishReviewPlace(15);
  noteGesture();
  goBack();
  assert.deepEqual(list(), ["[home]"]);
});
