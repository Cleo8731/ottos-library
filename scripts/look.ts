// Takes a picture of one screen of the dummy app, as it stands, so that a change can be looked at on the screens it touches
// without a tour through every screen. The dummy app must be running with a debugging port. From the project's folder, with D
// the folder that `npm run seed:design` fills (%USERPROFILE%\Otto Design Dummy):
//
//   OTTO_STUDY_DIR="$D/studies/courses" OTTO_BACKUP_DIR="$D/backups/courses" OTTO_NO_CALLS=1 OTTO_ENV_FILE="$D/no-key.env" \
//     ./node_modules/electron/dist/electron.exe . --remote-debugging-port=9347 "--user-data-dir=$D/userdata/courses"
//
//   node scripts/look.ts <out-folder> <name> [--port 9347] [--reload] [--look workbench|reading-room] [--scheme light|dark|system]
//                        [--size small|default|large] [--js "<code>"]
//                        [--check] [--hover "<selector>"] [--clip x,y,w,h] [--zoom 2] [--width 1280] [--height 800] [--jpeg]
//
//   --reload  loads the page again first, so the picture shows the code of the last `npm run build`
//   --look    sets the app's look first (the page is loaded again when the look changes, which also undoes --js of an earlier call)
//   --scheme  sets light or dark first (Theme's choice: system follows Windows), loading the page again as --look does
//   --size    sets the app's size first (Theme's choice), loading the page again as --look does. The least room a page ever has is
//             --size large --width 1000 --height 640: the smallest window at the size Large
//   --js      runs in the page before the picture: an async body that may use sleep(ms), until(find) and go("Library"), which
//             presses a place of the side bar; a string it returns is printed
//   --check   checks the screen against the design rules as a tour step does (design-rules-check.ts): prints each text style
//             outside the set and each fold inside a fold, in the parts of the page that follow the rules; and, on the whole
//             screen, what is too wide for the window, and each kind of text that is too faint to read on what it is drawn on
//             (text-contrast.ts)
//   --hover   draws that element as it is under the pointer
//   --clip    the part of the window to draw, in the page's own pixels; --zoom draws that part larger
//   --jpeg    saves a JPEG (<name>.jpg), a tenth the size of the PNG, for pictures gathered into one page
//
// The picture is <out-folder>/<name>.png. Nothing is saved in the app: the page keeps the state the code left it in until it
// is loaded again.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIND_NESTED_FOLDS, FIND_SIDEWAYS, roleOf, styleInWords, type Look } from "./design-rules-check.ts";
import { MEASURE_TEXT, type TextUse } from "./text-styles.ts";
import { MEASURE_CONTRAST, type FaintText } from "./text-contrast.ts";

const args = process.argv.slice(2);
const WITH_VALUE = ["--port", "--look", "--scheme", "--size", "--js", "--hover", "--clip", "--zoom", "--width", "--height"];

function flag(name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

const [outFolder, name] = args.filter((a, i) => !a.startsWith("--") && !WITH_VALUE.includes(args[i - 1] ?? ""));
if (outFolder === undefined || name === undefined) {
  console.error('usage: node scripts/look.ts <out-folder> <name> [--reload] [--look workbench|reading-room] [--js "<code>"] ...');
  process.exit(1);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ---- The app's window, over the debugging port ----

interface Reply {
  id?: number;
  result?: unknown;
}

const port = flag("--port") ?? "9347";
const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
const page = targets.find((t) => t.type === "page" && !t.url.startsWith("devtools:"));
if (page === undefined) throw new Error(`no window of the app answers on port ${port}`);
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise<void>((ok, bad) => {
  socket.addEventListener("open", () => ok());
  socket.addEventListener("error", () => bad(new Error("could not reach the app's window")));
});

let lastId = 0;
const waiting = new Map<number, (reply: Reply) => void>();
socket.addEventListener("message", (e) => {
  const reply = JSON.parse(String(e.data)) as Reply;
  if (reply.id === undefined) return;
  waiting.get(reply.id)?.(reply);
  waiting.delete(reply.id);
});

/** Sends one command to the window and gives back its result. */
function send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return new Promise((ok) => {
    const id = ++lastId;
    waiting.set(id, (reply) => ok(reply.result as T));
    socket.send(JSON.stringify({ id, method, params }));
  });
}

/** What the page's code may use: a wait, a wait for something to be there, and a press on a place of the side bar. */
const HELPERS = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (find, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const got = find(); if (got) return got; await sleep(200); } throw new Error("never came: " + find); };
  const go = async (label) => { (await until(() => [...document.querySelectorAll(".sidebar .nav-item")].find((e) => (e.querySelector(".nav-label")?.textContent ?? e.textContent).trim() === label))).click(); await sleep(700); };
