// The microphone (M20.3, M20.4, PD-24): the key and the token on the main side, the permission for the app's own window, the engine that
// carries sound to Deepgram and brings words back (driven here by a fake socket and a fake microphone, so no sound goes anywhere), where
// spoken words are put in a box, and what the boxes and Settings show.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement, type ComponentType } from "react";
import { GRANT_URL, mintToken, readDeepgramKey } from "../src/core/dictation/token.ts";
import { isOwnPage, mediaAllowed } from "../src/main/media-permission.ts";
import { DICTATION_LANGUAGE, DictationSession, LISTEN_URL, describeMicProblem, type Capture, type EngineDeps, type Phase, type SocketLike } from "../src/renderer/dictation/engine.ts";
import { insertSpoken } from "../src/renderer/dictation/insert.ts";
import { dictationStatusMessage } from "../src/shared/dictation.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

// A made-up key and token. The real key is never read by a test unless OTTO_DEEPGRAM_TESTS=1 (dictation-live.test.ts).
const KEY = "test-key-0123456789abcdef";
const TOKEN = "test-token-fedcba9876543210";

let rendering: Renderer;
before(async () => {
  rendering = await startRenderer();
});
after(async () => {
  await rendering.close();
});

function envFile(text: string | null): { path: string; dispose: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "otto-env-"));
  const path = join(dir, ".env");
  if (text !== null) writeFileSync(path, text);
  return { path, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

// ---- The key ------------------------------------------------------------------------------------------------------------

test("the key is read from the .env file; a missing file, an empty line or no line is no key", () => {
  const withKey = envFile(`# a comment\nOTHER=1\nDEEPGRAM_API_KEY=${KEY}\n`);
  const quoted = envFile(`DEEPGRAM_API_KEY="${KEY}"\n`);
  const empty = envFile("DEEPGRAM_API_KEY=\n");
  const none = envFile("OTHER=1\n");
  const missing = envFile(null);
  try {
    assert.equal(readDeepgramKey(withKey.path, {}), KEY);
    assert.equal(readDeepgramKey(quoted.path, {}), KEY);
    assert.equal(readDeepgramKey(empty.path, {}), undefined);
    assert.equal(readDeepgramKey(none.path, {}), undefined);
    assert.equal(readDeepgramKey(missing.path, {}), undefined);
    // The file wins; the environment is the fallback.
    assert.equal(readDeepgramKey(withKey.path, { DEEPGRAM_API_KEY: "other" }), KEY);
    assert.equal(readDeepgramKey(missing.path, { DEEPGRAM_API_KEY: KEY }), KEY);
  } finally {
    for (const f of [withKey, quoted, empty, none, missing]) f.dispose();
  }
});

// ---- The token ----------------------------------------------------------------------------------------------------------

function fakeFetch(answer: (url: string, init: RequestInit) => Response | Promise<Response>): { fetch: typeof fetch; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init: init ?? {} });
    return answer(String(input), init ?? {});
  };
  return { fetch: fn as typeof fetch, calls };
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("a token is asked for with the key and a 300 second life, and only the token comes back", async () => {
  const f = fakeFetch(() => json(200, { access_token: TOKEN, expires_in: 300 }));
  const result = await mintToken(KEY, f.fetch);
  assert.deepEqual(result, { ok: true, token: TOKEN });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]?.url, GRANT_URL);
  assert.equal(f.calls[0]?.init.method, "POST");
  assert.equal((f.calls[0]?.init.headers as Record<string, string>)["Authorization"], `Token ${KEY}`);
  assert.deepEqual(JSON.parse(String(f.calls[0]?.init.body)), { ttl_seconds: 300 });
});

