// Settings > Log: what went wrong, for finding out later why something failed (the user, 2026-12-13). It is drawn as a terminal's
// log (the user, 2026-12-14): a box of lines that reaches down to the page's bottom edge, oldest at the top and newest at the
// bottom, where it opens. Each line is the date and time, the part of the app, and what happened, each in its own colour; its
// details (the reasons an answer was refused, an error's message and where it came from) follow on the lines under it, set in. The list is made in the main process (src/core/problem-report.ts) and
// read each time the tab opens; nothing here changes the record.
import { useEffect, useState, type ReactElement } from "react";
import type { Problem } from "../../shared/problems.ts";
import { TermBox } from "../Terminal.tsx";

const two = (n: number): string => String(n).padStart(2, "0");

/** A line's time as a log writes it, in the reader's own zone: "2026-12-13 14:02:11". */
export function logTime(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
}

/** The log for a given list, newest first as the main process gives it; null while the list is being read. */
export function LogView({ problems }: { problems: readonly Problem[] | null }): ReactElement | null {
  if (problems === null) return null;
  if (problems.length === 0) return <p className="settings-log-none">Nothing has gone wrong.</p>;
  const oldestFirst = [...problems].reverse();
  return (
    <TermBox label="What went wrong" grows={problems.length} className="settings-term" place="scroll/settings/log/entries">
      {oldestFirst.map((p, i) => (
        <div key={i} className="log-entry">
          <p className="log-head">
            <span className="log-time">{logTime(p.at)}</span> <span className="log-where">{p.where}</span> <span className="log-what">{p.what}</span>
          </p>
          {p.lines.map((line, n) => (
            <p key={n} className="log-detail">
              {line}
            </p>
          ))}
        </div>
      ))}
    </TermBox>
  );
}

export function LogSection() {
  const [problems, setProblems] = useState<Problem[] | null>(null);
  useEffect(() => {
    void window.otto.getProblems().then(setProblems);
  }, []);
  return <LogView problems={problems} />;
}
