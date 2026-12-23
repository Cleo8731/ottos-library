// "Any exams or interviews to prepare for?" on a course being made (the user, 2026-12-22 and 2026-12-23): a box to describe one in, and Add
// schedule. Its name, kind, date and level stand open under the box, filled in from the words, so the user sees what was made of them and can
// change it. It becomes a practice schedule once the course's plan is confirmed.
import { Plus, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { KIND_PRESETS } from "../../shared/goals.ts";
import { HelpTip } from "../HelpTip.tsx";
import { ICON } from "../icons.tsx";
import { KindChoice, LevelChoice } from "../practice/ScheduleChoices.tsx";
import { RemoveAsk, useRemoveAsk } from "../RemoveAsk.tsx";
import type { CoursePrepares, FormPrepare } from "./course-prepares.ts";

const ABOUT =
  "Each one becomes a practice schedule. Once you confirm the course's plan, you check which skills it covers, and the app plans your practice for it. It does not change what the course holds or how deep it goes.";

export function PreparesPart({ code, prepares }: { code: string; prepares: CoursePrepares }) {
  const own = prepares.written.filter((p) => p.course === code);
  const words = prepares.words[code] ?? "";
  // One just added takes the keyboard to its name, the first thing the user may want to change.
  const list = useRef<HTMLDivElement>(null);
  const count = useRef(own.length);
  useLayoutEffect(() => {
    if (own.length > count.current) {
      const name = list.current?.querySelector<HTMLInputElement>(".course-prepare:last-child input[type=text]");
      name?.focus({ preventScroll: true });
      // The page's bar at the foot would hide a name brought only just into view.
      name?.scrollIntoView({ block: "center" });
    }
    count.current = own.length;
  }, [own.length]);
  return (
    <div className="course-prepares">
      <h4 className="with-tip">
        <label htmlFor={`prepare-words-${code}`}>Any exams or interviews to prepare for? Describe them below.</label>
        <HelpTip label="About: exams and interviews" tip={ABOUT} place="below-end" />
      </h4>
      <textarea
        id={`prepare-words-${code}`}
        rows={2}
        value={words}
        onChange={(e) => prepares.type(code, e.target.value)}
        placeholder="For example: The final exam is on May 6 and covers every chapter."
      />
      <button type="button" className="quiet small" disabled={words.trim() === ""} onClick={() => prepares.add(code)}>
        <Plus {...ICON} size={14} aria-hidden="true" />
        Add schedule
      </button>
      {own.length > 0 && (
        <div className="course-prepare-list" ref={list}>
          {own.map((p) => (
            <Prepare key={p.key} it={p} prepares={prepares} />
          ))}
        </div>
      )}
    </div>
  );
}

function Prepare({ it, prepares }: { it: FormPrepare; prepares: CoursePrepares }) {
  const removal = useRemoveAsk();
  const id = `prepare-${it.key}`;
  const set = (change: Partial<FormPrepare>): void => prepares.change(it.key, change);
  return (
    <div className="course-prepare" role="group" aria-label={it.name.trim() === "" ? "New schedule" : `New schedule: ${it.name.trim()}`}>
      <div className="course-prepare-head">
        <input type="text" id={`${id}-name`} aria-label="Its name" value={it.name} placeholder="Name" onChange={(e) => set({ name: e.target.value })} />
        <label htmlFor={`${id}-date`}>Date (optional)</label>
        <input type="date" id={`${id}-date`} min={prepares.today} value={it.dueDate ?? ""} onChange={(e) => set({ dueDate: e.target.value === "" ? null : e.target.value })} />
        {!removal.asking && (
          <button ref={removal.opener} type="button" className="quiet small" aria-label="Remove this schedule" title="Remove this schedule" onClick={removal.ask}>
            <X {...ICON} size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      {removal.asking && <RemoveAsk question="Remove this schedule and what you wrote for it?" onKeep={removal.keep} onRemove={() => prepares.remove(it.key)} />}
      <label className="visually-hidden" htmlFor={`${id}-covers`}>
        What it covers
      </label>
      <textarea id={`${id}-covers`} rows={2} value={it.description} placeholder="What it covers (optional)" onChange={(e) => set({ description: e.target.value })} />
      <KindChoice name={`${id}-kind`} kind={it.kind} onChange={(kind) => set({ kind, level: KIND_PRESETS[kind].level })} />
      <LevelChoice name={`${id}-level`} level={it.level} onChange={(level) => set({ level })} />
    </div>
  );
}