test("no key, a refused key, no connection and any other answer each get their own plain message, and none holds the key", async () => {
  const none = await mintToken(undefined, fakeFetch(() => json(200, {})).fetch);
  assert.deepEqual(none.ok, false);
  assert.equal(!none.ok && none.reason, "no_key");
  assert.match(!none.ok ? none.message : "", /Paste one into Settings/);

  for (const status of [401, 403]) {
    const refused = await mintToken(KEY, fakeFetch(() => json(status, { err_msg: `bad key ${KEY}` })).fetch);
    assert.equal(!refused.ok && refused.reason, "refused");
    assert.match(!refused.ok ? refused.message : "", /refused the key/);
  }

  const offline = await mintToken(KEY, fakeFetch(() => Promise.reject(new TypeError(`fetch failed for Token ${KEY}`))).fetch);
  assert.equal(!offline.ok && offline.reason, "offline");

  const server = await mintToken(KEY, fakeFetch(() => json(503, { err_msg: KEY })).fetch);
  assert.equal(!server.ok && server.reason, "failed");
  assert.match(!server.ok ? server.message : "", /status 503/);

  const odd = await mintToken(KEY, fakeFetch(() => json(200, { nothing: true })).fetch);
  assert.equal(!odd.ok && odd.reason, "failed");
  const notJson = await mintToken(KEY, fakeFetch(() => new Response("<html>", { status: 200 })).fetch);
  assert.equal(!notJson.ok && notJson.reason, "failed");

  for (const r of [none, offline, server, odd, notJson]) assert.ok(!JSON.stringify(r).includes(KEY));
});

test("a token request that never answers is given up on, with a message and no retry", async () => {
  const f = fakeFetch((_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))));
  const result = await mintToken(KEY, f.fetch, 30);
  assert.equal(!result.ok && result.reason, "offline");
  assert.equal(f.calls.length, 1);
});

// ---- Who may use the microphone -----------------------------------------------------------------------------------------

test("only the app's own page may have the microphone, for sound only", () => {
  const dev = "http://localhost:5173/";
  const built = "file:///C:/app/out/renderer/index.html";
  assert.ok(mediaAllowed({ permission: "media", mediaTypes: ["audio"], requestingUrl: "http://localhost:5173/" }, dev));
  assert.ok(mediaAllowed({ permission: "media", mediaTypes: ["audio"], requestingUrl: "http://localhost:5173/#/practice" }, dev));
  assert.ok(mediaAllowed({ permission: "media", mediaTypes: ["audio"], requestingUrl: "file:///C:/app/out/renderer/index.html#x" }, built));
  assert.ok(mediaAllowed({ permission: "media", mediaTypes: ["audio"], requestingUrl: "file:///" }, built));
  assert.ok(mediaAllowed({ permission: "media", mediaTypes: undefined, requestingUrl: "http://localhost:5173/" }, dev));
  // The camera, sound and camera together, another page, another port, another permission.
  assert.ok(!mediaAllowed({ permission: "media", mediaTypes: ["video"], requestingUrl: "http://localhost:5173/" }, dev));
  assert.ok(!mediaAllowed({ permission: "media", mediaTypes: ["audio", "video"], requestingUrl: "http://localhost:5173/" }, dev));
  assert.ok(!mediaAllowed({ permission: "media", mediaTypes: ["audio"], requestingUrl: "https://example.com/" }, dev));
  assert.ok(!mediaAllowed({ permission: "media", mediaTypes: ["audio"], requestingUrl: "http://localhost:9999/" }, dev));
  assert.ok(!mediaAllowed({ permission: "media", mediaTypes: ["audio"], requestingUrl: "https://example.com/" }, built));
  assert.ok(!mediaAllowed({ permission: "media", mediaTypes: ["audio"], requestingUrl: "" }, dev));
  assert.ok(!mediaAllowed({ permission: "geolocation", mediaTypes: undefined, requestingUrl: "http://localhost:5173/" }, dev));
  assert.ok(!mediaAllowed({ permission: "notifications", mediaTypes: undefined, requestingUrl: "http://localhost:5173/" }, dev));
  assert.equal(isOwnPage("not a url", dev), false);
});

// ---- Where the words go -------------------------------------------------------------------------------------------------

test("spoken words go in at the cursor with a space where they would touch a letter, and never replace anything", () => {
  assert.deepEqual(insertSpoken("", 0, "hello there"), { text: "hello there", caret: 11 });
  assert.deepEqual(insertSpoken("First part.", 11, "Second part."), { text: "First part. Second part.", caret: 24 });
  assert.deepEqual(insertSpoken("First part. ", 12, "Second."), { text: "First part. Second.", caret: 19 });
  // In the middle: a space before and after, and the cursor lands after the words and their space.
  assert.deepEqual(insertSpoken("ab cd", 2, "XY"), { text: "ab XY cd", caret: 5 });
  assert.deepEqual(insertSpoken("ab\ncd", 2, "XY"), { text: "ab XY\ncd", caret: 5 });
  // A cursor past the end or before the start is held inside the text.
  assert.equal(insertSpoken("abc", 99, "x").text, "abc x");
  assert.equal(insertSpoken("abc", -4, "x").text, "x abc");
});

