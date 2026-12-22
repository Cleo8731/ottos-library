// The ladders of a course's Practice, section by section: each entry with its way of practising and its rungs, and each section with
// the buttons that plan its ladders. A concept added after the plan shows the way the app proposed for it, with a menu that changes it.
// An entry not yet tried shows the rung it starts on, with a menu that changes it. Shown in the Practice settings window and on the
// course's Practice page once the Practice plan has had its yes.
import { useApplyFirst, useDraft } from "../applying.tsx";
import { Fold } from "../Fold.tsx";
import { RetryBanner } from "../courses/RetryBanner.tsx";
import { FloatTip } from "../HoverNote.tsx";
import { RowState, type RowTone } from "../TableParts.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { RUNG_KIND_LABEL, type EntryLadderView, type EntryStartView, type RungView, type SectionLaddersView, type SubjectPracticeView } from "../../shared/practice.ts";

/** What Plan it now does, said behind its "?" wherever it stands: a section's ladders, a skill's row, the page after a skill's lesson. */
export const PLAN_IT_NOW_ABOUT = "Plans any missing ladders in this section, including skills you haven’t started. This can take a few minutes.";

/** A section's state, said in a tag after its name. A section whose ladders are planned has none: that is the usual state. */
const STATE: Partial<Record<SectionLaddersView["status"], { text: string; tone: RowTone }>> = {
  not_planned: { text: "Not planned yet", tone: "wait" },
  waiting: { text: "Waiting", tone: "wait" },
  planning: { text: "Planning", tone: "changed" },
  failed: { text: "Planning failed", tone: "bad" },
};

/** `inWindow`: the ladders are a card of the Practice settings window, with a card's heading. */
export function PracticeLadders({ practice, inWindow = false, courseName }: { practice: SubjectPracticeView; inWindow?: boolean; courseName?: string | undefined }) {
  if (practice.sections.length === 0) return null;
  return (
    <section className={inWindow ? "practice-ladders settings-window-section" : "practice-ladders"} aria-label="The ladders">
      {inWindow ? (
        <h3>The ladders</h3>
      ) : (
        <p className="setup-ask">
          <span className="field-label">The ladders</span>
        </p>
      )}
      <FailedSections sections={practice.sections.filter((s) => s.status === "failed").map((s) => ({ subject: practice.subject, section: s.section }))} />
      <div className="ladder-list">
        {practice.sections.map((s) => (
          <SectionLadders key={s.section} practice={practice} section={s} courseName={courseName} />
        ))}
      </div>
    </section>
  );
}

/** Several skills may share the same failed section plan. */
export function FailedSections({ sections }: { sections: { subject: string; section: string }[] }) {
  const failed = [...new Map(sections.map((s) => [`${s.subject}/${s.section}`, s])).values()];
  const retry = useWork(`ladders-retry/${JSON.stringify(failed)}`);
  const applyFirst = useApplyFirst();
  if (failed.length < 2) return null;
  return (
    <RetryBanner text={`${failed.length} sections could not be planned`}>
      <WorkButton className="quiet" working={retry.working} workingLabel="Planning…" tick={false}
        onClick={() => void retry.run(() => window.otto.retryPracticeSections(failed), applyFirst)}>
        Try all again
      </WorkButton>
      {retry.error !== null && <WorkError>{retry.error}</WorkError>}
    </RetryBanner>
  );
}

function SectionLadders({ practice, section, courseName }: { practice: SubjectPracticeView; section: SectionLaddersView; courseName: string | undefined }) {
  const { subject } = practice;
  const busy = section.status === "planning";
  const missing = section.entries.some((e) => e.rungs === null || e.rungs.length < (e.target ?? 1));
  const planMissing = useWork(`ladders-missing/${practice.subject}/${section.section}`);
  const planAll = useWork(`ladders-all/${practice.subject}/${section.section}`);
  const applyFirst = useApplyFirst();
  const planFailure = planMissing.error ?? planAll.error;
  const state = STATE[section.status];
  const planLabel = section.status === "failed" ? "Try again" : "Plan it now";
  return (
    <Fold
      id={`practice/${subject}/ladders/${section.section}`}
      group={`practice/${subject}/ladders`}
      heading="h4"
      className="ladder-section"
      title={
        <>
          {section.section}
          <span className="count">({section.entries.length})</span>
          {state !== undefined && <RowState tone={state.tone}>{state.text}</RowState>}
        </>
      }
    >
      {section.note !== null && <p className={section.status === "failed" ? "problem" : "muted"}>{section.note}</p>}
      {section.status === "waiting" && section.note === null && <p className="muted">These ladders are planned when you start this section.</p>}
      <div className="button-row">
        {/* Plan it now (Try again, once it failed) plans only the entries that have no ladder; Plan this section again plans every entry
            of the section again. */}
        {missing && (
          <WorkButton className="quiet small" working={busy || planMissing.working} workingLabel="Planning…" tick={false} disabled={planAll.working} onClick={() => void planMissing.run(() => window.otto.planPracticeSection(subject, section.section, "missing"), applyFirst)}>
            {planLabel}
          </WorkButton>
        )}
        {missing && <FloatTip label={`About: ${planLabel}`} tip={PLAN_IT_NOW_ABOUT} />}
        {(!missing || section.entries.some((e) => e.rungs !== null)) && (
          <WorkButton className="quiet small" working={(busy && !missing) || planAll.working} workingLabel="Planning…" tick={false} disabled={busy || planMissing.working} onClick={() => void planAll.run(() => window.otto.planPracticeSection(subject, section.section, "all"), applyFirst)}>
            Plan this section again
          </WorkButton>
        )}
      </div>
      {planFailure !== null && <WorkError>{planFailure}</WorkError>}
      <ul>
        {section.entries.map((e) => (
          <EntryLadder key={e.key} practice={practice} entry={e} courseName={courseName} />
        ))}
      </ul>
    </Fold>
  );
}

