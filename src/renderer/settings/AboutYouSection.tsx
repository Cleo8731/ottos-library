// Settings > About you (M2): the paragraph the user wrote about themselves at the first run, for them to change.
// The app reads it with every course plan, note, lesson, question and problem it writes, so it must be able to follow
// the user's life. A change is saved as it is typed, as the other settings are: there is no Save button. Words too
// long to save are refused with a plain message, never cut, and are kept above the page until they fit.
import { useEffect, useState } from "react";
import { ABOUT_ME_EXAMPLE } from "../../shared/first-run.ts";
import { aboutMeTooLong } from "../../shared/input-caps.ts";
import { HelpTip } from "../HelpTip.tsx";
import { useLasting } from "../lasting.ts";

/** The tab's content: the question, what the answer is used for behind its question mark, and the box. */
export function AboutYouView({ text, onChange }: { text: string; onChange?: (text: string) => void }) {
  const problem = aboutMeTooLong(text);
  return (
    <div className="settings-field settings-about">
      <span className="settings-named">
        <label htmlFor="about-you">What should the app know about you?</label>
        <HelpTip
          label="About: About you"
          tip="The app reads this each time it plans a course or writes a note, a lesson, a question or a problem. A change shapes what is written from then on. What is already written stays as it is."
        />
      </span>
      <textarea id="about-you" rows={6} value={text} aria-invalid={problem !== null} placeholder={ABOUT_ME_EXAMPLE} onChange={(e) => onChange?.(e.target.value)} />
      {problem !== null && (
        <span className="settings-problem" role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}

export function AboutYouSection() {
  // Words too long to save are not in the study record, so they are kept above the page: coming back shows them again.
  const [unsaved, setUnsaved] = useLasting<string | null>("settings/about-you-unsaved", null);
  // Null while the saved words are being read.
  const [text, setText] = useState<string | null>(unsaved);
  useEffect(() => {
    if (unsaved === null) void window.otto.getAboutMe().then(setText);
    // Read once, when the tab opens: after that the box holds the newest words.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (text === null) return null;
  function change(next: string): void {
    setText(next);
    if (aboutMeTooLong(next) !== null) {
      setUnsaved(next);
      return;
    }
    setUnsaved(null);
    void window.otto.setAboutMe(next);
  }
  return <AboutYouView text={text} onChange={change} />;
}
