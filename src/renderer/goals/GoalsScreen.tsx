// The Goals place (RD-46): the goals and the subjects' priorities. It saves each change at once and shows why a change was
// refused, once for the whole page. The next Review opening plans again by itself (RD-17), so nothing else is told. The daily
// review time is set on the Review page, in its settings menu.
import { useShowTargets } from "../retention-targets.ts";
import "../settings/settings.css";
import { GoalsView } from "./GoalsView.tsx";
import { useGoalProgress } from "./GoalReadiness.tsx";
import { useGoalsPage } from "./use-goals-page.ts";
import { PageTitle } from "../ModeMark.tsx";
import { KeptScroll } from "../KeptScroll.tsx";

export function GoalsScreen() {
  const { page, problem, saved, actions } = useGoalsPage();
  const progress = useGoalProgress(page?.goals);
  const showTargets = useShowTargets();
  if (page === null) return null;
  return (
    <main className="screen goals-screen">
      <KeptScroll place="goals" className="panel panel-pad glass" data-design-rules="">
        {/* "Saved." or the reason a change was refused stands at the right of the title, so it never moves the page. */}
        <header className="goals-head">
          <PageTitle mode="goals">Goals</PageTitle>
          <div className="settings-status goals-status" role="status">
            {problem !== null ? <p className="settings-problem">{problem}</p> : saved ? <p>Saved.</p> : null}
          </div>
        </header>
        <GoalsView page={page} progress={progress} showTargets={showTargets} actions={actions} />
      </KeptScroll>
    </main>
  );
}
