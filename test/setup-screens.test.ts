import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { SIGN_IN_CANCELLED, type SignInView } from "../src/shared/sign-in.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

// What the user sees on the git setup screen, in Home's sign-in card and in Settings, for each state.

let r: Renderer;
let GitSetupView: ComponentType<Record<string, unknown>>;
let SignInControls: ComponentType<Record<string, unknown>>;
let SignInCardView: ComponentType<Record<string, unknown>>;
let ProviderChoiceView: ComponentType<Record<string, unknown>>;
let ToolAsksView: ComponentType<Record<string, unknown>>;
let ProviderAsksView: ComponentType<Record<string, unknown>>;

before(async () => {
  r = await startRenderer();
  GitSetupView = (await r.load<{ GitSetupView: typeof GitSetupView }>("src/renderer/setup/GitSetupScreen.tsx")).GitSetupView;
  SignInControls = (await r.load<{ SignInControls: typeof SignInControls }>("src/renderer/signin/SignInControls.tsx")).SignInControls;
  SignInCardView = (await r.load<{ SignInCardView: typeof SignInCardView }>("src/renderer/home/SignInCard.tsx")).SignInCardView;
  const providers = await r.load<{ ProviderChoiceView: typeof ProviderChoiceView; ToolAsksView: typeof ToolAsksView; ProviderAsksView: typeof ProviderAsksView }>("src/renderer/providers/Providers.tsx");
  ProviderChoiceView = providers.ProviderChoiceView;
  ToolAsksView = providers.ToolAsksView;
  ProviderAsksView = providers.ProviderAsksView;
});
after(async () => {
  await r.close();
});

const none = (): void => undefined;
const view = (change: Partial<SignInView> = {}): SignInView => ({ status: "signed_out", reason: "Claude isn't signed in.", run: "idle", url: null, notice: null, ...change });
const controls = (v: SignInView) => createElement(SignInControls, { view: v, onStart: none, onSendCode: none, onCancel: none });

test("Welcome protects a course typed and not added and an open import, and requires no goal", async () => {
  const { firstRunGate } = await r.load<typeof import("../src/renderer/firstrun/FirstRun.tsx")>("src/renderer/firstrun/FirstRun.tsx");
  const ready = { importPending: false, tooLong: null, count: 1, courseTyped: false };
  assert.equal(firstRunGate(ready), null);
  assert.match(firstRunGate({ ...ready, count: 0 })!, /at least one course/);
  assert.match(firstRunGate({ ...ready, courseTyped: true })!, /course you typed/);
  assert.match(firstRunGate({ ...ready, count: 0, courseTyped: true })!, /course you typed/, "the typed name comes before the count");
  assert.match(firstRunGate({ ...ready, importPending: true })!, /study record/);
  assert.equal(firstRunGate({ ...ready, tooLong: "Too long." }), "Too long.");
});

test("the git screen says what git is for, offers Install Git, warns that Windows may ask, links to the manual install, and has no Check again", () => {
  const html = r.html(createElement(GitSetupView, { installing: false, problem: null, restarting: false, onInstall: none }));
  for (const text of ["Git", "undo a change", "Install Git", "Windows may ask for your permission", "https://gitforwindows.org/", "restarts automatically once Git is installed"]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes("Check again"), "the screen looks for git by itself");
  assert.ok(!html.includes("role=\"alert\""));
});

test("while the install runs its button says so and is off; a failure shows under it with the link still there", () => {
  const working = r.html(createElement(GitSetupView, { installing: true, problem: null, restarting: false, onInstall: none }));
  assert.ok(working.includes("Installing Git…"));
  assert.equal((working.match(/disabled=""/g) ?? []).length, 1);
  const failed = r.html(createElement(GitSetupView, { installing: false, problem: "Windows' installer stopped before Git was in. It said: \"Installer failed with exit code: 1603\".", restarting: false, onInstall: none }));
  assert.ok(failed.includes("Installer failed with exit code: 1603"));
  assert.ok(failed.includes("gitforwindows.org"));
});

