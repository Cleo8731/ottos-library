// The words behind the "?" of a depth: the four depths, said the same way on the plan's yes page, in a course's settings and at the top
// of a lesson.

/** What each of the four depths asks of the user; `reference` is the Reference line's end, which differs by where the tip stands. */
function depthLines(reference: string) {
  return (
    <>
      <span className="tip-line">
        <b>Reference:</b> {reference}
      </span>
      <span className="tip-line">
        <b>Recognize:</b> you can say what it is.
      </span>
      <span className="tip-line">
        <b>Understand:</b> you can explain how and why.
      </span>
      <span className="tip-line">
        <b>Apply:</b> you can use it on new problems.
      </span>
    </>
  );
}

/** How far the course takes a concept, for each of the four depths: a Depth column's tip. */
export const DEPTH_TIP = (
  <>
    <span className="tip-line">How far the course takes a concept.</span>
    {depthLines("you look it up when you need it. Review never asks about it.")}
  </>
);

/** How far a lesson goes, for each of the four depths: the tip beside a lesson's depth. */
export const LESSON_DEPTH_TIP = (
  <>
    <span className="tip-line">How far this lesson goes.</span>
    {depthLines("you look it up when you need it.")}
  </>
);
