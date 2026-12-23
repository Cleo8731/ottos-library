// Screenshots of the app's screens, for design work. It starts the built app (run
// `npm run build` first) on a study folder named in OTTO_STUDY_DIR, drives the window
// through the Chrome DevTools Protocol (the debugging connection Electron offers), and
// saves one PNG per step into the output folder.
//
//   OTTO_NO_CALLS=1 OTTO_STUDY_DIR=C:\temp\otto-dev OTTO_BACKUP_DIR=C:\temp\otto-dev-backups \
//     node scripts/capture-screens.ts <out-dir> [steps.json] [--width 1280 --height 800] [--zoom 3] [--dark] [--look workbench|reading-room]
//       [--size small|default|large]
//
// Without a steps file it takes the default tour below. A steps file is a JSON list of
// { "name": "home", "js": "<code run in the page first>", "wait": 1500 }; the code may
// use the helpers clickText(text) and typeInto(selector, text); "hover" is code that gives an element to
// put the pointer over. Each step's PNG is
// <out-dir>/<name>.png. A step may also have "expect" (text the page must show after the step, else the step is reported as a problem),
// "scrollAll" (the page's long scrolling area is also shot page by page, as <name>-scroll-2.png and so on) and "press" (a key pressed first,
// such as Escape), "setFiles" (files given to a file input) and "about" (a line for the index). "--helpers <file>" adds the page code in that
// file to the helpers every step can use. A shot that is byte for byte the same as an earlier shot of the tour is reported as a problem ("looks the same as ...") unless the step has "same": true. A step's code runs inside an async function, so it may use await. "--report <file>" saves the steps that threw, found nothing or drew nothing as JSON.
// It needs OTTO_STUDY_DIR so it never opens the real study folder, and OTTO_NO_CALLS=1 so the app it
// starts can never make a model call on the user's subscription (src/core/calls/no-calls.ts).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { SHOTS_ENV } from "../src/main/shots-mode.ts";
import { callsSwitchedOff, NO_CALLS_ENV } from "../src/core/calls/no-calls.ts";
import { STUDY_DIR_ENV } from "../src/core/study-folder.ts";
import { FIND_NESTED_FOLDS, FIND_SIDEWAYS, roleOf, styleInWords, type Look } from "./design-rules-check.ts";
import { MEASURE_TEXT, type StepText, type TextUse } from "./text-styles.ts";

interface Step {
  name: string;
  js?: string;
  wait?: number;
  /** A CSS selector: the PNG is a close-up of that element (magnified by --zoom, 3 unless given) instead of the whole window. */
  clip?: string;
  /** Page code that gives an element: it is scrolled to the middle and the pointer is moved over it, so hover states (a pop-up) show. */
  hover?: string;
  /** Text (or a list of texts) the page must contain after the step; a missing text is reported as a problem, so a step that photographed the wrong screen is found. */
  expect?: string | string[];
  /**
   * The page's own long scrolling area is shot again after each page-down, as <name>-scroll-2.png, <name>-scroll-3.png and so on. It starts from the top
   * of the page; "here" starts from where the step's code left the page (for an opened fold in the middle of a long page), and the shots go down from there.
   */
  scrollAll?: boolean | "here";
  /** A key pressed before the step's code runs (for example "Escape"). */
  press?: string;
  /** Files given to a file input after the step's code runs: the input's CSS selector and the files' full paths (the window's own file chooser cannot be driven, so the input is filled through the debugging connection). */
  setFiles?: { selector: string; files: string[] };
  /** True when this step's shot is expected to look the same as an earlier shot of the tour (for example Home visited again); otherwise a shot that looks the same as an earlier one is reported as a problem, since the step probably did not change the screen. */
  same?: boolean;
  /** Page code that gives a point {x, y} in the window: a real mouse press and release go there, through the debugging connection, after the step's own code. */
  click?: string;
  /**
   * Strokes drawn with a real mouse (press, moves, release) on the first element that matches the selector, after the step's own code:
   * each stroke a list of [x, y] points as fractions of the element's box (0 to 1), so a tour can write on a Practice item's handwriting pad.
   * "box", when given, is page code that takes the element and gives the box the fractions are of instead ({ x, y, width, height } in the
   * window's pixels): the pad's page, which is drawn inside the canvas rather than being an element of its own.
   */
  draw?: { selector: string; box?: string; strokes: [number, number][][] };
  /** One plain line on what the PNG shows; the index of the screenshots (scripts/design-shots.ts) uses it. */
  about?: string;
  /** The shot is of the app's other window, a pop-out such as the Library note window, in place of the main one. */
  otherWindow?: boolean;
}

