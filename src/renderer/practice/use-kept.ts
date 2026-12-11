// A typed text kept as the user types it (Report back and the answer box): saved a short while after they stop, and once more when the box closes.
import { useCallback, useEffect, useRef } from "react";

/** Keeps a text as the user types it, a short while after they stop, and once more when the form closes. */
export function useKept(value: string, initial: string, save: (v: string) => void): void {
  const last = useRef(initial);
  const latest = useRef(value);
  latest.current = value;
  const keep = useCallback(
    (v: string): void => {
      if (v === last.current) return;
      last.current = v;
      save(v);
    },
    [save],
  );
  useEffect(() => {
    const wait = setTimeout(() => keep(value), 500);
    return () => clearTimeout(wait);
  }, [value, keep]);
  useEffect(
    () => () => {
      keep(latest.current);
    },
    [keep],
  );
}
