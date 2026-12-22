// Signing in to Claude from the app. It keeps what the window shows (SignInView), looks at the sign-in with `claude auth status`
// (sign-in.ts), and runs the sign-in itself: the Claude Code program that ships inside the app, as `claude auth login --claudeai`.
//
// How that program behaves with no terminal (read from the program's own code in the Agent SDK's platform package, and its
// `--help`; the program was not run, because a login replaces the sign-in that the user's other Claude tools share):
//  - it starts a small web listener on this computer and opens the user's browser at claude.ai's sign-in page; when the page is
//    done it calls the listener back, and the program finishes by itself;
//  - it prints "Opening browser to sign in…", then "If the browser didn't open, visit:" and the address, then the prompt
//    "Paste code here if prompted >", and reads lines from its input: a line with the code the page shows ends the wait the same way;
//  - with no terminal it does not give up when its input closes, so the input stays open here only to pass on a pasted code;
//  - it prints "Login successful." and exits 0, or prints "Couldn't log in: ..." and exits 1.
import { SIGN_IN_CANCELLED, type SignInView } from "../../shared/sign-in.ts";
import { lastOutputLine, quoteLine, stripEscapes, type ProcessStarter } from "../process.ts";
import { cleanEnv } from "./env.ts";
import { checkSignIn, claudeProgram, type SignInStatus } from "./sign-in.ts";

/**
 * How long a sign-in may wait before the app stops it. A guard against a browser tab nobody finishes, not a limit on what the
 * user gets. A person signing in takes about 1 to 2 minutes (the page, maybe an email code or two-step check); nothing was signed
 * in while this was built, so 10 minutes is a guess that sits far above that.
 */
export const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

/** What the app runs: the subscription sign-in (--claudeai), which is also what the check needs (checkSignIn wants claude.ai). */
export const SIGN_IN_ARGS: readonly string[] = ["auth", "login", "--claudeai"];

export interface SignInServiceDeps {
  /** Looks at the sign-in; `checkSignIn` in the app. */
  check?: () => Promise<SignInStatus>;
  start: ProcessStarter;
  /** The program that signs in; the Claude Code inside the app. */
  program?: string;
  /** The environment the program runs in. */
  env?: () => Record<string, string>;
  timeoutMs?: number;
  /** Called after every change of the view. */
  onChange?: (view: SignInView) => void;
}

/** The address in the program's output: the target of a link it printed (OSC 8), else the first https address in the plain text. */
export function signInUrlOf(output: string): string | null {
  const link = /\x1b\]8;[^;\x07\x1b]*;(https:\/\/[^\x07\x1b]+)(?:\x07|\x1b\\)/.exec(output);
  if (link?.[1] !== undefined) return link[1];
  return /https:\/\/[^\s\x1b\x07]+/.exec(stripEscapes(output))?.[0] ?? null;
}

export class SignInService {
  private view_: SignInView = { status: "unknown", reason: null, run: "idle", url: null, notice: null };
  private readonly check: () => Promise<SignInStatus>;
  private readonly program: string;
  private readonly env: () => Record<string, string>;
  private readonly timeoutMs: number;
  private readonly start_: ProcessStarter;
  private readonly onChange: ((view: SignInView) => void) | undefined;
  private process: { write(text: string): void; kill(): void } | undefined;
  private cancelled = false;
  /** A look (`claude auth status`) is out. */
  private looking = false;

  constructor(deps: SignInServiceDeps) {
    this.check = deps.check ?? (() => checkSignIn());
    this.program = deps.program ?? claudeProgram();
    this.env = deps.env ?? (() => cleanEnv(process.env));
    this.timeoutMs = deps.timeoutMs ?? SIGN_IN_TIMEOUT_MS;
    this.start_ = deps.start;
    this.onChange = deps.onChange;
  }

  view(): SignInView {
    return this.view_;
  }

  private set(change: Partial<SignInView>): void {
    this.view_ = { ...this.view_, ...change };
    this.onChange?.(this.view_);
  }

  /** Looks at the sign-in with `claude auth status`. */
  async checkNow(): Promise<SignInView> {
    this.set({ status: "checking" });
    await this.look();
    return this.view_;
  }

  /**
   * Looks again without saying so, for a user who signed in outside the app (in a terminal, say): the app calls this when its window
   * comes back to the front. It looks only while Claude reads as signed out, with no sign-in running and no look out: a signed-in
   * Claude needs no look, and a sign-in the app runs looks at its own end.
   */
  async lookAgain(): Promise<void> {
    if (this.view_.status !== "signed_out" || this.view_.run !== "idle" || this.looking) return;
    await this.look();
  }

  private async look(): Promise<SignInStatus> {
    let result: SignInStatus;
    this.looking = true;
    try {
      result = await this.check();
    } catch (e) {
      result = { signedIn: false, reason: `Could not check the sign-in. ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      this.looking = false;
    }
    this.set(result.signedIn ? { status: "signed_in", reason: null } : { status: "signed_out", reason: result.reason });
    return result;
  }

  /** Starts the sign-in; the program opens the user's browser. Does nothing while a sign-in already runs. */
  start(): void {
    if (this.view_.run !== "idle") return;
    this.cancelled = false;
    this.set({ run: "waiting", url: null, notice: null });
    const handle = this.start_(this.program, SIGN_IN_ARGS, { env: this.env(), stdin: "open" });
    this.process = handle;
    let output = "";
    handle.onOutput((text) => {
      output += text;
      if (this.view_.url === null) {
        const url = signInUrlOf(output);
        if (url !== null) this.set({ url });
      }
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      handle.kill();
    }, this.timeoutMs);
    void handle.exited.then(async (exit) => {
      clearTimeout(timer);
      this.process = undefined;
      this.set({ run: "finishing" });
      // Whatever ended the program, the sign-in is looked at again: the login may have been saved even when the program said otherwise.
      const result = await this.look();
      let notice: { ok: boolean; text: string };
      if (result.signedIn) notice = { ok: true, text: "Signed in to Claude." };
      else if (this.cancelled) notice = { ok: false, text: SIGN_IN_CANCELLED };
      else if (timedOut) notice = { ok: false, text: `The sign-in took longer than ${Math.round(this.timeoutMs / 60_000)} minutes, so the app stopped it.` };
      else if (exit.startError !== undefined) notice = { ok: false, text: "The app could not start Claude's sign-in." };
      else if (exit.code === 0) notice = { ok: false, text: result.reason };
      else {
        const last = lastOutputLine(output);
        notice = { ok: false, text: `The sign-in didn't work.${last === null ? "" : ` Claude said: ${quoteLine(last)}`}` };
      }
      this.set({ run: "idle", url: null, notice });
    });
  }

  /** Sends the code the sign-in page showed to the program, as the line it waits for. */
  sendCode(code: string): void {
    const line = code.trim();
    if (this.view_.run !== "waiting" || line === "" || /[\r\n]/.test(line)) return;
    this.process?.write(`${line}\n`);
  }

  /** Stops a sign-in that is waiting. */
  cancel(): void {
    if (this.view_.run !== "waiting") return;
    this.cancelled = true;
    this.process?.kill();
  }
}