`;

interface Evaluated {
  result?: { value?: unknown };
  exceptionDetails?: { text?: string; exception?: { description?: string } };
}

/** Runs an async body in the page and gives back what it returns. */
async function run(body: string): Promise<unknown> {
  const got = await send<Evaluated | undefined>("Runtime.evaluate", { expression: `(async () => { ${HELPERS} ${body} })()`, awaitPromise: true, returnByValue: true });
  const failed = got?.exceptionDetails;
  if (failed !== undefined) throw new Error(failed.exception?.description ?? failed.text ?? "the page's code failed");
  return got?.result?.value;
}

// ---- The steps, in order: load again, the look, the page's code, the check, the hover, the picture ----

if (args.includes("--reload")) {
  await send("Page.reload", { ignoreCache: true });
  await sleep(3000);
}

const look = flag("--look");
if (look !== undefined && (await run(`return document.documentElement.dataset.theme ?? "";`)) !== look) {
  await send("Runtime.evaluate", { expression: `localStorage.setItem("otto.theme", ${JSON.stringify(look)}); location.reload();` });
  await sleep(2500);
}

const scheme = flag("--scheme");
if (scheme !== undefined && (await run(`return localStorage.getItem("otto.scheme") ?? "system";`)) !== scheme) {
  await send("Runtime.evaluate", { expression: `localStorage.setItem("otto.scheme", ${JSON.stringify(scheme)}); location.reload();` });
  await sleep(2500);
}

const size = flag("--size");
if (size !== undefined && (await run(`return localStorage.getItem("otto.size") ?? "default";`)) !== size) {
  await send("Runtime.evaluate", { expression: `localStorage.setItem("otto.size", ${JSON.stringify(size)}); location.reload();` });
  await sleep(2500);
}

// The window is drawn at one size whatever its real size is, so two pictures of a screen can be compared. The window goes
// back to its own size when this script lets go of it.
const width = Number(flag("--width") ?? 1280);
const height = Number(flag("--height") ?? 800);
await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1.25, mobile: false });

const js = flag("--js");
if (js !== undefined) {
  // A hidden or minimised window draws no frames, so nothing on its page that waits for one happens until a picture is taken: a canvas
  // sized by its size watcher stays 0 by 0 while the steps press on it. A tiny picture every quarter second makes the page draw as it
  // would on screen; the pictures are thrown away.
  const drawing = setInterval(() => void send("Page.captureScreenshot", { format: "jpeg", quality: 1, clip: { x: 0, y: 0, width: 1, height: 1, scale: 1 } }), 250);
  const got = await run(js).finally(() => clearInterval(drawing));
  if (got !== undefined) console.log(typeof got === "string" ? got : JSON.stringify(got));
}

if (args.includes("--check")) {
  const shown: Look = (await run(`return document.documentElement.dataset.theme ?? "";`)) === "reading-room" ? "reading-room" : "workbench";
  const uses = (await send<{ result?: { value?: TextUse[] } } | undefined>("Runtime.evaluate", { expression: MEASURE_TEXT, returnByValue: true }))?.result?.value ?? [];
  const folds = (await send<{ result?: { value?: string[] } } | undefined>("Runtime.evaluate", { expression: FIND_NESTED_FOLDS, returnByValue: true }))?.result?.value ?? [];
  const wide = (await send<{ result?: { value?: string[] } } | undefined>("Runtime.evaluate", { expression: FIND_SIDEWAYS, returnByValue: true }))?.result?.value ?? [];
  const ruled = uses.filter((use) => use.ruled);
  const problems = [
    ...ruled.filter((use) => roleOf(use, shown) === null).map((use) => `a text style outside the set: ${styleInWords(use)} in ${use.where} ("${use.sample}")`),
    ...folds.map((fold) => `a fold inside a fold: ${fold}`),
    ...wide.map((line) => `too wide for the window: ${line}`),
  ];
  const drawnScheme = await run(`return document.documentElement.dataset.scheme ?? "light";`);
  if (problems.length === 0) console.log(`design rules: nothing wrong (${ruled.length} text styles checked, ${shown}, ${String(drawnScheme)})`);
  for (const line of problems) console.log(`design rules: ${line}`);
  const faint = (await send<{ result?: { value?: FaintText[] } } | undefined>("Runtime.evaluate", { expression: MEASURE_CONTRAST, awaitPromise: true, returnByValue: true }))?.result?.value ?? [];
  if (faint.length === 0) console.log("contrast: all text can be read");
  for (const f of faint) console.log(`contrast: ${f.contrast} to 1 (under ${f.least}): ${f.where}, "${f.sample}", ${f.ink} on ${f.ground}`);
}

const hover = flag("--hover");
if (hover !== undefined) {
  await send("DOM.enable");
  await send("CSS.enable");
  const doc = await send<{ root: { nodeId: number } }>("DOM.getDocument", { depth: 0 });
  const node = await send<{ nodeId: number }>("DOM.querySelector", { nodeId: doc.root.nodeId, selector: hover });
  await send("CSS.forcePseudoState", { nodeId: node.nodeId, forcedPseudoClasses: ["hover"] });
  await sleep(400);
}

await sleep(600);
const jpeg = args.includes("--jpeg");
const shotParams: Record<string, unknown> = jpeg ? { format: "jpeg", quality: 86 } : { format: "png" };
const clip = flag("--clip");
if (clip !== undefined) {
  const [x = 0, y = 0, w = width, h = height] = clip.split(",").map(Number);
  shotParams.clip = { x, y, width: w, height: h, scale: Number(flag("--zoom") ?? 1) };
}
const shot = await send<{ data?: string } | undefined>("Page.captureScreenshot", shotParams);
if (shot?.data === undefined) throw new Error("no picture was drawn");
mkdirSync(outFolder, { recursive: true });
const file = join(outFolder, `${name}.${jpeg ? "jpg" : "png"}`);
writeFileSync(file, Buffer.from(shot.data, "base64"));
console.log(`wrote ${file}`);
socket.close();
