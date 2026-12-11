import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import type { SignInView } from "../src/shared/sign-in.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

// What the user sees on the git setup screen, in Home's sign-in card and in Settings, for each state.

let r: Renderer;
let GitSetupView: ComponentType<Record<string, unknown>>;
let SignInControls: ComponentType<Record<string, unknown>>;
let SignInCardView: ComponentType<Record<string, unknown>>;
let ProviderChoiceView: ComponentType<Record<string, unknown>>;
let ToolAsksView: ComponentType<Record<string, unknown>>;

before(async () => {
  r = await startRenderer();
  GitSetupView = (await r.load<{ GitSetupView: typeof GitSetupView }>("src/renderer/setup/GitSetupScreen.tsx")).GitSetupView;
  SignInControls = (await r.load<{ SignInControls: typeof SignInControls }>("src/renderer/signin/SignInControls.tsx")).SignInControls;
  SignInCardView = (await r.load<{ SignInCardView: typeof SignInCardView }>("src/renderer/home/SignInCard.tsx")).SignInCardView;
  const providers = await r.load<{ ProviderChoiceView: typeof ProviderChoiceView; ToolAsksView: typeof ToolAsksView }>("src/renderer/providers/Providers.tsx");
  ProviderChoiceView = providers.ProviderChoiceView;
  ToolAsksView = providers.ToolAsksView;
});
after(async () => {
  await r.close();
});

const none = (): void => undefined;
const view = (change: Partial<SignInView> = {}): SignInView => ({ status: "signed_out", reason: "Claude isn't signed in.", run: "idle", url: null, notice: null, ...change });
const controls = (v: SignInView) => createElement(SignInControls, { view: v, onStart: none, onSendCode: none, onCancel: none });

test("the git screen says what git is for, offers Install Git, warns that Windows may ask, links to the manual install, and has no Check again", () => {
  const html = r.html(createElement(GitSetupView, { installing: false, problem: null, restarting: false, onInstall: none }));
  for (const text of ["Git", "undo a change", "Install Git", "Windows may ask for your permission", "https://gitforwindows.org/", "The app notices when Git is installed and goes on by itself"]) assert.ok(html.includes(text), text);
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

test("a sign-in that ended badly shows what happened under the button", () => {
  const html = r.html(controls(view({ notice: { ok: false, text: "Sign-in cancelled." } })));
  assert.ok(html.includes("Sign-in cancelled."));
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
});

test("what a tool needs is asked only for a provider a job is set to: a sign-in, an install, or another model", () => {
  const info = (state: string, notOffered: string[] = []) => ({ state, models: [], notOffered });
  const asks = (tools: Record<string, unknown>, inUse: string[]) => r.html(createElement(ToolAsksView, { tools, inUse, onLookAgain: none }));
  assert.equal(asks({ codex: info("signed_out"), gemini: info("not_installed") }, ["claude"]), "", "nothing is asked for a provider no job uses");
  assert.equal(asks({ codex: null, gemini: null }, ["codex", "gemini"]), "", "nothing is asked before a tool has answered");
  const out = asks({ codex: info("signed_out"), gemini: info("not_installed") }, ["codex", "gemini"]);
  assert.match(out, /Please sign in to Codex: open a terminal and run <code>codex login<\/code>\./);
  assert.match(out, /through (<!-- -->)?Antigravity(<!-- -->)?, which isn&#x27;t installed on this computer\. Please install it and sign in\./);
  assert.equal([...out.matchAll(/>Look again</g)].length, 2);
  // A plan that leaves a model out: the jobs set to it cannot run, which is trouble and not an ask.
  const lacking = asks({ codex: info("ready"), gemini: info("ready", ["Gemini 4 Neon"]) }, ["gemini"]);
  assert.match(lacking, /goal-banner is-trouble/);
  assert.match(lacking, /Your (<!-- -->)?Gemini(<!-- -->)? sign-in doesn&#x27;t offer (<!-- -->)?Gemini 4 Neon/);
  assert.match(lacking, /Please choose another model for it in Models by job\./);
});