const DEFAULT_TOUR: Step[] = [
  { name: "home", wait: 1500 },
  { name: "library-graph", js: `clickText("Library")`, wait: 3000 },
  { name: "library-search", js: `typeInto(".search-input", "a")`, wait: 1200 },
  { name: "library-note", js: `document.querySelector(".search-hit-buttons button")?.click()`, wait: 1500 },
  { name: "learn-list", js: `clickText("Learn")`, wait: 1500 },
  // The lesson page needs a lesson in the folder: `node scripts/seed-lesson.ts` writes one and answers its first question.
  { name: "lesson-page", js: `clickText("Continue")`, wait: 2000 },
  { name: "lesson-page-scrolled", js: `document.querySelector(".lesson-page")?.scrollTo(0, 650)`, wait: 1000 },
  // Settings, whose LLM tab has the switch for the line that names the model that wrote a text.
  { name: "settings", js: `clickText("Settings")`, wait: 1200 },
  { name: "settings-reading", js: `document.querySelector(".settings-toggle")?.scrollIntoView({ block: "start" })`, wait: 800 },
];

// Clicks the first button or link whose text is exactly the given text, else the first that
// contains it; typeInto sets an input's value the way React notices.
const BASE_HELPERS = `
  // A button's words leave out its key chip (the small <kbd> beside the label), so "Submit" is still "Submit".
  function labelOf(el) {
    const copy = el.cloneNode(true);
    copy.querySelectorAll("kbd").forEach((k) => k.remove());
    return copy.textContent.trim();
  }
  function clickText(text) {
    const all = [...document.querySelectorAll("button, a, [role=button]")];
    const el = all.find((e) => labelOf(e) === text) ?? all.find((e) => labelOf(e).includes(text));
    if (!el) throw new Error("nothing to click with the text " + text);
    el.click();
  }
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  /** Waits until a selector matches (or a function gives something), up to ms; throws when it never does. */
  async function waitFor(what, ms = 8000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const found = typeof what === "function" ? what() : document.querySelector(what);
      if (found) return found;
      await sleep(150);
    }
    throw new Error("waited for " + (typeof what === "function" ? what.toString() : what) + " and it never came");
  }
  /** Waits until the page shows the text. */
  function waitForText(text, ms = 8000) { return waitFor(() => document.body.innerText.toLowerCase().includes(text.toLowerCase()) || null, ms); }
  /** Clicks the first element matching the selector whose text contains the given text (or any when none is given). */
  function clickSel(selector, text) {
    const el = [...document.querySelectorAll(selector)].find((e) => text === undefined || e.textContent.includes(text));
    if (!el) throw new Error("nothing matches " + selector + (text === undefined ? "" : " with the text " + text));
    el.click();
    return el;
  }
  /** Types into the first field matching the selector (an input or a textarea), the way React notices. */
  function typeInto(selector, text) {
    const el = document.querySelector(selector);
    if (!el) throw new Error("no element " + selector);
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
    el.focus();
    set.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
`;

// Page code a tour adds to the helpers: --helpers <file>.
const helpersFlag = process.argv.indexOf("--helpers");
const HELPERS = BASE_HELPERS + (helpersFlag >= 0 ? `\n${readFileSync(process.argv[helpersFlag + 1] as string, "utf8")}\n` : "");