test("when git was found the screen says the app is restarting", () => {
  const html = r.html(createElement(GitSetupView, { installing: false, problem: null, restarting: true, onInstall: none }));
  assert.ok(html.includes("Restarting the app"));
  assert.doesNotMatch(html, /Install Git|needs Git/);
});

test("signed out: Home's card says why it matters and has the Sign in to Claude button", () => {
  const html = r.html(createElement(SignInCardView, { view: view(), controls: controls(view()) }));
  for (const text of ["signed in. Lessons, questions and practice problems", "until you sign in", "Sign in to Claude"]) assert.ok(html.includes(text), text);
});

test("signed out on the welcome page: the same card says the courses' plans wait for the sign-in", () => {
  const html = r.html(createElement(SignInCardView, { view: view(), controls: controls(view()), waits: "Your courses can't be planned until you sign in." }));
  for (const text of ["signed in. Your courses can", "be planned until you sign in.", "Sign in to Claude"]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes("Lessons, questions"));
});

test("signed in, or not looked at yet: Home has no card", () => {
  for (const status of ["signed_in", "unknown", "checking"] as const) {
    const v = view({ status });
    assert.equal(r.html(createElement(SignInCardView, { view: v, controls: controls(v) })), "");
  }
});

test("while the program waits: the card stays, with the waiting line, the page's address, the code box and Cancel", () => {
  const v = view({ run: "waiting", url: "https://claude.ai/oauth/authorize?x=1" });
  const html = r.html(createElement(SignInCardView, { view: v, controls: controls(v) }));
  for (const text of ["Sign in on claude.ai in your browser", "open?</a>", "https://claude.ai/oauth/authorize?x=1", "Shown a code?", "Paste it here", "Send code", "Cancel"]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes(">Sign in to Claude<"));
  // Before the program printed an address there is no link to it.
  assert.ok(!r.html(controls(view({ run: "waiting" }))).includes("https://claude.ai"));
});

