// A claim's sentence as a reader sees it: the stretch of the note that states it, without its anchor (⟦c3⟧), the marker of the
// list item it stands in, or the bold label a note puts before a definition ("**Swap**: …"). Shared by the Library's claim panel
// (core/librarian/claim-view.ts) and the citations of a lesson, which keep the stretch as the note had it when the lesson was written.

/** The stretch of a note that states a claim, made a plain sentence. */
export function plainClaimSentence(stretch: string): string {
  return stretch
    .replace(/⟦c\d+⟧/g, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
    .replace(/^\s*\*\*[^*]{1,40}\*\*\s*/, "")
    .trim();
}