if ((process.env[STUDY_DIR_ENV] ?? "").trim() === "" || (process.env["OTTO_BACKUP_DIR"] ?? "").trim() === "") {
  console.error(`Set ${STUDY_DIR_ENV} and OTTO_BACKUP_DIR to temporary folders. This script never opens the real study folder.`);
  process.exit(1);
}
// OTTO_CALLS_ON=1 is the one way past this: design-shots.ts sets it only for a folder whose calls are "on" (design-folders.ts), a folder
// whose app starts no model work and whose tour presses nothing that calls a model.
if (!callsSwitchedOff() && process.env["OTTO_CALLS_ON"] !== "1") {
  console.error(`Set ${NO_CALLS_ENV}=1 (or hang, which leaves every model call waiting so loading states show). A copy of the app started here must not be able to make a model call on your subscription.`);
  process.exit(1);
}
const args = process.argv.slice(2);
const flag = (name: string, fallback: number): number => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && (args[i - 1] === "--width" || args[i - 1] === "--height" || args[i - 1] === "--zoom" || args[i - 1] === "--report" || args[i - 1] === "--helpers" || args[i - 1] === "--look" || args[i - 1] === "--size")));
const outDir = positional[0];
if (outDir === undefined) {
  console.error("Name the output folder: node scripts/capture-screens.ts <out-dir> [steps.json]");
  process.exit(1);
}
const outFolder: string = outDir;
const steps: Step[] = positional[1] === undefined ? DEFAULT_TOUR : (JSON.parse(readFileSync(positional[1], "utf8")) as Step[]);
const dark = args.includes("--dark");
/** The theme the window wears (the Theme place); without it the window wears Reading Room. Glass Workbench is set aside (src/renderer/theme-prefs.ts), so asking for it changes nothing until it is offered again. */
const look = args.includes("--look") ? args[args.indexOf("--look") + 1] : undefined;
/** The app's size, as Theme sets it: "large" with --width 1000 --height 640 is the least room a page ever has. Without it the size stays as the window's data folder holds it. */
const size = args.includes("--size") ? args[args.indexOf("--size") + 1] : undefined;
/** The theme whose set of text styles the pages are checked against: the one asked for, or the default a new folder starts on. */
const checkedLook: Look = "reading-room";
const width = flag("--width", 1280);
const height = flag("--height", 800);
const zoom = flag("--zoom", 3);
mkdirSync(outDir, { recursive: true });

// OTTO_CDP_PORT picks another debugging port, and OTTO_USER_DATA_DIR gives this run its own
// Electron data folder, so it never clashes with an app the user has open.
const PORT = Number(process.env["OTTO_CDP_PORT"] ?? 9333);
const userData = process.env["OTTO_USER_DATA_DIR"];
// OTTO_APP_EXE starts a packed copy of the app (dist/win-unpacked) instead of the built one in out/, to check what the installer ships.
const packedExe = process.env["OTTO_APP_EXE"];
const program = packedExe ?? (createRequire(import.meta.url)("electron") as unknown as string);
const app = spawn(program, [...(packedExe === undefined ? ["."] : []), `--remote-debugging-port=${PORT}`, ...(userData === undefined ? [] : [`--user-data-dir=${userData}`])], { stdio: "ignore", env: { ...process.env, [SHOTS_ENV]: "1" } });

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The app window's DevTools connection, once the page is up. */
async function pageSocket(): Promise<string> {
  for (let i = 0; i < 60; i++) {
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
      const page = targets.find((t) => t.type === "page");
      if (page !== undefined) return page.webSocketDebuggerUrl;
    } catch {
      // The app is still starting.
    }
    await sleep(500);
  }
  throw new Error("the app window did not open");
}

const socketUrl = await pageSocket();
const ws = new WebSocket(socketUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let nextId = 1;
const pending = new Map<number, (msg: { result?: unknown; error?: { message: string } }) => void>();
ws.addEventListener("message", (e) => {
  const msg = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: { message: string } };
  if (msg.id !== undefined) pending.get(msg.id)?.(msg);
});
function send(method: string, params: object = {}): Promise<{ result?: unknown; error?: { message: string } }> {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((r) => pending.set(id, r));
}

/**
 * The window is started in screenshot mode (OTTO_SHOTS=1, src/main/shots-mode.ts): off screen, unfocused, deaf to the mouse and never
 * counted as covered, so it keeps drawing and a screenshot never waits for the user's own screen. Having the page act as focused
 * (without the operating system's focus) makes focus-dependent looks, such as a text caret and a focus ring, show as they would for a user.
 */
const actFocused = async (): Promise<void> => {
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
};
/** How long one screenshot may take, and how many tries it gets: a guard against a window that never draws (a screenshot takes under 1 second here, 2026-11-27). */
const SHOT_TIMEOUT_MS = 20_000;
const SHOT_TRIES = 3;