test("a code follows the sign-in between pages and is forgotten even if the browser finishes off the page", async () => {
  const { setSignInCode } = await r.load<{ setSignInCode(code: string): void }>("src/renderer/signin/SignInControls.tsx");
  let changed: ((next: SignInView) => void) | undefined;
  const onSignInChanged = (notify: (next: SignInView) => void) => {
    changed = notify;
    return () => { changed = undefined; };
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { otto: { onSignInChanged } } });
  try {
    const form = () => r.html(controls(view({ run: "waiting" })));
    setSignInCode("sample");
    assert.match(form(), /value="sample"/);
    changed?.(view({ run: "waiting" }));
    assert.match(form(), /value="sample"/);
    changed?.(view({ run: "finishing" }));
    assert.doesNotMatch(form(), /sample/);
    assert.equal(changed, undefined);
    setSignInCode("another");
    setSignInCode("");
    assert.doesNotMatch(form(), /another/);
    assert.equal(changed, undefined);
  } finally {
    setSignInCode("");
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("cancelling a sign-in is neutral, while a failed sign-in is a problem", () => {
  const html = r.html(controls(view({ notice: { ok: false, text: SIGN_IN_CANCELLED } })));
  assert.ok(html.includes(SIGN_IN_CANCELLED));
  assert.doesNotMatch(html, /sign-in-notice problem/);
  assert.match(r.html(controls(view({ notice: { ok: false, text: "Could not sign in." } }))), /sign-in-notice problem/);
  assert.ok(html.includes("Sign in to Claude"));
});

test("a sign-in that could not be used says why in the card's own place", () => {
  const html = r.html(createElement(SignInCardView, { view: view({ reason: "This Claude sign-in has no subscription." }), controls: controls(view()) }));
  assert.ok(html.includes("This Claude sign-in has no subscription."));
  assert.ok(!html.includes("t signed in. Lessons"), "the plain words give way to the reason");
});

test("the provider is three named choices; one that cannot run says so in a tag, red when a job is set to it", () => {
  const states = { claude: "ready", codex: "signed_out", gemini: "not_installed" };
  const html = r.html(createElement(ProviderChoiceView, { value: "codex", states, inUse: ["codex"], onPick: none }));
  assert.deepEqual([...html.matchAll(/<b>([^<]*)<\/b>/g)].map((m) => m[1]), ["Claude", "ChatGPT", "Gemini"]);
  assert.match(html, /checked="" value="codex"/);
  assert.match(html, /<b>ChatGPT<\/b><span class="tag row-state" data-tone="bad">Not signed in<\/span>/);
  assert.match(html, /<b>Gemini<\/b><span class="tag row-state" data-tone="wait">Not installed<\/span>/);
  assert.ok(!/<b>Claude<\/b><span/.test(html), "a provider that can run has no tag");
  const checking = r.html(createElement(ProviderChoiceView, { value: "codex", states: { ...states, codex: "checking" }, inUse: ["codex"], onPick: none }));
  assert.match(checking, /<b>ChatGPT<\/b><span class="tag row-state" data-tone="wait">Checking…/);
});

test("what a tool needs is asked only for a provider a job is set to: a sign-in, an install, or another model", () => {
  const info = (state: string, notOffered: string[] = []) => ({ state, models: [], notOffered });
  const asks = (tools: Record<string, unknown>, inUse: string[]) => r.html(createElement(ToolAsksView, { tools, inUse, onLookAgain: none }));
  assert.equal(asks({ codex: info("signed_out"), gemini: info("not_installed") }, ["claude"]), "", "nothing is asked for a provider no job uses");
  assert.equal(asks({ codex: null, gemini: null }, ["codex", "gemini"]), "", "nothing is asked before a tool has answered");
  const out = asks({ codex: info("signed_out"), gemini: info("not_installed") }, ["codex", "gemini"]);
  assert.match(out, /ChatGPT(<!-- -->)?&#x27;s models run through (<!-- -->)?Codex(<!-- -->)?\. Please sign in to it: open a terminal and run <code>codex login<\/code>\./);
  assert.match(out, /through (<!-- -->)?<a class="link-button" href="https:\/\/antigravity\.google\/" target="_blank" rel="noreferrer">Antigravity<\/a>, which isn&#x27;t installed on this computer\. Please install it, then open a terminal and run <code>agy login<\/code>\./);
  assert.equal([...out.matchAll(/>Look again</g)].length, 2);
  const missing = asks({ codex: info("not_installed"), gemini: null }, ["codex"]);
  assert.match(missing, /<a class="link-button" href="https:\/\/developers\.openai\.com\/codex\/cli" target="_blank" rel="noreferrer">Codex<\/a>, which isn&#x27;t installed/);
  // A plan that leaves a model out: the jobs set to it cannot run, which is trouble and not an ask.
  const lacking = asks({ codex: info("ready"), gemini: info("ready", ["Gemini 4 Neon"]) }, ["gemini"]);
  assert.match(lacking, /banner is-trouble/);
  assert.match(lacking, /Your (<!-- -->)?Gemini(<!-- -->)? sign-in doesn&#x27;t offer (<!-- -->)?Gemini 4 Neon/);
  assert.match(lacking, /Please choose another model for it in Models by job\./);
  // Where the page can lead to those jobs, the banner has a button to them; Settings names it for a table on the same page.
  assert.ok(!/<button/.test(lacking));
  const leading = r.html(createElement(ToolAsksView, { tools: { codex: info("ready"), gemini: info("ready", ["Gemini 4 Neon"]) }, inUse: ["gemini"], onLookAgain: none, onOpenModels: none, modelsButton: "Show" }));
  assert.match(leading, /<button type="button" class="quiet">Show<\/button>/);
});

test("every page asks for the same sign-ins, and only for a provider a job is set to: Claude's card too", () => {
  const info = (state: string, notOffered: string[] = []) => ({ state, models: [], notOffered });
  const signedOut = { codex: info("signed_out"), gemini: info("signed_out") };
  const asks = (inUse: string[], more: Record<string, unknown> = {}) => r.html(createElement(ProviderAsksView, { signIn: view(), tools: signedOut, inUse, onLookAgain: none, ...more }));

  // Every job on ChatGPT, with Claude signed out too: Claude is not asked for, and nothing says a lesson waits on it.
  const chatgpt = asks(["codex"]);
  assert.ok(!chatgpt.includes("Sign in to Claude"), "no Claude card when no job is set to a Claude model");
  assert.ok(!chatgpt.includes("Claude isn"));
  assert.match(chatgpt, /ChatGPT(<!-- -->)?&#x27;s models run through (<!-- -->)?Codex(<!-- -->)?\. Please sign in to it: open a terminal and run <code>codex login<\/code>\./);
  assert.ok(!chatgpt.includes("agy login"), "nor is Gemini's tool, which no job uses");

  // Every job on Claude: the card, and neither tool.
  const claude = asks(["claude"]);
  assert.ok(claude.includes("Sign in to Claude"));
  assert.ok(!claude.includes("codex login") && !claude.includes("agy login"));

  // Jobs on all three: the three asks, Claude's first.
  const all = asks(["claude", "codex", "gemini"], { waits: "Your courses can't be planned until you sign in." });
  assert.ok(all.indexOf("Sign in to Claude") < all.indexOf("codex login") && all.indexOf("codex login") < all.indexOf("agy login"));
  assert.ok(all.includes("Your courses can&#x27;t be planned until you sign in."));

  // Before Claude's sign-in has been looked at, and with every provider able to run, nothing is asked.
  assert.equal(r.html(createElement(ProviderAsksView, { signIn: null, tools: { codex: null, gemini: null }, inUse: ["claude", "codex"], onLookAgain: none })), "");
  assert.equal(r.html(createElement(ProviderAsksView, { signIn: view({ status: "signed_in", reason: null }), tools: { codex: info("ready"), gemini: info("ready") }, inUse: ["claude", "codex", "gemini"], onLookAgain: none })), "");

  // Home is not beside the table of models, so it names the place in Settings.
  const lacking = r.html(createElement(ProviderAsksView, { signIn: null, tools: { codex: null, gemini: info("ready", ["Gemini 4 Neon"]) }, inUse: ["gemini"], onLookAgain: none, modelsWhere: "Settings > LLM" }));
  assert.match(lacking, /Please choose another model for it in (<!-- -->)?Settings &gt; LLM(<!-- -->)?\./);
});

test("Home's first banners are the asks of the providers in use, not a card for Claude whatever the jobs run on", async () => {
  const { readFileSync } = await import("node:fs");
  const attention = readFileSync("src/renderer/home/HomeAttention.tsx", "utf8");
  assert.ok(attention.includes("<HomeProviderAsks />") && attention.indexOf("<HomeProviderAsks") < attention.indexOf("<PassedSchedules"));
  const home = readFileSync("src/renderer/home/ProviderAsks.tsx", "utf8");
  assert.match(home, /<ProviderAsksView [^>]*inUse=\{providersInUse\(state\)\}/);
});

test("a backup that failed is Home's last banner, over the boxes, with the last good time only when there was one", async () => {
  const { readFileSync } = await import("node:fs");
  const { BackupFailedView } = await r.load<typeof import("../src/renderer/BackupNotice.tsx")>("src/renderer/BackupNotice.tsx");
  const html = r.html(createElement(BackupFailedView, { lastGoodAt: "2026-12-01T09:00:00.000Z" }));
  assert.match(html, /The last backup did not work\.<\/b> Your study data is still safe on this computer\. The next backup will try again\./);
  assert.match(html, /The last good backup was /);
  assert.doesNotMatch(r.html(createElement(BackupFailedView, { lastGoodAt: null })), /last good backup/);
  const attention = readFileSync("src/renderer/home/HomeAttention.tsx", "utf8");
  assert.ok(attention.indexOf("<CourseBanners onOpen") < attention.indexOf("<BackupFailed />"), "after what the user can answer");
});
