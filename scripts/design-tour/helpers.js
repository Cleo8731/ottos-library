// Page code the tours of the dummy app share (scripts/design-shots.ts hands it to scripts/capture-screens.ts with --helpers). It runs in
// the app's window before every step, so it may only declare functions (a const would be declared twice). A step's own code runs inside an
// async function, so it may await these.

/** True when the element is on the page and not hidden. */
function shown(el) {
  return !!(el && (el.offsetParent || el.getClientRects().length));
}

/** An element's words without its key chips (the small <kbd> keys beside a button's label), so "Submit" is still "Submit". */
function labelOf(el) {
  const copy = el.cloneNode(true);
  copy.querySelectorAll("kbd").forEach((k) => k.remove());
  return copy.textContent.trim();
}

/**
 * The first visible button, link or tab whose text is exactly the given text, else the first that contains it, else the first whose
 * screen-reader name (aria-label) is the text, for an icon-only button such as the schedule cards' arrows. Throws when there is none.
 */
function findBtn(text, within) {
  const root = within || document;
  const all = [...root.querySelectorAll("button, a, [role=button], [role=tab], summary, label")].filter(shown);
  const el = all.find((e) => labelOf(e) === text) || all.find((e) => labelOf(e).includes(text)) || all.find((e) => e.getAttribute("aria-label") === text);
  if (!el) throw new Error("no button with the text " + text);
  return el;
}

/** Clicks a button by its text, then waits a moment for the window to redraw. */
async function press(text, ms) {
  findBtn(text).click();
  await sleep(ms === undefined ? 700 : ms);
}

/**
 * Opens a place from the side bar by its label (Home, Library, Learn, Review, Practice, Explore, Goals, Theme, Settings). A press on
 * the entry of the page already shown leads to that page's first screen: Practice's lists from a problem, the Library's two sides
 * with the list of courses from a course's page.
 */
async function go(label) {
  const el = [...document.querySelectorAll(".sidebar .nav-item")].find((e) => (e.querySelector('.nav-label')?.textContent ?? e.textContent).trim() === label);
  if (!el) throw new Error("no side bar place " + label);
  el.click();
  await sleep(900);
}

/** The button of a Practice row with the given title, in any of the three columns: an exact title first, else one that starts with it. Null when there is none. */
function rowButton(title) {
  const rows = [...document.querySelectorAll(".practice-row-open")].filter(shown);
  const nameOf = (b) => (b.querySelector(".practice-row-name") || b).textContent.trim();
  return rows.find((b) => nameOf(b) === title) || rows.find((b) => nameOf(b).startsWith(title)) || null;
}

/** The action of a Practice card (the icon at its right edge: try again, plan its ladder, take its lesson) with the given title. */
function cardAct(title) {
  const row = [...document.querySelectorAll(".practice-row")].filter(shown).find((r) => r.querySelector(".practice-row-name").textContent.trim() === title);
  const act = row && row.querySelector(".card-act");
  if (!act) throw new Error("no action on a Practice card called " + title);
  return act;
}

/** Opens a Practice row (an item or a skill) by its title; the Practice page must be open. All three columns are on the page at once. */
async function openRow(title) {
  const row = rowButton(title);
  if (!row) throw new Error("no Practice row called " + title);
  row.click();
  await sleep(1500);
}

/**
 * Opens the Practice settings with the button in the Practice page's head: the Library settings window, on a course's settings.
 * With a course's name, that course is picked in the window's drop-down.
 */
async function openPracticeSettings(course) {
  findBtn("Practice settings").click();
  await sleep(700);
  if (!document.querySelector("dialog.settings-window[open]")) throw new Error("the settings window did not open");
  if (course !== undefined) await pickSettingsCourse(course);
}

/** Picks a course in the drop-down of the Library settings window's Courses tab. */
async function pickSettingsCourse(name) {
  choose("dialog.settings-window[open] .course-pick select", name);
  await sleep(600);
}