/** Steps that threw, found nothing or drew nothing; --report saves them. */
const problems: { step: string; problem: string }[] = [];
const written: string[] = [];
/** The text styles each step's screen draws (text-styles.ts); --report saves them. */
const text: StepText[] = [];
const problem = (step: string, what: string): void => {
  problems.push({ step, problem: what });
  console.error(`${step}: ${what}`);
};
/** A page with a long scrolling area is shot at most this many times (the longest measured page took 7 shots, 2026-12-02). */
const MAX_SCROLL_SHOTS = 25;

/** Presses a key in the window (for example "Escape"). */
async function press(key: string): Promise<void> {
  const code = key === "Escape" ? 27 : key === "Enter" ? 13 : key === "Tab" ? 9 : 0;
  await send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: code });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code });
  await sleep(300);
}

/** The first shot of the tour with each picture (by hash), and the shot written last: a step whose picture is one already taken did not change the screen. */
const firstWithPicture = new Map<string, string>();
let lastShotName: string | undefined;
/** Set while a step's main shot looked the same as an earlier one, so its scroll shots (which would all repeat too) are not reported again. */
let repeatReported = false;

/** One PNG, tried again if the window did not draw; a shot that never draws is reported and left out. */
async function shoot(name: string, clip: object | undefined, step: Step, isMain: boolean): Promise<void> {
  let data: string | undefined;
  for (let attempt = 1; attempt <= SHOT_TRIES && data === undefined; attempt++) {
    const shot = (await Promise.race([
      send("Page.captureScreenshot", { format: "png", ...(clip === undefined ? {} : { clip, captureBeyondViewport: true }) }),
      sleep(SHOT_TIMEOUT_MS).then(() => null),
    ])) as { result?: { data: string } } | null;
    data = shot?.result?.data;
    if (data === undefined) {
      console.error(`${name}: no screenshot (try ${attempt} of ${SHOT_TRIES})`);
    }
  }
  const file = join(outFolder, `${name}.png`);
  if (data === undefined) return problem(name, "no screenshot was drawn");
  writeFileSync(file, Buffer.from(data, "base64"));
  const picture = createHash("sha256").update(data).digest("hex");
  const earlier = firstWithPicture.get(picture);
  if (earlier === undefined) firstWithPicture.set(picture, name);
  else if (step.same !== true && (isMain || !repeatReported)) {
    problem(name, `looks the same as ${earlier}${earlier === lastShotName ? " (the shot before it)" : " (an earlier shot)"}, so the step may not have changed the screen`);
    if (isMain) repeatReported = true;
  }
  lastShotName = name;
  written.push(file);
  console.log(file);
}

/** A shot of the app's other window (a pop-out), through a DevTools connection of its own; none open is reported as a problem. */
async function shootOtherWindow(name: string): Promise<void> {
  const targets = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const other = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl !== socketUrl);
  if (other === undefined) return problem(name, "no other window is open");
  const socket = new WebSocket(other.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener("open", r, { once: true }));
  try {
    const shot = await Promise.race([
      new Promise<string | undefined>((resolve) => {
        socket.addEventListener("message", (e) => {
          const msg = JSON.parse(String(e.data)) as { id?: number; result?: { data?: string } };
          if (msg.id === 1) resolve(msg.result?.data);
        });
        socket.send(JSON.stringify({ id: 1, method: "Page.captureScreenshot", params: { format: "png" } }));
      }),
      sleep(SHOT_TIMEOUT_MS).then(() => undefined),
    ]);
    if (shot === undefined) return problem(name, "the other window drew no screenshot");
    const file = join(outFolder, `${name}.png`);
    writeFileSync(file, Buffer.from(shot, "base64"));
    lastShotName = name;
    written.push(file);
    console.log(file);
  } finally {
    socket.close();
  }
}

