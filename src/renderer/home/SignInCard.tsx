// Home's card when Claude is signed out: why it matters, and the Sign in to Claude button. It shows while the sign-in runs too, so the
// waiting line and the code box are on it, and goes away once Claude is signed in. It sits with the other banners that need the user.
// The welcome page shows the same card, with what waits there for the sign-in: the courses' plans.
import type { ReactElement } from "react";
import { signInNeedsYou, type SignInView } from "../../shared/sign-in.ts";
import { ConnectedSignInControls, useSignIn } from "../signin/SignInControls.tsx";
import "../goals/goals.css";

const NOT_SIGNED_IN = "Claude isn't signed in.";

/** What cannot happen until the user signs in, as Home says it. */
const WAITS_ON_HOME = "Lessons, questions and practice problems can't be written until you sign in.";

/** The card for a given view; null when nothing needs the user. `waits` says what cannot happen until then, on the page the card is on. */
export function SignInCardView({ view, controls, waits = WAITS_ON_HOME }: { view: SignInView; controls: ReactElement; waits?: string }): ReactElement | null {
  if (!signInNeedsYou(view)) return null;
  // The plain reason says no more than the card's own words; any other (a sign-in without the subscription, a check that could
  // not run) stands in their place.
  const why = view.status === "signed_out" && view.reason !== null && view.reason !== NOT_SIGNED_IN ? view.reason : NOT_SIGNED_IN;
  return (
    <div className="goal-banners">
      <section className="goal-banner sign-in-banner" aria-label="Claude is not signed in">
        <p className="goal-banner-question">
          {why} {waits}
        </p>
        {controls}
      </section>
    </div>
  );
}

export function SignInCard({ waits }: { waits?: string }): ReactElement | null {
  const view = useSignIn();
  if (view === null) return null;
  return <SignInCardView view={view} controls={<ConnectedSignInControls view={view} />} {...(waits === undefined ? {} : { waits })} />;
}
