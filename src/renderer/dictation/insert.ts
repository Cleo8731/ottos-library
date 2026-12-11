// Where spoken words go in a box (M20.3): at the cursor, or at the end when the box was never clicked, and never over anything typed.

/** The text with the words put in at `caret`, a space on each side where the words would otherwise touch a letter, and where the cursor goes after. */
export function insertSpoken(text: string, caret: number, words: string): { text: string; caret: number } {
  const at = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before === "" || /\s$/.test(before) ? "" : " ";
  const trail = after === "" || /^\s/.test(after) ? "" : " ";
  const added = `${lead}${words}${trail}`;
  return { text: before + added + after, caret: before.length + lead.length + words.length + trail.length };
}