/** Opens the Library settings window on its Graph tab. */
async function openGraphSettings() {
  await openPageSettings("Library");
  findBtn("Graph", document.querySelector("dialog.settings-window[open]")).click();
  await sleep(400);
}

/** Opens a page's settings window from the three dots beside it in the side bar (Library, Review). */
async function openPageSettings(label) {
  const dots = document.querySelector(`.sidebar .nav-settings[aria-label="${label} settings"]`);
  if (!dots) throw new Error("no settings dots beside " + label);
  dots.click();
  await sleep(600);
  if (!document.querySelector("dialog.settings-window[open]")) throw new Error("the settings window did not open");
}

/** Closes the open settings window with its X. */
async function closePageSettings() {
  const x = document.querySelector("dialog.settings-window[open] .settings-window-close");
  if (!x) throw new Error("no settings window is open");
  x.click();
  await sleep(400);
}

/** Presses the title strip's Back button: the app shows the place it showed before this one. */
async function historyBack(ms) {
  const b = document.querySelector('.frame-button[aria-label="Back"]');
  if (!b || b.disabled) throw new Error("there is no place to go back to");
  b.click();
  await sleep(ms === undefined ? 900 : ms);
}

/** Shows Practice's lists from an item, a result or a conversation, by a press on Practice's own side bar entry. */
async function backToLists() {
  await go("Practice");
}

/**
 * Joins the items of a match question on the quiz screen: each left item to the right item one row down (the last to the first), by
 * pressing the one and then the other. `count` joins only the first few. Does nothing on a question of another format.
 */
async function joinPairs(count) {
  const side = (name) => [...document.querySelectorAll(`.question-block [data-match-side="${name}"]`)];
  const left = side("left");
  const right = side("right");
  for (let i = 0; i < Math.min(count ?? left.length, left.length); i++) {
    left[i].click();
    await sleep(60);
    right[(i + 1) % right.length].click();
    await sleep(60);
  }
}

/** Sends the window a pointer event at a point, as the mouse would: on `target` when given (a press begins on an element), else on the window. */
function pointerAt(type, x, y, target) {
  (target || window).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 1, isPrimary: true }));
}

/**
 * Presses the mouse on the middle of `from` and moves it, in a few moves, to the middle of `to` shifted by (dx, dy), and leaves the
 * button held down, so the page can be photographed in the middle of a drag. `dropAt` lets go.
 */
async function dragFrom(from, to, dx, dy) {
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const start = { x: a.left + a.width / 2, y: a.top + a.height / 2 };
  const end = { x: b.left + b.width / 2 + (dx || 0), y: b.top + b.height / 2 + (dy || 0) };
  pointerAt("pointerdown", start.x, start.y, from);
  for (let i = 1; i <= 6; i++) {
    pointerAt("pointermove", start.x + ((end.x - start.x) * i) / 6, start.y + ((end.y - start.y) * i) / 6);
    await sleep(60);
  }
  return end;
}

/** Lets go of the mouse at a point (the one `dragFrom` gave back). */
async function dropAt(point) {
  pointerAt("pointerup", point.x, point.y);
  await sleep(400);
}

/** Fills the question on the quiz screen (whatever its format) and presses Submit. */
async function answerQuestion() {
  const q = document.querySelector(".question-block");
  if (!q) throw new Error("no question on the page");
  const radios = [...q.querySelectorAll("input[type=radio]")];
  const checks = [...q.querySelectorAll("input[type=checkbox]")];
  if (radios.length) radios[0].click();
  else if (checks.length) {
    checks[0].click();
    if (checks[1]) checks[1].click();
  }
  await joinPairs();
  await sleep(300);
  const submit = [...q.querySelectorAll("button")].find((b) => labelOf(b) === "Submit");
  if (!submit || submit.disabled) throw new Error("Submit is not ready");
  submit.click();
  await sleep(900);
}