// ---- The engine, with a fake socket and a fake microphone ---------------------------------------------------------------

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: (Int16Array | string)[] = [];
  closed = false;
  private listeners = new Map<string, ((event: { data?: unknown }) => void)[]>();
  readonly url: string;
  readonly protocols: string[];
  constructor(url: string, protocols: string[]) {
    this.url = url;
    this.protocols = protocols;
  }
  send(data: Int16Array | string): void {
    assert.equal(this.readyState, 1, "sent before the socket was open");
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  addEventListener(type: "open" | "close" | "message", listener: (event: { data?: unknown }) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  fire(type: "open" | "close" | "message", data?: unknown): void {
    if (type === "open") this.readyState = 1;
    for (const l of this.listeners.get(type) ?? []) l({ data });
  }
  result(text: string, final = true): void {
    this.fire("message", JSON.stringify({ type: "Results", is_final: final, channel: { alternatives: [{ transcript: text }] } }));
  }
  /** The sound frames that went out, as their first numbers. */
  get sound(): number[] {
    return this.sent.filter((s): s is Int16Array => typeof s !== "string").map((s) => s[0] ?? -1);
  }
  get commands(): string[] {
    return this.sent.filter((s): s is string => typeof s === "string");
  }
}

interface Rig {
  session: DictationSession;
  sockets: FakeSocket[];
  tokens: { count: number; next: () => ReturnType<EngineDeps["getToken"]> };
  phases: Phase[];
  errors: string[];
  words: string[];
  levels: number[];
  mic: { stopped: number; onAudio: (n: number) => void; onLevel: (rms: number) => void };
  /** Lets the microphone's opening finish (or fail), when `openMic` is set to wait. */
  releaseMic: () => void;
}

function rig(options: { mic?: "ok" | Error | "wait"; token?: () => ReturnType<EngineDeps["getToken"]>; timing?: { connectLimitMs: number; stopWaitMs: number } } = {}): Rig {
  const sockets: FakeSocket[] = [];
  const phases: Phase[] = [];
  const errors: string[] = [];
  const words: string[] = [];
  const levels: number[] = [];
  const tokens = { count: 0, next: options.token ?? (async () => ({ ok: true as const, token: TOKEN })) };
  const mic = { stopped: 0, onAudio: (_n: number): void => undefined, onLevel: (_rms: number): void => undefined };
  let release: () => void = () => undefined;
  const deps: EngineDeps = {
    getToken: () => {
      tokens.count++;
      return tokens.next();
    },
    startCapture: async (onAudio, onLevel) => {
      if (options.mic instanceof Error) throw options.mic;
      if (options.mic === "wait") await new Promise<void>((resolve) => (release = resolve));
      mic.onAudio = (n) => onAudio(Int16Array.of(n));
      mic.onLevel = onLevel;
      const capture: Capture = { stop: () => void mic.stopped++ };
      return capture;
    },
    openSocket: (url, protocols) => {
      const s = new FakeSocket(url, protocols);
      sockets.push(s);
      return s;
    },
  };
  const session = new DictationSession(
    deps,
    { phase: (p) => void phases.push(p), error: (m) => void errors.push(m), level: (r) => void levels.push(r), words: (t) => void words.push(t) },
    options.timing ?? { connectLimitMs: 5_000, stopWaitMs: 5_000 },
  );
  return { session, sockets, tokens, phases, errors, words, levels, mic, releaseMic: () => release() };
}

/** Lets pending promises settle. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

test("a recording opens Nova-3 with the token as a bearer, sends what was heard in order, and adds the words once when it stops", async () => {
  const r = rig();
  await r.session.start();
  assert.equal(r.sockets.length, 1);
  const s = r.sockets[0]!;
  assert.equal(s.url, LISTEN_URL);
  assert.match(s.url, /model=nova-3/);
  assert.match(s.url, /encoding=linear16&sample_rate=16000&channels=1/);
  assert.match(s.url, new RegExp(`language=${DICTATION_LANGUAGE}$`));
  assert.deepEqual(s.protocols, ["bearer", TOKEN]);
  assert.deepEqual(r.phases, ["connecting"]);

  // Sound heard while the socket is still opening waits, then goes out first and in order.
  r.mic.onAudio(1);
  r.mic.onAudio(2);
  assert.deepEqual(s.sound, []);
  s.fire("open");
  r.mic.onAudio(3);
  assert.deepEqual(s.sound, [1, 2, 3]);
  assert.deepEqual(r.phases, ["connecting", "recording"]);

  // Phrases are kept, not shown; a half-finished one is ignored.
  s.result("Binary search halves the range.");
  s.result("and then", false);
  s.result("");
  s.result("Each step keeps the half that can hold the answer.");
  assert.deepEqual(r.words, []);

  r.session.stop();
  // The microphone ends first, then Deepgram is told the stream is closed; the words wait for its close.
  assert.equal(r.mic.stopped, 1);
  assert.deepEqual(s.commands, [JSON.stringify({ type: "CloseStream" })]);
  assert.deepEqual(r.words, []);
  assert.equal(r.session.phase, "stopping");
  s.result("The last phrase arrives after the stop.");
  s.fire("close");
  assert.deepEqual(r.words, ["Binary search halves the range. Each step keeps the half that can hold the answer. The last phrase arrives after the stop."]);
  assert.equal(r.session.phase, "idle");
  assert.ok(s.closed);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.phases, ["connecting", "recording", "stopping", "idle"]);
});

test("the level of the sound is passed on for the meter", async () => {
  const r = rig();
  await r.session.start();
  r.mic.onLevel(0.2);
  r.mic.onLevel(0.05);
  assert.deepEqual(r.levels, [0.2, 0.05]);
  r.session.discard();
  r.mic.onLevel(0.9);
  assert.deepEqual(r.levels, [0.2, 0.05], "a finished recording no longer reports");
});

test("if Deepgram never closes after the stream is closed, the words so far are added anyway", async () => {
  const r = rig({ timing: { connectLimitMs: 5_000, stopWaitMs: 20 } });
  await r.session.start();
  const s = r.sockets[0]!;
  s.fire("open");
  s.result("Some words.");
  r.session.stop();
  assert.deepEqual(r.words, []);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(r.words, ["Some words."]);
  assert.equal(r.session.phase, "idle");
  assert.ok(s.closed);
});

test("stopping before the socket has opened still sends what was said, then adds the words", async () => {
  const r = rig();
  await r.session.start();
  const s = r.sockets[0]!;
  r.mic.onAudio(7);
  r.session.stop();
  assert.equal(r.mic.stopped, 1);
  assert.equal(r.session.phase, "stopping");
  s.fire("open");
  assert.deepEqual(s.sound, [7]);
  assert.deepEqual(s.commands, [JSON.stringify({ type: "CloseStream" })]);
  s.result("Said early.");
  s.fire("close");
  assert.deepEqual(r.words, ["Said early."]);
});

test("stopping before the socket ever opens, with sound waiting, says it could not be sent", async () => {
  const r = rig();
  await r.session.start();
  r.mic.onAudio(1);
  r.session.stop();
  r.sockets[0]!.fire("close");
  assert.equal(r.session.phase, "idle");
  assert.deepEqual(r.words, []);
  assert.match(r.errors[0] ?? "", /could not connect to Deepgram, so what you said was not turned into words/);
});

test("a press and a press again before anything was heard ends quietly with nothing added", async () => {
  const r = rig({ mic: "wait" });
  const started = r.session.start();
  r.session.stop();
  r.releaseMic();
  await started;
  assert.equal(r.session.phase, "idle");
  assert.equal(r.mic.stopped, 1);
  assert.deepEqual(r.words, []);
  assert.deepEqual(r.errors, []);
  assert.equal(r.sockets.length, 0);
});

test("a microphone that will not open ends the recording with a plain reason, for each kind of refusal", async () => {
  const cases: [Error, RegExp][] = [
    [new DOMException("Requested device not found", "NotFoundError"), /No microphone was found/],
    [new DOMException("Permission denied by system", "NotAllowedError"), /Windows is not letting the app use the microphone/],
    [new DOMException("Permission denied", "NotAllowedError"), /not allowed to use the microphone/],
    [new DOMException("Could not start audio source", "NotReadableError"), /Another program may be using it/],
    [new Error("odd"), /could not be started/],
  ];
  for (const [error, pattern] of cases) {
    const r = rig({ mic: error });
    await r.session.start();
    assert.match(r.errors[0] ?? "", pattern);
    assert.equal(r.session.phase, "idle");
    assert.equal(r.sockets.length, 0);
    assert.match(describeMicProblem(error), pattern);
  }
});

test("a token that cannot be given ends the recording with its reason and releases the microphone", async () => {
  const r = rig({ token: async () => ({ ok: false, reason: "no_key", message: "The microphone needs a Deepgram key." }) });
  await r.session.start();
  assert.deepEqual(r.errors, ["The microphone needs a Deepgram key."]);
  assert.equal(r.mic.stopped, 1);
  assert.equal(r.session.phase, "idle");
  assert.equal(r.sockets.length, 0);
  assert.deepEqual(r.words, []);
  // A token request that itself fails is the same.
  const broken = rig({ token: () => Promise.reject(new Error("ipc gone")) });
  await broken.session.start();
  assert.equal(broken.errors.length, 1);
  assert.equal(broken.mic.stopped, 1);
});

test("a socket that drops mid-recording is opened once more with a fresh token, and the sound in between is not lost", async () => {
  const r = rig();
  await r.session.start();
  const first = r.sockets[0]!;
  first.fire("open");
  r.mic.onAudio(1);
  first.result("Before the drop.");
  first.fire("close");
  r.mic.onAudio(2); // heard while there is no socket
  await settle();
  assert.equal(r.tokens.count, 2, "a fresh token was asked for");
  assert.equal(r.sockets.length, 2);
  const second = r.sockets[1]!;
  second.fire("open");
  assert.deepEqual(second.sound, [2]);
  second.result("After the drop.");
  r.session.stop();
  second.fire("close");
  assert.deepEqual(r.words, ["Before the drop. After the drop."]);
  assert.deepEqual(r.errors, []);
});

test("a second drop ends the recording, keeps the words heard so far and says so; it does not try a third time", async () => {
  const r = rig();
  await r.session.start();
  r.sockets[0]!.fire("open");
  r.sockets[0]!.result("Kept words.");
  r.sockets[0]!.fire("close");
  await settle();
  r.sockets[1]!.fire("open");
  r.sockets[1]!.fire("close");
  await settle();
  assert.equal(r.sockets.length, 2);
  assert.equal(r.tokens.count, 2);
  assert.deepEqual(r.words, ["Kept words."]);
  assert.match(r.errors[0] ?? "", /connection to Deepgram was lost.*were added/);
  assert.equal(r.session.phase, "idle");
  assert.equal(r.mic.stopped, 1);
});

test("a socket that never opens is given up on after the limit, with a message, the microphone released and nothing restarted", async () => {
  const r = rig({ timing: { connectLimitMs: 25, stopWaitMs: 5_000 } });
  await r.session.start();
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(r.session.phase, "idle");
  assert.match(r.errors[0] ?? "", /did not answer in time/);
  assert.equal(r.mic.stopped, 1);
  assert.equal(r.sockets.length, 1);
  assert.ok(r.sockets[0]!.closed);
});

test("a box that goes away takes the recording with it and what was heard is dropped", async () => {
  const r = rig();
  await r.session.start();
  r.sockets[0]!.fire("open");
  r.sockets[0]!.result("Never added.");
  r.session.discard();
  assert.equal(r.session.phase, "idle");
  assert.equal(r.mic.stopped, 1);
  assert.ok(r.sockets[0]!.closed);
  r.sockets[0]!.fire("close");
  assert.deepEqual(r.words, []);
});

test("a recording can follow another on the same session", async () => {
  const r = rig();
  await r.session.start();
  r.sockets[0]!.fire("open");
  r.sockets[0]!.result("One.");
  r.session.stop();
  r.sockets[0]!.fire("close");
  await r.session.start();
  r.sockets[1]!.fire("open");
  r.sockets[1]!.result("Two.");
  r.session.stop();
  r.sockets[1]!.fire("close");
  assert.deepEqual(r.words, ["One.", "Two."]);
});

// ---- What the boxes and Settings show ----------------------------------------------------------------------------------

test("a box with the microphone shows a Speak button beside its text, and Settings says whether a key is set without showing it", async () => {
  const { useMicrophone } = await rendering.load<{ useMicrophone: (...a: unknown[]) => { busy: boolean; control: unknown } }>("src/renderer/dictation/useMicrophone.tsx");
  const Box: ComponentType = () => {
    const mic = useMicrophone({ current: null }, () => undefined);
    return createElement("div", null, createElement("textarea"), mic.control as never);
  };
  const html = rendering.html(createElement(Box));
  assert.match(html, /<textarea><\/textarea><div class="mic-row"><button type="button" class="quiet mic-button" aria-pressed="false"/);
  assert.match(html, /Speak/);
  assert.ok(!/mic-meter/.test(html), "no meter while it is not listening");

  const { DictationView } = await rendering.load<{ DictationView: ComponentType<Record<string, unknown>> }>("src/renderer/settings/DictationSection.tsx");
  const saved = rendering.html(createElement(DictationView, { status: { keySet: true, source: "settings" } }));
  assert.match(saved, /A Deepgram key is saved on this computer/);
  assert.match(saved, />Replace</);
  assert.match(saved, />Remove</);
  assert.ok(!saved.includes("remove-ask"), "Remove asks before the key goes, and the question shows only after the press");
  assert.ok(!saved.includes("problem"));
  assert.ok(!saved.includes("<input"), "a saved key shows no box until Replace");
  const unset = rendering.html(createElement(DictationView, { status: { keySet: false } }));
  assert.ok(!unset.includes("problem"), "a key not given yet is no fault: the microphone is optional");
  assert.match(unset, /needs a Deepgram key, and none is saved yet/);
  assert.match(unset, /<input id="deepgram-key" type="password"/);
  assert.ok(!/>Save</.test(unset), "the key waits for the page's Apply, not a Save of its own");
  assert.match(unset, /Member permission/);
  assert.match(unset, /Deepgram charges per minute/);
  assert.match(unset, /kept locked on this computer and never shown again/);
  assert.ok(!/>Replace</.test(unset));
  const fromFile = rendering.html(createElement(DictationView, { status: { keySet: true, source: "env-file", envFile: "C:\\app\\.env" } }));
  assert.match(fromFile, /C:\\app\\\.env/);
  assert.ok(!fromFile.includes("problem"));
  assert.match(rendering.html(createElement(DictationView, { status: null })), /Looking for the Deepgram key/);
  assert.ok(dictationStatusMessage({ keySet: true, source: "settings" }).length > 0);
});

test("Settings > Microphone holds the box still while a key is checked, says why a key was refused, and shows the box again after Replace", async () => {
  const { DictationView } = await rendering.load<{ DictationView: ComponentType<Record<string, unknown>> }>("src/renderer/settings/DictationSection.tsx");
  const checking = rendering.html(createElement(DictationView, { status: { keySet: false }, draft: "abc", checking: true }));
  assert.match(checking, /<input id="deepgram-key" type="password" autoComplete="off" spellCheck="false" disabled=""/);
  const refused = rendering.html(createElement(DictationView, { status: { keySet: false }, draft: "abc", problem: "Deepgram refused the key." }));
  assert.match(refused, /role="alert">Deepgram refused the key\./);
  const pasted = rendering.html(createElement(DictationView, { status: { keySet: true, source: "settings" }, draft: "abc" }));
  assert.match(pasted, /<input id="deepgram-key"/, "a key pasted and not applied keeps the box open");
  const replacing = rendering.html(createElement(DictationView, { status: { keySet: true, source: "settings" }, replacing: true }));
  assert.match(replacing, /<input id="deepgram-key" type="password"/);
  assert.match(replacing, />Cancel</);
  assert.match(replacing, /id="deepgram-key"[^>]*autofocus/);
});

test("the meter maps quiet to flat and speech to the middle", async () => {
  const { levelToMeter } = await rendering.load<{ levelToMeter: (rms: number) => number }>("src/renderer/dictation/useMicrophone.tsx");
  assert.equal(levelToMeter(0), 0);
  assert.equal(levelToMeter(0.001), 0);
  assert.equal(levelToMeter(1), 1);
  const speech = levelToMeter(0.05);
  assert.ok(speech > 0.3 && speech < 0.8, String(speech));
});
