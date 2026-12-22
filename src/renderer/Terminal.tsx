// A terminal in a box (the user, 2026-12-14): for work that runs programs on this computer and prints as it goes, such as building
// a course's checking container, and for Settings > Log. The lines come one under the other, as a terminal prints them, in a
// monospace face on a ground of its own, with a terminal's colours (terminal.css): a stage in bold blue, the tool's own lines in
// grey, a green tick when the work is done and a red cross when it stopped. The box is as tall as its lines up to its own height,
// or as tall as the page leaves it where a page says so; then it scrolls inside, and it keeps the newest line in view while lines
// come, unless the user has scrolled up to read.
import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import type { TermLine } from "../shared/terminal.ts";
import { forgetLasting, lasting, setLasting } from "./lasting.ts";
import "./terminal.css";

/** Within this many pixels of the bottom, the box counts as following the newest line. */
const FOLLOW_SLACK = 24;

interface BoxProps {
  /** What the box shows, for a screen reader: "Building the checking container". */
  label: string;
  /** True while the work runs: a screen reader is told of new lines. */
  running?: boolean;
  /** Something that changes when a line comes, so the box can follow it: the number of lines. */
  grows: unknown;
  /** Where the box opens: at its newest line (a terminal), or at its top. */
  opensAt?: "bottom" | "top";
  /** A log revisited across tabs can keep an older line in view until the reader returns to the bottom. */
  place?: string;
  className?: string;
  children: ReactNode;
}

/** The box with its scrolling, which a terminal of lines and Settings > Log share. */
export function TermBox({ label, running = false, grows, opensAt = "bottom", place, className, children }: BoxProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(opensAt === "bottom");
  useLayoutEffect(() => {
    if (!place || !box.current) return;
    const top = lasting<number | null>(place, null);
    following.current = top === null;
    if (top !== null) box.current.scrollTop = top;
  }, [place]);
  // Each new line is followed when the box was at its bottom before it came.
  useLayoutEffect(() => {
    const b = box.current;
    if (b !== null && following.current) b.scrollTop = b.scrollHeight;
  }, [grows]);
  return (
    <div
      ref={box}
      className={className === undefined ? "term" : `term ${className}`}
      role="log"
      aria-label={label}
      aria-live={running ? "polite" : "off"}
      tabIndex={0}
      onScroll={(e) => {
        const b = e.currentTarget;
        following.current = b.scrollHeight - b.scrollTop - b.clientHeight <= FOLLOW_SLACK;
        if (place) {
          if (following.current) forgetLasting(place);
          else setLasting(place, b.scrollTop, 0);
        }
      }}
    >
      {children}
    </div>
  );
}

const MARK: Record<TermLine["tone"], string> = { step: "==> ", out: "", ok: "✓ ", fail: "✗ " };

/** The lines of a piece of work, oldest at the top. While it runs, a cursor blinks at the end of the last line. */
export function Terminal({ lines, running, label }: { lines: readonly TermLine[]; running: boolean; label: string }): ReactElement {
  return (
    <TermBox label={label} running={running} grows={lines.length + (lines.at(-1)?.text ?? "")}>
      {lines.map((l, i) => (
        <p key={i} className={`term-line term-${l.tone}`}>
          {MARK[l.tone]}
          {l.text}
          {running && i === lines.length - 1 && <span className="term-cursor" aria-hidden="true" />}
        </p>
      ))}
      {running && lines.length === 0 && (
        <p className="term-line">
          <span className="term-cursor" aria-hidden="true" />
        </p>
      )}
    </TermBox>
  );
}