/** Scrolls the page's long scrolling area to a place: a number (pixels) or "end". */
function scrollPage(to) {
  let best = null;
  let extra = 40;
  // The window's own page counts too (the first-run page scrolls as a whole), as in capture-screens.ts.
  for (const e of [document.scrollingElement, ...document.querySelectorAll("*")]) {
    if (!e || e.clientHeight < 300 || e.clientWidth < 500) continue;
    if (e !== document.scrollingElement && !/(auto|scroll)/.test(getComputedStyle(e).overflowY)) continue;
    if (e.scrollHeight - e.clientHeight > extra) {
      best = e;
      extra = e.scrollHeight - e.clientHeight;
    }
  }
  if (best) best.scrollTo(0, to === "end" ? best.scrollHeight : to);
}

/** Scrolls an element to the middle of the window. */
function toMiddle(el) {
  if (!el) throw new Error("nothing to scroll to");
  el.scrollIntoView({ block: "center" });
  return el;
}

/** The heading (h1 to h4) or label whose text starts with the given text. */
function heading(text) {
  const el = [...document.querySelectorAll("h1, h2, h3, h4, .label, summary")].find((h) => h.textContent.trim().startsWith(text));
  if (!el) throw new Error("no heading " + text);
  return el;
}

/** Opens a closed fold (a details element) whose summary starts with the text; leaves an open one open. */
async function openFold(text) {
  const s = [...document.querySelectorAll("summary")].find((x) => x.textContent.trim().startsWith(text));
  if (!s) throw new Error("no fold " + text);
  if (!s.parentElement.open) s.click();
  await sleep(400);
  return s.parentElement;
}

/** Types into the n-th textarea or text box inside an area (a selector), by its placeholder or label text. */
function fill(selector, text) {
  const el = document.querySelector(selector);
  if (!el) throw new Error("no field " + selector);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return el;
}

