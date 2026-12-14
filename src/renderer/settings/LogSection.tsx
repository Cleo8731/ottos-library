// Settings > Log: what went wrong, for finding out later why something failed (the user, 2026-12-13). One table, newest
// first: what happened in a few words, the part of the app it belongs to, and when. A row expands in place to its
// details: the reasons an answer was refused, an error's message and where it came from. The list is made in the main
// process (src/core/problem-report.ts) and read each time the tab opens; nothing here changes the record.
import { ChevronRight } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";
import type { Problem } from "../../shared/problems.ts";
import { ICON } from "../icons.tsx";
import { RowButton } from "../TableParts.tsx";

/** A row's time in the reader's own zone: the day and the time, with the year when it is not this one. */
export function whenText(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return at.toLocaleString(undefined, { day: "numeric", month: "short", ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" });
}

/** What tells one row from another while the list grows: its time and its words, and its place among rows that share both. */
function keysOf(problems: readonly Problem[]): string[] {
  const seen = new Map<string, number>();
  return problems.map((p) => {
    const base = `${p.at}|${p.where}|${p.what}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}|${n}`;
  });
}

interface ViewProps {
  /** Newest first; null while the list is being read. */
  problems: readonly Problem[] | null;
  /** The keys of the rows that are expanded. */
  open: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onAll: (keys: readonly string[], open: boolean) => void;
}

/** The table for a given list; the section below reads the list and keeps which rows are expanded. */
export function LogView({ problems, open, onToggle, onAll }: ViewProps): ReactElement | null {
  if (problems === null) return null;
  if (problems.length === 0) return <p className="settings-log-none">Nothing has gone wrong.</p>;
  const keys = keysOf(problems);
  const allOpen = keys.every((k) => open.has(k));
  return (
    <div className="settings-models settings-log">
      <table className="plan-table">
        <thead>
          <tr>
            <th scope="col" className="plan-col-name">
              <button type="button" className="plan-all-chev" aria-expanded={allOpen} aria-label={allOpen ? "Collapse all rows" : "Expand all rows"} title={allOpen ? "Collapse all" : "Expand all"} onClick={() => onAll(keys, !allOpen)}>
                <ChevronRight {...ICON} size={16} className="chev" />
              </button>
              What went wrong
            </th>
            <th scope="col">Where</th>
            <th scope="col">When</th>
          </tr>
        </thead>
        <tbody>
          {problems.map((p, i) => {
            const key = keys[i] ?? "";
            const isOpen = open.has(key);
            return [
              <tr key={key} className={isOpen ? "settings-log-row is-open" : "settings-log-row"}>
                <th scope="row" className="plan-name">
                  <RowButton open={isOpen} onToggle={() => onToggle(key)}>
                    <span className="name">{p.what}</span>
                  </RowButton>
                </th>
                <td className="settings-log-where">{p.where}</td>
                <td className="settings-log-when">{whenText(p.at)}</td>
              </tr>,
              isOpen && (
                <tr key={`${key}|detail`} className="settings-log-detail">
                  <td colSpan={3}>
                    {p.lines.map((line, n) => (
                      <p key={n}>{line}</p>
                    ))}
                  </td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

export function LogSection() {
  const [problems, setProblems] = useState<Problem[] | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    void window.otto.getProblems().then(setProblems);
  }, []);
  return (
    <LogView
      problems={problems}
      open={open}
      onToggle={(key) =>
        setOpen((now) => {
          const next = new Set(now);
          if (!next.delete(key)) next.add(key);
          return next;
        })
      }
      onAll={(keys, show) => setOpen(show ? new Set(keys) : new Set())}
    />
  );
}
