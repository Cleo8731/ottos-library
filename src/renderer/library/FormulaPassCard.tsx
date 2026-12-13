// The Library's card for the formula pass (src/shared/formula-pass.ts): it asks before rewriting the maths of older notes as formulas,
// then shows how far the pass has come, and what it kept as it was. The app asks here because the pass changes the user's notes and
// spends their plan's usage: one call per note.
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { modelName } from "../../shared/byline.ts";
import type { FormulaPassView } from "../../shared/formula-pass.ts";
import { PROVIDER_LABEL, providerOfModel } from "../../shared/settings.ts";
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
  const done = view.rewritten + view.unchanged + view.kept.length;
  const kept =
    view.kept.length === 0 ? null : (
      <details className="formula-kept">
        <FoldSummary>{notesText(view.kept.length)} kept as they were</FoldSummary>
        <ul>
          {view.kept.map((k) => (
            <li key={k.id}>
              {k.title} ({k.id}): {k.reason}.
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
            <strong>{notesText(view.waiting)} show their maths as plain text.</strong> Rewrite it as formulas, like the ones in lessons?
          </p>
          <p className="formula-detail">
            Only the maths changes: every word, number, citation and link stays as it is, and code checks each note before it is saved. The app takes a
            backup first, then makes one call per note to {modelName(view.model)} at {view.effort} effort, which counts toward your {PROVIDER_LABEL[providerOfModel(view.model)]} usage.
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
          <p className="formula-question">
            {view.phase === "backing-up" ? "Taking a backup before the formula pass…" : `Writing the maths as formulas: ${done} of ${notesText(view.total)} done.`}
          </p>
          <progress className="formula-progress" max={Math.max(view.total, 1)} value={done} />
          {kept}
        </div>
      </section>
    );
  }

  if (view.phase === "held" || view.phase === "stopped") {
    return (
      <section className="formula-card is-stopped" aria-label="The formula pass stopped">
        <div className="formula-text">
          <p className="formula-question">
            {view.phase === "held" ? "The formula pass is waiting" : "The formula pass stopped"}: {done} of {notesText(view.total)} done.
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
    <section className="formula-card is-done" aria-label="The formula pass is done">
      <div className="formula-text">
        <p className="formula-question">
          <strong>The formula pass is done.</strong> {notesText(view.rewritten)} now {view.rewritten === 1 ? "shows its" : "show their"} maths as formulas
          {view.unchanged > 0 ? `; ${notesText(view.unchanged)} had no maths to rewrite` : ""}.
        </p>
        {kept}
      </div>
      <button type="button" className="banner-close" aria-label="Close" title="Close" disabled={busy} onClick={dismiss}>
        <X size={16} aria-hidden="true" />
      </button>
    </section>
  );
}
