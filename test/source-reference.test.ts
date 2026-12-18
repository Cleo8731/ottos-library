// A saved source's reference: who made it and when, as the source states (byline.ts); the section a quote stands in (section.ts);
// and the line a citation shows (renderer/evidence/reference.ts). Every page, file and name here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { htmlByline, officeByline, pdfByline, plainDate } from "../src/core/sources/byline.ts";
import { SourceReferences } from "../src/core/sources/reference.ts";
import { sectionAt, sectionOfQuote } from "../src/core/sources/section.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { authorsText, datedText, dayText, referenceParts } from "../src/renderer/evidence/reference.ts";
import type { SourceFacts } from "../src/shared/learn.ts";
import { zip } from "./helpers/office-zip.ts";
import { tempStudyDir } from "./helpers/temp.ts";

test("a source's date is kept as exactly as it is given, the publisher's own day included", () => {
  assert.equal(plainDate("2019-03-04T23:30:00-05:00"), "2019-03-04");
  assert.equal(plainDate("2019/3/4"), "2019-03-04");
  assert.equal(plainDate("2022-09"), "2022-09");
  assert.equal(plainDate("2021"), "2021");
  assert.equal(plainDate("D:20190304120000+01'00'"), "2019-03-04");
  assert.equal(plainDate("March 4, 2019"), "2019-03-04");
  assert.equal(plainDate("0000-00-00"), null);
  assert.equal(plainDate("soon"), null);
});

test("a web page's author, date and site come from its head; the scholarly tags list every author", () => {
  const html = `<html><head><title>Sorting - Sample Notes</title>
    <meta name="citation_author" content="Ada Example"><meta name="citation_author" content="Sam Placeholder">
    <meta name="author" content="Someone Else">
    <meta name="citation_publication_date" content="2020/06/15">
    <meta property="og:site_name" content="Sample Notes">
    </head><body><p>Text</p></body></html>`;
  assert.deepEqual(htmlByline(html), { authors: ["Ada Example", "Sam Placeholder"], dated: "2020-06-15", site: "Sample Notes" });
});

test("a web page's JSON-LD gives the article's author and date, not the website's; an author that is the site itself is dropped", () => {
  const ld = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: "Sample Notes", datePublished: "2001-01-01" },
      { "@type": "Article", author: [{ "@type": "Person", name: "Riley Example" }, { "@type": "Organization", name: "Sample Notes" }], datePublished: "2023-05-02T09:00:00Z" },
    ],
  });
  const html = `<html><head><meta property="og:site_name" content="Sample Notes"><script type="application/ld+json">${ld}</script></head><body></body></html>`;
  assert.deepEqual(htmlByline(html), { authors: ["Riley Example"], dated: "2023-05-02", site: "Sample Notes" });
});

test("a page that gives only the day it was changed says so; a placeholder author or an address is no author", () => {
  const html = `<html><head><meta name="author" content="admin"><meta name="author" content="someone@example.org"><meta property="article:modified_time" content="2024-02-01T10:00:00Z"></head></html>`;
  assert.deepEqual(htmlByline(html), { authors: [], dated: "2024-02-01", updated: true });
  assert.deepEqual(htmlByline("<html><head><title>Bare</title></head><body>Words</body></html>"), { authors: [] });
});

test("a Word file's author and the day it was made come from its core properties", () => {
  const docx = zip({
    "docProps/core.xml": `<cp:coreProperties xmlns:dc="dc" xmlns:dcterms="dcterms"><dc:creator>Ada Example</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">2024-09-03T08:00:00Z</dcterms:created></cp:coreProperties>`,
  });
  assert.deepEqual(officeByline(docx), { authors: ["Ada Example"], dated: "2024-09-03" });
  const unnamed = zip({ "docProps/core.xml": `<cp:coreProperties xmlns:dc="dc"><dc:creator>Microsoft Office User</dc:creator></cp:coreProperties>` });
  assert.deepEqual(officeByline(unnamed), { authors: [] });
});

test("a PDF's author and the day it was made come from its document information", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.setAuthor("Sam Placeholder");
  pdf.setCreationDate(new Date(Date.UTC(2025, 0, 20, 12)));
  assert.deepEqual(await pdfByline(await pdf.save()), { authors: ["Sam Placeholder"], dated: "2025-01-20" });
});

