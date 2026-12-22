// The Library's card for the formula pass (src/shared/formula-pass.ts): it asks before rewriting the maths of older notes as formulas,
// then shows how far the pass has come, and what it kept as it was. The app asks here because the pass changes the user's notes and
// spends their plan's usage: one call per note.
import { TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { modelName } from "../../shared/byline.ts";
import type { FormulaPassView } from "../../shared/formula-pass.ts";
import { PROVIDER_LABEL, providerOfModel } from "../../shared/settings.ts";
import { ICON } from "../icons.tsx";
import { FoldSummary } from "../Fold.tsx";

const notesText = (n: number): string => (n === 1 ? "1 note" : `${n} notes`);

export function FormulaPassCard() {
  const [view, setView] = useState<FormulaPassView | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.otto.getFormulaPass().then(setView);
    return window.otto.onFormulaPassChanged(setView);
  }, []);

  if (view === null || view.phase === "none") return null;
  const act = (call: () => Promise<FormulaPassView>): void => {
    setBusy(true);
    void call()
      .then(setView)
      .finally(() => setBusy(false));
  };
  const start = (): void => act(() => window.otto.startFormulaPass());
  const dismiss = (): void => act(() => window.otto.dismissFormulaPass());
  return <FormulaNotice view={view} busy={busy} start={start} dismiss={dismiss} />;
}

export function FormulaNotice({ view, busy, start, dismiss }: { view: FormulaPassView; busy: boolean; start: () => void; dismiss: () => void }) {
  const done = view.rewritten + view.unchanged + view.kept.length;
  const kept =
    view.kept.length === 0 ? null : (
      <details className="formula-kept">
        <FoldSummary>Notes left unchanged ({view.kept.length})</FoldSummary>
        <ul>
          {view.kept.map((k) => (
            <li key={k.id}>
              <b>{k.title}</b> — {k.reason}
            </li>
          ))}
        </ul>
      </details>
    );

  if (view.phase === "offer") {
    return (
      <section className="formula-card" aria-label="Write the maths of your notes as formulas">
        <div className="formula-text">
          <p className="formula-question">
            <strong>Rewrite the plain-text maths in {notesText(view.waiting)} as formulas?</strong>
          </p>
          <p className="formula-detail">
            Only the maths changes. Your notes will be backed up first.
          </p>
          <p className="formula-detail">
            This counts toward your {PROVIDER_LABEL[providerOfModel(view.model)]} usage. Each note takes one call to {modelName(view.model)} at {view.effort} effort.
          </p>
        </div>
        <div className="formula-actions">
          <button type="button" className="quiet" disabled={busy} onClick={dismiss}>
            Not now
          </button>
          <button type="button" className="primary" disabled={busy} onClick={start}>
            Rewrite the maths
          </button>
        </div>
      </section>
    );
  }

  if (view.phase === "backing-up" || view.phase === "running") {
    return (
      <section className="formula-card" aria-label="Writing the maths as formulas" aria-busy="true">
        <div className="formula-text">
          <p className="formula-question" role="status">
            {view.phase === "backing-up" ? "Backing up your notes…" : `Rewriting the maths in your notes (${done} of ${view.total})`}
          </p>
          <progress className="formula-progress" aria-label="Notes finished" max={Math.max(view.total, 1)} value={view.phase === "backing-up" ? undefined : done} />
          {kept}
        </div>
      </section>
    );
  }

  if (view.phase === "held" || view.phase === "stopped") {
    const stopped = view.phase === "stopped";
    return (
      <section className={`formula-card ${stopped ? "is-stopped" : "is-held"}`} role={stopped ? "alert" : "status"}>
        <div className="formula-text">
          <p className="formula-question">
            {stopped && <TriangleAlert {...ICON} size={15} className="banner-mark" />}
            <strong>Rewriting the maths {stopped ? "stopped" : "paused"}.</strong> {done} of {notesText(view.total)} done.
          </p>
          {view.problem !== null && <p className="formula-detail">{view.problem}</p>}
          {kept}
        </div>
        <div className="formula-actions">
          <button type="button" className="quiet" disabled={busy} onClick={dismiss}>
            Not now
          </button>
          <button type="button" className="primary" disabled={busy} onClick={start}>
            {view.phase === "held" ? "Go on anyway" : "Try again"}
          </button>
        </div>
      </section>
    );
  }

  // Done.
  return (
    <section className="formula-card is-done" role="status">
      <div className="formula-text">
        <p className="formula-question">
          <strong>{view.rewritten > 0 ? `Maths rewritten in ${notesText(view.rewritten)}.` : "No notes were rewritten."}</strong>
          {view.unchanged > 0 && ` ${notesText(view.unchanged)} had no maths to rewrite.`}
        </p>
        {kept}
      </div>
      <button type="button" className="banner-close" aria-label="Close" title="Close" disabled={busy} onClick={dismiss}>
        <X size={16} aria-hidden="true" />
      </button>
    </section>
  );
}
