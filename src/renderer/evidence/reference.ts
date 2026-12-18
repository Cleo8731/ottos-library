// A saved source's reference line, the facts a citation style gives after the title, in plain words and in the order a reader
// looks for them: what kind of source it is and where it was published, who wrote it, when, and when it was saved
// (docs/reviews/citation-consult/, and the user's ask of 2026-12-17 for a reference that names the original source).
//   Web page · Khan Academy · by Sal Khan · published 4 Mar 2019 · saved 13 Dec 2026
//   Your PDF · Week 2/lecture.pdf · by Ada Lovelace · made 3 Sep 2026 · given 2 Dec 2026
// A fact the source does not state is left out, never guessed. Plain functions; the panel and the Sources list draw the line.
import type { SourceFacts } from "../../shared/learn.ts";

/** A day as the app writes one: "13 Dec 2026" in the user's own date order. */
export function dayText(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** A source's own date, as exact as it is given: "4 Mar 2019", "Mar 2019" or "2019". */
export function datedText(dated: string): string {
  const [year, month, day] = dated.split("-").map(Number);
  if (year === undefined || Number.isNaN(year)) return dated;
  if (month === undefined) return String(year);
  const at = new Date(year, month - 1, day ?? 1);
  return day === undefined ? at.toLocaleDateString(undefined, { month: "short", year: "numeric" }) : at.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** "by A", "by A and B", "by A, B and C". */
export function authorsText(authors: readonly string[]): string {
  if (authors.length <= 2) return `by ${authors.join(" and ")}`;
  return `by ${authors.slice(0, -1).join(", ")} and ${authors[authors.length - 1]}`;
}

/** What kind of source it is, by where it came from and its file's kind. */
export function kindText(facts: Pick<SourceFacts, "kind" | "format">): string {
  if (facts.kind === "web") return "Web page";
  switch (facts.format) {
    case "pdf":
      return "Your PDF";
    case "docx":
    case "doc":
      return "Your Word document";
    case "pptx":
    case "ppt":
      return "Your PowerPoint slides";
    case "xlsx":
    case "xls":
      return "Your Excel workbook";
    case "txt":
    case "md":
      return "Your text file";
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "heic":
      return "Your picture";
    default:
      return "Your file";
  }
}

const lettersOf = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** A web address's host without "www.": "khanacademy.org"; null when it is not a web address. */
function hostOf(url: string): string | null {
  try {
    const host = new URL(url).hostname;
    return host === "" ? null : host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** A name the app made up for a source, such as "web-03": an id, not a name to show. */
const isSourceId = (s: string): boolean => /^(?:web|yours|extract)-\d+$/.test(s);

/** The facts of a source's reference line, in order; each is a short phrase, and the line joins them with " · ". */
export function referenceParts(facts: SourceFacts): string[] {
  const parts = [kindText(facts)];
  const title = lettersOf(facts.title);
  if (facts.kind === "web") {
    // The site's own name, else the short name its claims are marked with; not when the title already says it.
    const site = [facts.site, facts.short].find((s) => s !== undefined && s.trim() !== "" && !isSourceId(s) && !title.includes(lettersOf(s)));
    if (site !== undefined) parts.push(site);
    // The address's host, unless it is only the site's name again ("Khan Academy", khanacademy.org).
    const host = hostOf(facts.url);
    if (host !== null && (site === undefined || !host.split(".").includes(lettersOf(site)))) parts.push(host);
  } else if (facts.file !== undefined) {
    // The file's name and where it was, unless the title is only that name again.
    const name = facts.file.slice(facts.file.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "");
    if (facts.file.includes("/") || lettersOf(name) !== title) parts.push(facts.file);
  }
  if (facts.authors.length > 0) parts.push(authorsText(facts.authors));
  if (facts.dated !== undefined) parts.push(`${facts.kind !== "web" ? "made" : facts.updated === true ? "updated" : "published"} ${datedText(facts.dated)}`);
  parts.push(`${facts.kind === "web" ? "saved" : "given"} ${dayText(facts.takenAt)}`);
  return parts;
}
