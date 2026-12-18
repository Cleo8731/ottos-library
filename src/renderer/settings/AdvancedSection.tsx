// Settings > Advanced: choices most people leave as they are. Each is kept in the study record
// (src/core/options.ts): how many lessons are written ahead (2 by default in the courses the app teaches,
// 0 in courses learned in class), whether Practice ladders are planned automatically (on by default), and whether the retention
// targets' numbers show beside their words (off by default).
// What each choice does is behind the question mark beside its name; a field says something in view only when what
// was typed cannot be saved. Each change waits for Apply (applying.tsx).
import { useEffect, useState } from "react";
import type { AdvancedOptions } from "../../shared/settings.ts";
import { useDraft } from "../applying.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { setShowTargets } from "../retention-targets.ts";

/** True when a field's text is a whole number from 0 up: what a count of lessons ahead accepts. */
const isCount = (text: string): boolean => text.trim() !== "" && Number.isSafeInteger(Number(text)) && Number(text) >= 0;

/** One count of lessons written ahead: its name with what it does behind a question mark, and the number. */
function AheadField({ id, name, tip, text, onChange }: { id: string; name: string; tip: string; text: string; onChange: (text: string) => void }) {
  const bad = !isCount(text);
  return (
    <div className="settings-field settings-ahead">
      <span className="settings-named">
        <label htmlFor={id}>{name}</label>
        <HelpTip label={`About: ${name}`} tip={tip} />
      </span>
      <input id={id} type="number" min={0} step={1} value={text} aria-invalid={bad} onChange={(e) => onChange(e.target.value)} />
      {bad && (
        <span className="settings-problem" role="alert">
          Enter a whole number from 0 up.
        </span>
      )}
    </div>
  );
}

/** A count's text is the same as the saved count when it says the same number. */
const sameCount = (a: string, b: string): boolean => isCount(a) && isCount(b) && Number(a) === Number(b);
const countProblem = (text: string): string | null => (isCount(text) ? null : "Enter a whole number from 0 up.");

export function AdvancedSection() {
  const [options, setOptions] = useState<AdvancedOptions | null>(null);
  useEffect(() => {
    void window.otto.getAdvanced().then(setOptions);
  }, []);
  // Each count is its field's own text, so it can be empty or half typed while it waits.
  const [ahead, setAhead] = useDraft("advanced/ahead", String(options?.lessonsAhead ?? ""), {
    name: "Lessons written ahead",
    same: sameCount,
    invalid: countProblem,
    save: async (text) => setOptions(await window.otto.setLessonsAhead(Number(text))),
  });
  const [classAhead, setClassAhead] = useDraft("advanced/class-ahead", String(options?.classLessonsAhead ?? ""), {
    name: "Lessons written ahead in courses learned in class",
    same: sameCount,
    invalid: countProblem,
    save: async (text) => setOptions(await window.otto.setClassLessonsAhead(Number(text))),
  });
  const [targets, setTargets] = useDraft("advanced/targets", options?.showRetentionTargets ?? false, {
    name: "Show retention targets",
    save: async (on) => {
      const o = await window.otto.setShowRetentionTargets(on);
      setOptions(o);
      setShowTargets(o.showRetentionTargets);
    },
  });
  const [autoLadders, setAutoLadders] = useDraft("advanced/auto-ladders", options?.autoLadders ?? true, {
    name: "Plan practice ladders automatically",
    save: async (on) => setOptions(await window.otto.setAutoLadders(on)),
  });
  if (options === null) return null;
  return (
    <>
      <div className="settings-named settings-targets">
        <label className="settings-switch">
          <input type="checkbox" checked={targets} onChange={(e) => setTargets(e.target.checked)} />
          <b>Show retention targets</b>
        </label>
        <HelpTip
          label="About: Show retention targets"
          tip={'Puts a number beside each goal level and course priority, such as "Strong (90%)". A target is the chance, out of 100, that you get a concept\'s question right on the day it comes due. The "Why" details always show the numbers.'}
        />
      </div>
      <AheadField
        id="lessons-ahead"
        name="Lessons written ahead"
        tip="In the courses the app teaches. When you open Learn, the app writes this many of the next lessons in the background, so they are ready when you get to them. Each costs one call to the model even if you never take it. Default 2."
        text={ahead}
        onChange={setAhead}
      />
      <AheadField
        id="class-lessons-ahead"
        name="Lessons written ahead in courses learned in class"
        tip="Default 0: your class teaches these courses, so their concepts reach Review and Practice without a lesson. A lesson written ahead costs one call to the model even if you never take it."
        text={classAhead}
        onChange={setClassAhead}
      />
      <div className="settings-named settings-auto-ladders">
        <label className="settings-switch">
          <input type="checkbox" checked={autoLadders} onChange={(e) => setAutoLadders(e.target.checked)} />
          <b>Plan practice ladders automatically</b>
        </label>
        <HelpTip
          label="About: Plan practice ladders automatically"
          tip="On, the app plans each section's practice ladders in the background as you study it. Off, it plans them only when you ask: after a skill's lesson, or in the course's Practice. Each section is one long call to the model. Default on."
        />
      </div>
    </>
  );
}