test("a quote's section is the headings above it, outermost first; the page's one top heading is its title and is left out", () => {
  const text = ["# Searching", "Intro words.", "## Binary search 🔗", "It halves.", "```", "# not a heading, a comment in code", "```", "### How fast it is", "About log n steps.", "## Linear search", "It looks at each."].join("\n");
  assert.deepEqual(sectionAt(text, text.indexOf("Intro words")), []);
  assert.deepEqual(sectionAt(text, text.indexOf("About log n")), ["Binary search", "How fast it is"]);
  assert.deepEqual(sectionAt(text, text.indexOf("It looks at each")), ["Linear search"]);
  assert.deepEqual(sectionOfQuote(text, "It   halves."), ["Binary search"]);
  assert.equal(sectionOfQuote(text, "words that are not there"), null);
  // Several top headings are the text's sections.
  const chapters = "# Part one\nFirst.\n# Part two\nSecond.";
  assert.deepEqual(sectionAt(chapters, chapters.indexOf("Second")), ["Part two"]);
});

test("the store's facts of a saved page carry what its original states, and each quote's section", async () => {
  const temp = tempStudyDir();
  const studyDir = temp.dir;
  const store = new SourceStore(studyDir);
  const html = `<html><head><title>Arrays</title><meta name="author" content="Jordan Sample"><meta property="og:site_name" content="Sample Notes"><meta property="article:published_time" content="2023-05-02"></head><body></body></html>`;
  const text = "# Arrays\n\n## Searching\n\nBinary search halves the range.";
  const { record } = store.add({ text, original: new TextEncoder().encode(html), originalExtension: "html", url: "https://notes.example.org/arrays", title: "Arrays", short: "Sample Notes", subject: "cd", contentType: "text/html" });
  const refs = new SourceReferences(studyDir);
  const facts = await refs.facts(record.id);
  assert.equal(facts?.format, "html");
  assert.deepEqual(facts?.authors, ["Jordan Sample"]);
  assert.equal(facts?.dated, "2023-05-02");
  assert.equal(facts?.site, "Sample Notes");
  assert.deepEqual(facts?.courses, ["cd"]);
  assert.deepEqual(refs.sections(record.id, [{ text: "Binary search halves" }, { text: "missing words" }]), [["Searching"], null]);
  assert.equal(await refs.facts("web-99"), null);
  temp.remove();
});

const webFacts = (over: Partial<SourceFacts> = {}): SourceFacts => ({
  url: "https://www.khanacademy.example/computing/binary-search",
  kind: "web",
  courses: ["cd"],
  title: "Binary search",
  short: "Khan Academy",
  format: "html",
  takenAt: "2026-12-13T10:00:00Z",
  authors: [],
  ...over,
});

test("a web page's reference line names its kind, site, address, authors, date and the day it was saved, in that order", () => {
  const parts = referenceParts(webFacts({ site: "Sample Algorithms", authors: ["Ada Example", "Sam Placeholder"], dated: "2019-03-04" }));
  assert.deepEqual(parts, ["Web page", "Sample Algorithms", "khanacademy.example", "by Ada Example and Sam Placeholder", `published ${datedText("2019-03-04")}`, `saved ${dayText("2026-12-13T10:00:00Z")}`]);
});

test("a reference line leaves out what would say the same thing twice, and a made-up id is no name", () => {
  // The site's name is the address's own name: the address is left out.
  assert.deepEqual(referenceParts(webFacts({ site: "Khan Academy" })).slice(0, 3), ["Web page", "Khan Academy", `saved ${dayText("2026-12-13T10:00:00Z")}`]);
  // The short name is an id the app made up, and the page names no site: only the address.
  assert.deepEqual(referenceParts(webFacts({ short: "web-03" })).slice(0, 2), ["Web page", "khanacademy.example"]);
  // A page that gives only the day it changed says "updated".
  assert.ok(referenceParts(webFacts({ dated: "2024-02", updated: true })).includes(`updated ${datedText("2024-02")}`));
});

test("the user's own file's reference line names its kind, where it was, who made it and when it was given", () => {
  const facts: SourceFacts = { url: "", kind: "yours", courses: ["cd"], title: "Lecture 3", short: "Lecture 3", format: "pdf", file: "Course/Week 2/lecture-3.pdf", takenAt: "2026-12-02T10:00:00Z", authors: ["Ada Example"], dated: "2026-09-03" };
  assert.deepEqual(referenceParts(facts), ["Your PDF", "Course/Week 2/lecture-3.pdf", "by Ada Example", `made ${datedText("2026-09-03")}`, `given ${dayText("2026-12-02T10:00:00Z")}`]);
  // A file given alone whose title is its own name: the name is not said again.
  assert.deepEqual(referenceParts({ ...facts, file: "lecture-3.pdf", title: "Lecture 3", authors: [], format: "docx" }).slice(0, 2), ["Your Word document", `made ${datedText("2026-09-03")}`]);
});

test("authors are joined as a sentence joins them", () => {
  assert.equal(authorsText(["A"]), "by A");
  assert.equal(authorsText(["A", "B"]), "by A and B");
  assert.equal(authorsText(["A", "B", "C"]), "by A, B and C");
  assert.equal(datedText("2021"), "2021");
});
