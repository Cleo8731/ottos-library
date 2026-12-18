// Settings > About you (M2): the paragraph the user wrote about themselves at the first run, for them to change.
// The app reads it with every course plan, note, lesson, question and problem it writes, so it must be able to follow
// the user's life. A change waits for Apply, as the other settings do (applying.tsx). Words too long to save are refused with a
// plain message, never cut, and Apply waits until they fit.
import { useEffect, useState } from "react";
import { ABOUT_ME_EXAMPLE } from "../../shared/first-run.ts";
import { aboutMeTooLong } from "../../shared/input-caps.ts";
import { useDraft } from "../applying.tsx";
import { HelpTip } from "../HelpTip.tsx";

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
  // The saved words, read when the tab opens; null until then.
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    void window.otto.getAboutMe().then(setSaved);
  }, []);
  // Words not applied wait in the page's scope, so they are still there after a visit to another tab.
  const [text, setText] = useDraft("about", saved ?? "", {
    name: "About you",
    invalid: aboutMeTooLong,
    save: async (next) => {
      const result = await window.otto.setAboutMe(next);
      if (!result.ok) return result.reason;
      setSaved(next);
      return null;
    },
  });
  if (saved === null) return null;
  return <AboutYouView text={text} onChange={setText} />;
}