/** Sets a select element's value (the option's value or its text) and tells React. */
function choose(selector, value) {
  const el = document.querySelector(selector);
  if (!el) throw new Error("no select " + selector);
  const option = [...el.options].find((o) => o.value === value || o.textContent.trim() === value);
  if (!option) throw new Error("no option " + value + " in " + selector);
  el.value = option.value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Clicks a checkbox or a radio inside the label whose text contains the text. */
function tick(text) {
  const label = [...document.querySelectorAll("label")].filter(shown).find((l) => l.textContent.includes(text));
  if (!label) throw new Error("no label with the text " + text);
  const input = label.querySelector("input");
  (input || label).click();
  return label;
}

/**
 * Answers the first question of a lesson or re-teach that is still open: it picks the first option (or the first two boxes) and presses
 * Check; with how = "idk" it presses "I don't know" instead. Returns false when no question is open.
 */
async function checkQuestion(how) {
  const q = document.querySelector(".question-block.open");
  if (!q) return false;
  if (how === "idk") {
    [...q.querySelectorAll("button")].find((b) => labelOf(b) === "I don't know").click();
  } else {
    const radios = [...q.querySelectorAll("input[type=radio]")];
    const checks = [...q.querySelectorAll("input[type=checkbox]")];
    if (radios.length) radios[how === "wrong" ? radios.length - 1 : 0].click();
    else if (checks.length) {
      checks[0].click();
      if (checks[1]) checks[1].click();
    }
    await sleep(300);
    const check = [...q.querySelectorAll("button")].find((b) => labelOf(b) === "Check");
    if (check && !check.disabled) check.click();
  }
  await sleep(700);
  return true;
}

/** Answers every open question of the lesson or re-teach on the page (the first option each), so the Next or Finish button appears. */
async function checkAllQuestions() {
  for (let i = 0; i < 12; i++) if (!(await checkQuestion())) break;
}

/** Opens a fold (the app's own chevron button) whose words contain the text, and brings it to the top of the window. A fold in a group brings itself into view (a 200 ms glide), so it is left where the app put it. */
async function openFoldBtn(text) {
  const b = [...document.querySelectorAll(".fold-button")].find((x) => x.textContent.includes(text));
  if (!b) throw new Error("no fold button with " + text);
  const wasOpen = b.getAttribute("aria-expanded") === "true";
  if (!wasOpen) b.click();
  await sleep(500);
  // A fold in a group glides itself to the top when opened; any other fold is put there here.
  if (wasOpen || b.closest(".fold")?.dataset.foldGroup === undefined) b.scrollIntoView({ block: "start" });
  return b;
}

/** Closes a fold (the app's own chevron button) whose words contain the text. */
async function closeFoldBtn(text) {
  const b = [...document.querySelectorAll(".fold-button")].find((x) => x.textContent.includes(text));
  if (b && b.getAttribute("aria-expanded") === "true") b.click();
  await sleep(300);
}

/** Shows a tab of a course plan's yes page: the one whose name starts with the text. */
async function planTab(text) {
  const t = [...document.querySelectorAll(".plan-tab")].find((x) => x.textContent.trim().startsWith(text));
  if (!t) throw new Error("the plan has no tab called " + text);
  t.click();
  await sleep(500);
}

/**
 * Scrolls a course plan's yes page to its end and checks what must stay in view there: the tabs are never above the top of the
 * page's scrolling part, the table's head is never above the tabs, and the Yes button's row is at the bottom. Where the page is
 * long enough for the tabs to reach the top, they and the head are checked to be exactly there.
 */
async function planScrolledToEnd() {
  const page = document.querySelector(".library-body");
  const bar = document.querySelector(".plan-tabs-bar");
  page.scrollTop = 0;
  await sleep(200);
  const reach = bar.getBoundingClientRect().top - page.getBoundingClientRect().top;
  page.scrollTop = page.scrollHeight;
  await sleep(500);
  const view = page.getBoundingClientRect();
  const tabs = bar.getBoundingClientRect();
  const head = document.querySelector(".plan-panel:not([hidden]) thead th")?.getBoundingClientRect();
  const end = document.querySelector(".plan-end").getBoundingClientRect();
  if (tabs.top < view.top - 1) throw new Error("the tabs have scrolled out of view");
  if (head && head.top < tabs.bottom - 2) throw new Error("the table's head is under the tabs");
  if (Math.abs(end.bottom - view.bottom) > 1) throw new Error("the Yes button's row is not at the bottom of the page");
  if (page.scrollTop >= reach) {
    if (Math.abs(tabs.top - view.top) > 1) throw new Error("the tabs are not at the top of the page");
    if (head && Math.abs(head.top - tabs.bottom) > 2) throw new Error("the table's head is not right under the tabs");
  }
}

/** Dismisses a failed refine on a plan, if one is showing. */
async function dismissRefine() {
  const failed = document.querySelector(".refine-area > .failed");
  if (!failed) return;
  [...failed.querySelectorAll("button")].find((b) => b.textContent.trim() === "Dismiss").click();
  await sleep(500);
}

/** Chooses a Show filter of the Library's search (Written notes, Not written yet, Both), opening the Filters panel if it is closed. */
async function searchFilter(text) {
  const visible = () => [...document.querySelectorAll("label")].filter(shown).some((l) => l.textContent.includes(text));
  if (!visible()) {
    findBtn("Filters").click();
    await sleep(400);
  }
  tick(text);
  await sleep(1000);
}

// ---- The Library: the courses' side, a course's pages, the search's results ----

/** The name of the course the Library's courses' side shows on a page of its own; null while it shows the list of courses. */
function libCourseOpen() {
  return document.querySelector(".lib-course-title .name")?.textContent.trim() ?? null;
}

/** The courses' side while it shows the named course's page (its name, its banners, its sections). A step opens the course first (openCourse). */
function libCourse(name) {
  if (libCourseOpen() !== name) throw new Error("the Library does not show the course " + name + "; open it first (openCourse)");
  return document.querySelector(".lib-courses");
}

/** Shows the list of courses on the courses' side: from a course's page, a press on the Library's own side bar entry leads to it. */
async function courseList() {
  if (libCourseOpen() !== null) await go("Library");
}

/**
 * Opens a course's page on the courses' side by a press on its line in the list of courses: the left side then shows that course
 * alone (what waits for the user, then its sections), and the graph glides to it. A course that already shows stays as it is.
 */
async function openCourse(name) {
  if (libCourseOpen() === name) return;
  await courseList();
  const line = [...document.querySelectorAll(".lib-course-line")].find((b) => b.querySelector(".name")?.textContent.trim() === name);
  if (!line) throw new Error("no course called " + name + " in the Library");
  line.click();
  await sleep(900);
}

/** Leaves a course's page for the list of courses. */
async function closeCourse(name) {
  if (libCourseOpen() === name) await courseList();
  await sleep(300);
}

/** Opens a section of a course by its title (the graph glides to it), opening the course's page first; leaves an open one open. */
async function openSection(course, title) {
  await openCourse(course);
  const b = [...libCourse(course).querySelectorAll(".lib-section-row .tree-row-button")].find((x) => x.querySelector(".name")?.textContent.trim() === title);
  if (!b) throw new Error(course + " has no section called " + title);
  if (b.getAttribute("aria-expanded") !== "true") b.click();
  await sleep(900);
}

/** Presses a note's row on the courses' side by its title: the first press marks the note on both sides, a second opens it. */
async function pressNote(title) {
  const b = [...document.querySelectorAll(".lib-note-row .tree-row-button")].find((x) => x.textContent.trim() === title);
  if (!b) throw new Error("no note row called " + title);
  b.click();
  await sleep(900);
}

/**
 * Presses the button of the banner on a course's page whose words contain the text (an ask, an offer, or See why after something
 * that went wrong): the page that answers it opens across the Library. The course's page is opened first.
 */
async function openWaiting(course, text) {
  await openCourse(course);
  const banner = [...libCourse(course).querySelectorAll(".lib-banners .banner")].find((b) => b.textContent.includes(text));
  if (!banner) throw new Error(course + " has nothing waiting with the words " + text);
  // A failure's banner has the button that tries again before the one that opens the page.
  const buttons = [...banner.querySelectorAll("button")];
  (buttons.find((b) => ["See why", "Open"].includes(b.textContent.trim())) ?? buttons[0]).click();
  await sleep(1000);
}

/** Picks an entry of a course's three-dots menu (Course settings, Refine the plan), on the course's page. */
async function courseMenu(course, item) {
  await openCourse(course);
  const dots = libCourse(course).querySelector(".lib-dots");
  if (!dots) throw new Error(course + " has no three dots");
  dots.click();
  await sleep(300);
  const entry = [...libCourse(course).querySelectorAll(".lib-menu button")].find((b) => b.textContent.trim() === item);
  if (!entry) throw new Error("no menu entry " + item);
  entry.click();
  await sleep(900);
}

/**
 * Shows the Library's two sides from wherever the app is: it closes an open settings window, opens the Library, and, when a page
 * fills it (a note, a course's page, Create new course), presses the Library's side bar entry again, which leads to the two sides.
 */
async function librarySides() {
  if (document.querySelector("dialog.settings-window[open]")) await closePageSettings();
  if (!document.querySelector(".library-panel")) await go("Library");
  if (document.querySelector(".library-body.lib-page, .library-body.reading")) await go("Library");
}

/** Goes back from what fills the Library (a note, a course's page, Create new course) to the two sides it was opened from. */
async function backToLibrary() {
  await historyBack();
}

/**
 * A result of the Library's search: the one whose note has this id, else the first whose words contain the text, else (with no
 * text) the first. Throws when there is none.
 */
function searchHit(text) {
  const rows = [...document.querySelectorAll(".search-hit-row")];
  const row = text === undefined ? rows[0] : rows.find((r) => r.dataset.note === text) || rows.find((r) => r.textContent.includes(text));
  if (!row) throw new Error("no search result" + (text === undefined ? "" : " for " + text));
  return row;
}

/** Opens a search result's note at once, with the first of its two small buttons. */
async function openHit(text) {
  searchHit(text).querySelector(".search-hit-buttons button").click();
  await sleep(1500);
}
