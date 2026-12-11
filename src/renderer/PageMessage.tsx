// What a page says when it has nothing to show or nothing left to do: one sentence, centred under the page's title, in the
// title's own face; a quieter line under it for what the sentence cannot say; and a row of buttons when there is something to
// do about it. Every page says it this way (the user, 2026-12-10: the pages' "nothing to do yet" screens "should all look
// something like Review's version"), so the user reads "nothing here" the same way everywhere. Its styles are in styles.css
// (.page-message).
// A box or a column that is empty inside a page that has other things says so in one plain line instead (design rules, 0.5).
import type { ReactElement, ReactNode } from "react";

interface Props {
  /** The one sentence, such as "Nothing is due for review today." */
  title: string;
  /** What assistive technology calls this part, when the sentence is not a good name for it. */
  label?: string | undefined;
  /** The quieter lines and the buttons under the sentence. */
  children?: ReactNode;
  className?: string | undefined;
}

export function PageMessage({ title, label, children, className }: Props): ReactElement {
  return (
    <section className={className === undefined ? "page-message" : `page-message ${className}`} aria-label={label ?? title}>
      <p className="page-message-title">{title}</p>
      {children}
    </section>
  );
}