function EntryLadder({ practice, entry: full, courseName }: { practice: SubjectPracticeView; entry: EntryLadderView; courseName: string | undefined }) {
  const { subject } = practice;
  const name = courseName ? `${full.title} (${courseName})` : full.title;
  const [recipe, changeRecipe, problem] = useDraft(`practice/${subject}/method/${full.key}`, "", {
    name: `How to practise ${name}`,
    save: (preset) => window.otto.setEntryRecipe(subject, full.key, preset),
  });
  // This course's ladder: a skill another course needs higher keeps its rungs above this course's target, which this page leaves out.
  const entry = full.rungs !== null && full.target !== null && full.target < full.rungs.length ? { ...full, rungs: full.rungs.slice(0, full.target) } : full;
  return (
    <li className="ladder-entry">
      <p className="ladder-entry-name">
        {entry.title}
        {entry.kind === "capstone" && <span className="chip">capstone</span>}
        {entry.rungs === null && <RowState tone="wait">Not planned yet</RowState>}
      </p>
      <p className="ladder-recipe muted">{entry.recipeText}</p>
      {entry.recipeProposed && (
        <div className="refined button-row" role="status">
          <p>You added this concept after the plan, so the app proposed this way to practise it.</p>
          <label className="depth">
            <span className="visually-hidden">How {entry.title} is practised</span>
            <select value={recipe} onChange={(e) => changeRecipe(e.target.value)}>
              <option value="" disabled>
                Change how it is practised…
              </option>
              {practice.presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {recipe === "" ? (
            <button type="button" className="quiet small" onClick={() => void window.otto.dismissRecipeNotice(subject, entry.key)}>
              Keep it
            </button>
          ) : (
            <button type="button" className="link-button" onClick={() => changeRecipe("")}>Default</button>
          )}
          {problem !== null && <WorkError>{problem}</WorkError>}
        </div>
      )}
      {entry.start !== null && entry.rungs !== null && <EntryStart name={name} subject={subject} entry={entry} start={entry.start} rungs={entry.rungs} />}
      {/* A rung is one line of a small table: its number, its kind, then what it asks. */}
      {entry.rungs !== null && (
        <ol className="ladder-rungs">
          {entry.rungs.map((r) => (
            <li key={r.number}>
              <span className="ladder-rung-number">
                <span className="visually-hidden">Rung </span>
                {r.number}
              </span>
              <span className="ladder-rung-kind">{RUNG_KIND_LABEL[r.kind]}</span>
              <ul>
                {r.items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

/**
 * The rung an entry starts on, as a menu of its rungs. The app's reason for a start above rung 1 is behind the "?". A start the user
 * changed has the tag and the way back to the app's suggestion, as a changed model has in Settings.
 */
function EntryStart({ subject, entry, start, rungs, name }: { name: string; subject: string; entry: EntryLadderView; start: EntryStartView; rungs: readonly RungView[] }) {
  const id = `start-${subject}-${entry.key}`;
  // In the Practice settings window the start waits for Apply (applying.tsx); on the course's page it is saved at once. The app's
  // suggestion is saved as no choice of the user's.
  const [rung, setRung] = useDraft(`practice/${subject}/start/${entry.key}`, start.rung, {
    name: `Starting rung for ${name}`,
    save: (n) => window.otto.setEntryStart(subject, entry.key, n === start.suggested ? null : n),
  });
  const changed = rung !== start.suggested;
  return (
    <p className="ladder-start">
      <label htmlFor={id}>Starts on</label>
      <select id={id} aria-label={`Starting rung for ${name}`} value={rung} onChange={(e) => setRung(Number(e.target.value))}>
        {rungs.map((r) => (
          <option key={r.number} value={r.number}>
            Rung {r.number}, {RUNG_KIND_LABEL[r.kind]}
          </option>
        ))}
      </select>
      {start.reason !== "" && <FloatTip label={`Why ${entry.title} starts on rung ${start.suggested}`} tip={start.reason} />}
      {changed && <RowState tone="changed">Changed</RowState>}
      {changed && (
        <button type="button" className="link-button" title={`Back to rung ${start.suggested}`} onClick={() => setRung(start.suggested)}>
          Default
        </button>
      )}
    </p>
  );
}
