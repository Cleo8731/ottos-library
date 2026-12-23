// The skip line on a concept's note page (RD-57, Q-5): shown only while Skip has lowered the concept's target, with
// "Back to normal schedule". The words name no target; with "Show retention targets" on they give the numbers too.
import { useEffect, useState } from "react";
import type { ConceptSkip } from "../../shared/review-settings.ts";
import { percentOf } from "../../shared/review.ts";
import { useShowTargets } from "../retention-targets.ts";
import "./skip-line.css";

/** The line's words. With targets on, the target now and the one it returns to ("the schedule's", when one sets it). */
export function skipWords(skip: ConceptSkip, showTargets: boolean): string {
  const base = `You skipped this before, so it comes up less often than the rest of ${skip.subjectName}.`;
  if (!showTargets) return base;
  return `${base} Its target is ${percentOf(skip.target)}; ${skip.liftedByGoal ? "the schedule's" : "the course's"} is ${percentOf(skip.normalTarget)}.`;
}

export function SkipLineView({ skip, showTargets, onBack }: { skip: ConceptSkip; showTargets: boolean; onBack: () => void }) {
  return (
    <div className="skip-line" role="status">
      <p>{skipWords(skip, showTargets)}</p>
      <button type="button" className="quiet" onClick={onBack}>
        Back to normal schedule
      </button>
    </div>
  );
}

export function SkipLine({ noteId }: { noteId: string }) {
  const [skip, setSkip] = useState<ConceptSkip | null>(null);
  const showTargets = useShowTargets();
  useEffect(() => {
    let current = true;
    void window.otto.getConceptSkip(noteId).then((s) => current && setSkip(s));
    return () => {
      current = false;
    };
  }, [noteId]);
  if (skip === null) return null;
  return <SkipLineView skip={skip} showTargets={showTargets} onBack={() => void window.otto.backToNormal(noteId).then(setSkip)} />;
}
