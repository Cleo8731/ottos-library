// The Goals place (RD-46): the goals and the subjects' priorities. It saves each change at once and shows why a change was
// refused, once for the whole page. The next Review opening plans again by itself (RD-17), so nothing else is told. The daily
// review time is set on the Review page, in its settings menu.
import { useShowTargets } from "../retention-targets.ts";
import "../settings/settings.css";
import { GoalsView } from "./GoalsView.tsx";
import { useGoalProgress } from "./GoalReadiness.tsx";
import { useGoalsPage } from "./use-goals-page.ts";
import { PageTitle } from "../ModeMark.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { KeptScroll } from "../KeptScroll.tsx";

export function GoalsScreen() {
  const { page, problem, reload, actions } = useGoalsPage();
  const progress = useGoalProgress(page?.goals);
  const showTargets = useShowTargets();
  return (
    <main className="screen goals-screen">
      <KeptScroll place={page && "goals"} className="panel panel-pad glass" data-design-rules="">
        <PageTitle mode="goals">Goals</PageTitle>
        {page === null ? (
          <PageMessage title={problem ?? "Loading your goals and courses…"}>
            {problem && <button type="button" className="quiet" onClick={reload}>Try again</button>}
          </PageMessage>
        ) : (
          <GoalsView page={page} progress={progress} showTargets={showTargets} actions={actions} />
        )}
      </KeptScroll>
      {page && problem && <p role="alert" className="goals-notice">{problem}</p>}
    </main>
  );
}
