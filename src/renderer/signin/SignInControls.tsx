// The sign-in to Claude, as its notification and Settings both show it: the Sign in to Claude button; while the program waits for the browser,
// a line saying so, the sign-in page's address (for a browser that did not open), a box for the code the page may show, and Cancel; and
// what the last try ended with. The container below holds the view from the main process (src/core/calls/sign-in-service.ts).
import { forgetLasting, readForWork, setLasting, useLasting } from "../lasting.ts";
import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import { SIGN_IN_CANCELLED, type SignInView } from "../../shared/sign-in.ts";
import { useWork, WorkButton } from "../WorkButton.tsx";
import "./sign-in.css";

const VIEW = "sign-in/view";

/** The view as the main process last sent it; null until the first answer. */
export function useSignIn(): SignInView | null {
  const [view] = useLasting<SignInView | null>(VIEW, null);
  useEffect(() => {
    let live = true;
    const show = (next: Promise<SignInView>): void => {
      void readForWork(next).then((v) => {
        if (live) setLasting<SignInView | null>(VIEW, v, null);
      });
    };
    show(window.otto.getSignIn());
    const stop = window.otto.onSignInChanged((next) => show(Promise.resolve(next)));
    return () => {
      live = false;
      stop();
    };
  }, []);
  return view;
}

// The browser can finish while neither Notifications nor Settings is on screen. Keep the draft only in memory,
// and listen until it is sent, cancelled or the sign-in stops waiting, even if the form unmounts.
const CODE = "sign-in/code";
let stopWatching: (() => void) | undefined;

export function setSignInCode(code: string): void {
  if (!code) {
    stopWatching?.();
    stopWatching = undefined;
    forgetLasting(CODE);
    return;
  }
  stopWatching ??= window.otto.onSignInChanged((next) => {
    if (next.run !== "waiting") setSignInCode("");
  });
  setLasting(CODE, code, "");
}

interface Props {
  view: SignInView;
  onStart: () => void;
  starting?: boolean;
  onSendCode: (code: string) => void;
  onCancel: () => void;
}

/** The buttons and lines of one sign-in, in whichever step it is at. */
export function SignInControls({ view, starting = false, onStart, onSendCode, onCancel }: Props): ReactElement {
  const [code] = useLasting(CODE, "");
  if (view.run === "waiting") {
    const send = (event: FormEvent): void => {
      event.preventDefault();
      if (code.trim() === "") return;
      onSendCode(code);
      setSignInCode("");
    };
    return (
      <div className="sign-in sign-in-waiting">
        <p role="status" className="sign-in-status">
          Sign in on claude.ai in your browser.
          {view.url !== null && (
            <>
              {" "}
              <a className="link-button" href={view.url} target="_blank" rel="noreferrer">
                Browser didn't open?
              </a>
            </>
          )}
        </p>
        <form className="sign-in-code" onSubmit={send}>
          <label htmlFor="sign-in-code">Shown a code?</label>
          <input id="sign-in-code" type="text" value={code} placeholder="Paste it here" autoComplete="off" spellCheck={false} onChange={(e) => setSignInCode(e.target.value)} />
          <button type="submit" className="quiet" disabled={code.trim() === ""}>
            Send code
          </button>
          <button type="button" className="quiet sign-in-cancel" onClick={() => {
            setSignInCode("");
            onCancel();
          }}>
            Cancel
          </button>
        </form>
      </div>
    );
  }
  return (
    <div className="sign-in">
      <WorkButton className="primary" working={starting || view.run === "finishing"} workingLabel="Checking the sign-in…" tick={false} onClick={onStart}>
        Sign in to Claude
      </WorkButton>
      {view.notice !== null && (
        <p className={view.notice.ok || view.notice.text === SIGN_IN_CANCELLED ? "sign-in-notice" : "sign-in-notice problem"} role="status">
          {view.notice.text}
        </p>
      )}
    </div>
  );
}

/** The controls wired to the main process, for a screen that only needs the view's own buttons. */
export function ConnectedSignInControls({ view }: { view: SignInView }): ReactElement {
  const start = useWork("sign-in/start", view);
  return <SignInControls view={view} starting={start.working} onStart={() => void start.run(() => window.otto.startSignIn())} onSendCode={(c) => void window.otto.sendSignInCode(c)} onCancel={() => void window.otto.cancelSignIn()} />;
}
