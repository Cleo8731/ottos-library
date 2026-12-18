// A typed text kept as the user types it (Report back and the answer box): saved a short while after they stop, once more when the box
// closes, and at once when something is about to read it (a hint, Submit): `useKept` gives back a function that saves what is typed now.
import { useCallback, useEffect, useRef } from "react";

/**
 * Keeps a text as the user types it, a short while after they stop, and once more when the form closes. The function it returns saves the
 * latest text at once, when it differs from what was last saved, and resolves once that save is done. `save` may change from one drawing to
 * the next; the latest one is used, so a new function at each drawing neither saves early nor cuts the wait short.
 */
export function useKept(value: string, initial: string, save: (v: string) => unknown): () => Promise<void> {
  const last = useRef(initial);
  const latest = useRef(value);
  latest.current = value;
  const saver = useRef(save);
  saver.current = save;
  const keep = useCallback(async (v: string): Promise<void> => {
    if (v === last.current) return;
    last.current = v;
    await saver.current(v);
  }, []);
  useEffect(() => {
    const wait = setTimeout(() => void keep(value), 500);
    return () => clearTimeout(wait);
  }, [value, keep]);
  useEffect(
    () => () => {
      void keep(latest.current);
    },
    [keep],
  );
  return useCallback(() => keep(latest.current), [keep]);
}
