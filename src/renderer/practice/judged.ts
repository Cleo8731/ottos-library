// An answer that was handed in is judged by a call that can take a minute, and the user may leave the problem, or Practice, before it
// answers. The verdict is theirs to see, so it is kept above the pages (lasting.ts) until a page opens its result. The box of the same
// problem opens it at once, whichever box asked. With no such box on the page, the Practice page opens it when its lists are next shown.
import { useEffect, useRef } from "react";
import { afterLastViewer, forgetLastingUnder, lasting, setLasting, useLasting } from "../lasting.ts";

interface Judged {
  itemId: number;
  attemptId: number;
}

const WAITING = "practice/judged-not-seen";
const NONE: readonly Judged[] = [];

/**
 * An answer was judged: its result waits here until a page takes it. The attempt is over, so what the app kept of the problem's box
 * (a run's output, a failure's words) and of its hints is forgotten; the problem opened for another attempt starts from its saved work.
 */
export function answerJudged(itemId: number, attemptId: number): void {
  // Keep the pressed face and its row intact until the result replaces the answer box.
  afterLastViewer(`practice-box/${itemId}/busy`, () => {
    forgetLastingUnder(`practice-box/${itemId}/`);
    forgetLastingUnder(`practice-item/${itemId}/`);
  });
  setLasting<readonly Judged[]>(WAITING, (now) => [...now.filter((j) => j.itemId !== itemId), { itemId, attemptId }], NONE);
}

/** No box is this problem's: a result kept under it waits for the Practice page. */
const NO_BOX = 0;

/** A result changed after the user left it (a contested verdict was answered): it waits for the Practice page, which opens it again. */
export function resultChangedAway(attemptId: number): void {
  setLasting<readonly Judged[]>(WAITING, (now) => [...now.filter((j) => j.attemptId !== attemptId), { itemId: NO_BOX, attemptId }], NONE);
}

/** A result that waited to be opened again is on the page already, so it waits no longer. */
export function resultSeen(attemptId: number): void {
  setLasting<readonly Judged[]>(WAITING, (now) => (now.some((j) => j.attemptId === attemptId) ? now.filter((j) => j.attemptId !== attemptId) : now), NONE);
}

/** Takes the oldest waiting result that `mine` accepts, so it is opened once; null when there is none. */
function take(mine: (judged: Judged) => boolean): number | null {
  const found = lasting(WAITING, NONE).find(mine);
  if (found === undefined) return null;
  setLasting<readonly Judged[]>(WAITING, (now) => now.filter((j) => j !== found), NONE);
  return found.attemptId;
}

/** Opens a waiting result that `mine` accepts, now and whenever one arrives, while `ready` is true. */
function useWaitingResult(ready: boolean, mine: (judged: Judged) => boolean, open: (attemptId: number) => void): void {
  const [waiting] = useLasting(WAITING, NONE);
  const latest = useRef({ mine, open });
  latest.current = { mine, open };
  useEffect(() => {
    if (!ready) return;
    const attemptId = take(latest.current.mine);
    if (attemptId !== null) latest.current.open(attemptId);
  }, [waiting, ready]);
}

/** For a problem's box: opens the result of this problem's answer as soon as it is judged. */
export function useJudgedHere(itemId: number, open: (attemptId: number) => void): void {
  useWaitingResult(true, (j) => j.itemId === itemId, open);
}

/** For the Practice page: opens a result that was judged while its problem was not on the page, once the page is `ready` (at its lists). */
export function useJudgedAway(ready: boolean, open: (attemptId: number) => void): void {
  useWaitingResult(ready, () => true, open);
}
