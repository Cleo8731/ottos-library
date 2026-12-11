// A subject's code is the prefix of its note ids ("ab" in "ab-07"). It is made from the
// subject's name when the user adds the subject, stays the same afterwards, and is unique.

/** The shape a note id's prefix has (see NOTE_ID_PATTERN in notes.ts). */
export const SUBJECT_CODE = /^[a-z]{2,4}$/;

/** The prefix of a general note made by a split (SN-5): it names no course, so no subject may take it. */
export const GENERAL_NOTE_PREFIX = "lib";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";

/** The letters of a name, lowercase and without accents, in words: "System design" gives ["system", "design"]. */
function wordsOf(name: string): string[] {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().match(/[a-z]+/g) ?? [];
}

/**
 * A short code for a subject name that no code in `taken` has. It tries, in order: the words'
 * initials ("Organic chemistry" gives "oc"), then the name's first three, four and two letters
 * ("Spanish" gives "spa"), then the first letter with each other letter of the name, and last any
 * two and three letters, so a free code always exists.
 */
export function subjectCodeFor(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken, GENERAL_NOTE_PREFIX]);
  const words = wordsOf(name);
  const joined = words.join("");
  const first = joined[0] ?? "s";
  function* candidates(): Generator<string> {
    if (words.length >= 2) yield words.slice(0, 4).map((w) => w[0]).join("");
    for (const n of [3, 4, 2]) yield joined.slice(0, n);
    for (const letter of joined.slice(1)) yield first + letter;
    for (const a of ALPHABET) for (const b of ALPHABET) yield a + b;
    for (const a of ALPHABET) for (const b of ALPHABET) for (const c of ALPHABET) yield a + b + c;
  }
  for (const code of candidates()) if (SUBJECT_CODE.test(code) && !used.has(code)) return code;
  throw new Error("no free subject code is left");
}