try {
  await actFocused();
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  // The theme is set on purpose, so a shot never depends on this computer's own light or dark setting:
  // --dark makes the page see prefers-color-scheme: dark, and without it the page sees light.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
  if (look !== undefined) {
    // The theme is kept in the window's local storage (src/renderer/theme-store.ts): set it there, then load the page again so its first paint wears it.
    await send("Runtime.evaluate", { expression: `localStorage.setItem("otto.theme", ${JSON.stringify(look)})` });
    await send("Page.reload");
  }
  if (size !== undefined) {
    // The size is kept there too (src/renderer/size-store.ts).
    await send("Runtime.evaluate", { expression: `localStorage.setItem("otto.size", ${JSON.stringify(size)})` });
    await send("Page.reload");
  }
  await sleep(2500);
  for (const step of steps) {
    if (step.press !== undefined) await press(step.press);
    if (step.js !== undefined) {
      const res = (await send("Runtime.evaluate", { expression: `${HELPERS}\n(async () => {\n${step.js}\n})()`, awaitPromise: true })) as {
        result?: { exceptionDetails?: { exception?: { description?: string }; text?: string } };
      };
      const thrown = res.result?.exceptionDetails;
      if (thrown !== undefined) problem(step.name, thrown.exception?.description ?? thrown.text ?? "the step's code failed");
    }
    if (step.setFiles !== undefined) {
      await send("DOM.enable");
      const root = (await send("DOM.getDocument", { depth: 0 })) as { result?: { root?: { nodeId: number } } };
      const found = (await send("DOM.querySelector", { nodeId: root.result?.root?.nodeId ?? 1, selector: step.setFiles.selector })) as { result?: { nodeId?: number } };
      if ((found.result?.nodeId ?? 0) === 0) problem(step.name, `no file input matches ${step.setFiles.selector}`);
      else await send("DOM.setFileInputFiles", { nodeId: found.result?.nodeId, files: step.setFiles.files });
    }
    if (step.click !== undefined) {
      const at = (await send("Runtime.evaluate", { expression: `(() => { ${HELPERS}\nreturn (${step.click}); })()`, returnByValue: true })) as { result?: { result?: { value?: { x: number; y: number } | null } } };
      const point = at.result?.result?.value;
      if (point == null) problem(step.name, "nothing to click");
      else {
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
      }
    }
    if (step.draw !== undefined) {
      const at = (await send("Runtime.evaluate", {
        expression: `(() => { const e = document.querySelector(${JSON.stringify(step.draw.selector)}); if (!e) return null; e.scrollIntoView({ block: "start" }); const r = ${step.draw.box === undefined ? "e.getBoundingClientRect()" : `(${step.draw.box})(e)`}; return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
        returnByValue: true,
      })) as { result?: { result?: { value?: { x: number; y: number; width: number; height: number } | null } } };
      const box = at.result?.result?.value;
      if (box == null) problem(step.name, `nothing to draw on matches ${step.draw.selector}`);
      else {
        const place = ([fx, fy]: [number, number]): { x: number; y: number } => ({ x: box.x + fx * box.width, y: box.y + fy * box.height });
        for (const stroke of step.draw.strokes) {
          const first = stroke[0];
          if (first === undefined) continue;
          await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...place(first) });
          await send("Input.dispatchMouseEvent", { type: "mousePressed", ...place(first), button: "left", buttons: 1, clickCount: 1 });
          for (const point of stroke.slice(1)) await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...place(point), button: "left", buttons: 1 });
          const last = stroke[stroke.length - 1] ?? first;
          await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...place(last), button: "left", buttons: 0, clickCount: 1 });
        }
      }
    }
    await sleep(step.wait ?? 1000);
    // The pointer goes over the step's element (a real move, so the page sees a real hover), or out of the way when the step names none.
    let pointer = { x: 2, y: 2 };
    if (step.hover !== undefined) {
      const at = (await send("Runtime.evaluate", {
        expression: `(() => { const e = (${step.hover}); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
        returnByValue: true,
      })) as { result?: { result?: { value?: { x: number; y: number } | null } } };
      const found = at.result?.result?.value;
      if (found == null) problem(step.name, "nothing to hover");
      else pointer = found;
    }
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pointer.x, y: pointer.y });
    if (step.hover !== undefined) await sleep(500);
    for (const text of [step.expect ?? []].flat()) {
      const shown = (await send("Runtime.evaluate", { expression: `document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`, returnByValue: true })) as { result?: { result?: { value?: boolean } } };
      if (shown.result?.result?.value !== true) problem(step.name, `the page does not show "${text}"`);
    }
    let clip: object | undefined;
    if (step.clip !== undefined) {
      const box = (await send("Runtime.evaluate", {
        expression: `(() => { const e = document.querySelector(${JSON.stringify(step.clip)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; })()`,
        returnByValue: true,
      })) as { result?: { result?: { value?: { x: number; y: number; width: number; height: number } | null } } };
      const rect = box.result?.result?.value;
      if (rect == null) problem(step.name, `nothing matches ${step.clip}`);
      else clip = { x: rect.x - 4, y: rect.y - 4, width: rect.width + 8, height: rect.height + 8, scale: zoom };
    }
    // A step with scrollAll starts from the top of the page's long scrolling area (the largest element that scrolls and is as wide as a page),
    // and is then shot page by page, each shot a window height less a strip of overlap, so a line cut at the foot of one shot is at the top of the next.
    let area: { page: number; total: number; top: number } | null = null;
    if (step.scrollAll === true || step.scrollAll === "here") {
      const info = (await send("Runtime.evaluate", {
        expression: `(() => {
          let best = null, extra = 40;
          for (const e of [document.scrollingElement, ...document.querySelectorAll("*")]) {
            if (!e || e.clientHeight < 300 || e.clientWidth < 500) continue;
            if (e !== document.scrollingElement && !/(auto|scroll)/.test(getComputedStyle(e).overflowY)) continue;
            if (e.scrollHeight - e.clientHeight > extra) { best = e; extra = e.scrollHeight - e.clientHeight; }
          }
          window.__shotScroller = best;
          if (best && !${step.scrollAll === "here"}) best.scrollTo(0, 0);
          return best ? { page: best.clientHeight, total: best.scrollHeight, top: best.scrollTop } : null;
        })()`,
        returnByValue: true,
      })) as { result?: { result?: { value?: { page: number; total: number; top: number } | null } } };
      area = info.result?.result?.value ?? null;
      if (area !== null) await sleep(400);
    }
    repeatReported = false;
    const measured = (await send("Runtime.evaluate", { expression: MEASURE_TEXT, returnByValue: true })) as { result?: { result?: { value?: TextUse[] } } };
    const uses = measured.result?.result?.value ?? [];
    text.push({ step: step.name, uses });
    // The design rules. On the parts of the page that follow them: every text style is one of the set, and no fold sits in a fold. On the
    // whole page: it fits the window's width.
    for (const use of uses) {
      if (use.ruled && roleOf(use, checkedLook) === null) problem(step.name, `a text style outside the set: ${styleInWords(use)} in ${use.where} ("${use.sample}")`);
    }
    const nested = (await send("Runtime.evaluate", { expression: FIND_NESTED_FOLDS, returnByValue: true })) as { result?: { result?: { value?: string[] } } };
    for (const fold of nested.result?.result?.value ?? []) problem(step.name, `a fold inside a fold: ${fold}`);
    const wide = (await send("Runtime.evaluate", { expression: FIND_SIDEWAYS, returnByValue: true })) as { result?: { result?: { value?: string[] } } };
    for (const line of wide.result?.result?.value ?? []) problem(step.name, `too wide for the window: ${line}`);
    if (step.otherWindow === true) {
      await shootOtherWindow(step.name);
      continue;
    }
    await shoot(step.name, clip, step, true);
    if (area !== null) {
      const stride = Math.max(200, area.page - 80);
      for (let n = 2, top = area.top + stride; n <= MAX_SCROLL_SHOTS; n++, top += stride) {
        await send("Runtime.evaluate", { expression: `window.__shotScroller.scrollTo(0, ${top})`, returnByValue: true });
        await sleep(600);
        await shoot(`${step.name}-scroll-${n}`, undefined, step, false);
        if (top + area.page >= area.total) break;
      }
      await send("Runtime.evaluate", { expression: "window.__shotScroller.scrollTo(0, 0)", returnByValue: true });
    }
  }
} finally {
  const report = args[args.indexOf("--report") + 1];
  if (args.includes("--report") && report !== undefined) writeFileSync(report, JSON.stringify({ written, problems, text }, null, 1));
  ws.close();
  app.kill();
}
