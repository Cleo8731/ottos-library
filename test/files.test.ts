import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { saveSetting } from "../src/core/calls/settings.ts";
import { ScanCache } from "../src/core/sources/scan-cache.ts";
import { FileRefused, readFileSource, shortNameFromTitle, takeFile } from "../src/core/sources/files.ts";
import { Inbox, type RefusedFile, type TakenFile } from "../src/core/sources/inbox.ts";
import { PAGE_BREAK, pageAt, readPdfPages } from "../src/core/sources/pdf.ts";
import { claudePageReader, PAGES_PER_CALL } from "../src/core/sources/scan.ts";
import { searchSources } from "../src/core/sources/search.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { ownPageLines, ownPagesOf, pictureLines } from "../src/core/sources/own-pages.ts";
import { PICTURE_ROOM, sourceTools } from "../src/core/sources/tools.ts";
import { describeInboxState } from "../src/shared/inbox.ts";
import { assistantText, fakeQuery, resultError, resultOk, type FakeQuery } from "./helpers/fake-query.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

const HTML = `<html><head><title>Hash maps - Course notes</title></head><body><nav>Menu</nav><main><h1>Hash maps</h1>
<p>A hash map turns a key into a position, so a lookup takes one step on average. Collisions are handled by chaining.</p></main></body></html>`;

/** A PDF whose pages each hold one line of real text, or none for a null (a picture of a page). */
async function pdfOf(pages: (string | null)[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = doc.addPage([420, 300]);
    if (text !== null) page.drawText(text, { x: 24, y: 220, size: 13, font });
    else page.drawRectangle({ x: 40, y: 60, width: 160, height: 90 });
  }
  return doc.save();
}

const LINE_1 = "Binary search halves the range at every step.";
const LINE_2 = "A heap keeps its smallest item on top of the tree.";

function setup() {
  const study = tempStudy();
  // These tests read scans with a fake Claude.
  saveSetting(study.db, "pdf_reader", "claude-sonnet-5-5", "medium");
  const store = new SourceStore(study.dir, () => new Date("2026-11-24T10:00:00Z"));
  return { study, store };
}

test("an HTML file, Markdown and plain text each become a 'yours' source with the right text and record", async () => {
  const { study, store } = setup();
  try {
    const html = await takeFile(store, "cd", "hash_maps.html", enc(HTML));
    assert.equal(html.duplicate, false);
    assert.equal(html.record.id, "yours-01");
    assert.equal(html.record.kind, "yours");
    assert.equal(html.record.title, "Hash maps - Course notes");
    assert.equal(html.record.short, "Hash maps - Course notes");
    assert.equal(html.record.fileName, "hash_maps.html");
    assert.equal(html.record.url, "");
    assert.deepEqual(html.record.subjects, ["cd"]);
    const saved = store.text("yours-01") ?? "";
    assert.match(saved, /^# Hash maps\n\nA hash map turns a key into a position/);
    assert.ok(!saved.includes("Menu"), "the page's furniture is dropped, as for a web page");
    assert.ok(existsSync(join(study.dir, "sources", "yours-01", "original.html")));
    assert.equal(readFileSync(join(study.dir, "sources", "yours-01", "original.html"), "utf8"), HTML);

    const md = await takeFile(store, "cd", "week 3.md", enc("# Sorting\r\n\r\nMerge sort splits the list, sorts each half and merges them.\r\n"));
    assert.equal(md.record.id, "yours-02");
    assert.equal(md.record.title, "Sorting");
    assert.equal(store.text("yours-02"), "# Sorting\n\nMerge sort splits the list, sorts each half and merges them.");
    assert.ok(existsSync(join(study.dir, "sources", "yours-02", "original.md")));

    const txt = await takeFile(store, "sd", "load_balancers.txt", enc("A load balancer spreads requests across servers so that no one server is overloaded."));
    assert.equal(txt.record.id, "yours-03");
    assert.equal(txt.record.title, "load balancers", "a plain file is titled by its name");
    assert.equal(txt.record.contentType, "text/plain");

    // Web pages and the user's files each count their own ids.
    const web = store.add({ text: "Some web page text that is long enough.", original: enc("x"), originalExtension: "html", url: "https://a.example", title: "A", short: "A", subject: "cd", contentType: "text/html" });
    assert.equal(web.record.id, "web-01");
    assert.equal(store.record("yours-03")?.kind, "yours");
  } finally {
    study.dispose();
  }
});

test("text in Windows-1252 and UTF-16 is read, and an HTML file's own character set is honoured", async () => {
  const latin = Uint8Array.from([...enc("The caf"), 0xe9, ...enc(" sells a long list of coffees and teas.")]);
  assert.match((await readFileSource("a.txt", latin)).text, /The café sells/);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("A sentence long enough to be kept as text.", "utf16le")]);
  assert.match((await readFileSource("b.txt", utf16)).text, /^A sentence long enough/);
  const html = Uint8Array.from([...enc('<html><head><meta charset="iso-8859-1"><title>T</title></head><body><main><p>Le caf'), 0xe9, ...enc(" est ouvert toute la journée.</p></main></body></html>")]);
  assert.match((await readFileSource("c.html", html)).text, /Le café est ouvert/);
});

test("the same file twice is one source, and so is the same text from another file", async () => {
  const { study, store } = setup();
  try {
    const first = await takeFile(store, "cd", "hash_maps.html", enc(HTML));
    const again = await takeFile(store, "cd", "hash_maps.html", enc(HTML));
    assert.equal(again.duplicate, true);
    assert.equal(again.record.id, first.record.id);
    const renamed = await takeFile(store, "sd", "copy of hash maps.html", enc(HTML.replace("a key", "a   key")));
    assert.equal(renamed.duplicate, true);
    assert.equal(renamed.record.id, "yours-01");
    assert.equal(renamed.record.fileName, "hash_maps.html");
    assert.deepEqual(store.original(renamed.record.id), enc(HTML));
    assert.deepEqual(store.record("yours-01")?.subjects, ["cd", "sd"], "the other subject is added to the one source");
    assert.deepEqual(store.list().map((r) => r.id), ["yours-01"]);
  } finally {
    study.dispose();
  }
});

test("a file that cannot be read is refused with one plain sentence", async () => {
  const { study, store } = setup();
  try {
    const refused = async (name: string, bytes: Uint8Array): Promise<string> => {
      try {
        await takeFile(store, "cd", name, bytes);
      } catch (e) {
        assert.ok(e instanceof FileRefused, String(e));
        return e.message;
      }
      throw new Error("the file was taken");
    };
    assert.match(await refused("report.pages", enc("x")), /"report.pages" is not a kind of file the app reads/);
    assert.match(await refused("report.docx", enc("x")), /"report.docx" could not be opened as a Word file/);
    assert.equal(await refused("empty.txt", new Uint8Array()), `"empty.txt" is empty.`);
    assert.match(await refused("tiny.md", enc("# Hi")), /has almost no text/);
    assert.match(await refused("script-only.html", enc("<html><body><script>x()</script></body></html>")), /has almost no text/);
    assert.match(await refused("broken.pdf", enc("this is not a pdf at all")), /"broken.pdf" could not be read: it could not be opened as a PDF\./);
    assert.deepEqual(store.list(), [], "nothing was saved");
  } finally {
    study.dispose();
  }
});

test("a PDF with real text is read page by page, joined by page breaks, so a place finds its page", async () => {
  const bytes = await pdfOf([LINE_1, LINE_2]);
  const read = await readPdfPages(bytes);
  assert.deepEqual(read.pages, [LINE_1, LINE_2]);

  const { study, store } = setup();
  try {
    // No call is made: no `scan` is given, and every page has text.
    const taken = await takeFile(store, "cd", "Search Notes.pdf", bytes);
    assert.equal(taken.record.id, "yours-01");
    assert.equal(taken.record.contentType, "application/pdf");
    assert.equal(taken.record.title, "Search Notes");
    const text = store.text("yours-01") ?? "";
    assert.equal(text, `${LINE_1}\n${PAGE_BREAK}\n${LINE_2}`);
    assert.equal(pageAt(text, text.indexOf("Binary")), 1);
    assert.equal(pageAt(text, text.indexOf("smallest")), 2);
    assert.equal(pageAt("no pages here", 4), null);
    assert.ok(existsSync(join(study.dir, "sources", "yours-01", "original.pdf")));

    // A search names the page; so does reading on.
    const found = searchSources(store, "cd", "smallest item");
    assert.equal(found[0]?.page, 2);
    const tools = sourceTools({ store, subject: "cd", db: study.db, reader: "writer" });
    const search = await tools.find((t) => t.name === "search_sources")?.run({ query: "smallest item" });
    assert.match(search?.text ?? "", /\[yours-01 "Search Notes" at \d+, page 2\]/);
    const read2 = await tools.find((t) => t.name === "read_source")?.run({ source: "yours-01" });
    assert.match(read2?.text ?? "", /Pages 1 to 2;/);
  } finally {
    study.dispose();
  }
});

/** A model that writes out each page it is shown as "Scanned text of page N", with a bracketed figure on the first. */
function scanModel(stopsAtCall?: number): FakeQuery {
  let calls = 0;
  return fakeQuery(async ({ callTool, attachments, prompt }) => {
    // The usage limit is reached on this call, before any page of it is written out.
    if (++calls === stopsAtCall) return [resultError("Claude AI usage limit reached")];
    assert.equal(attachments.length, 1);
    assert.equal(attachments[0]?.mediaType, "application/pdf");
    const count = (await PDFDocument.load(attachments[0]!.bytes)).getPageCount();
    const named = /pages? ([\d, ]+(?: to \d+)?) of the whole file/.exec(prompt)?.[1] ?? "";
    const range = /^(\d+) to (\d+)$/.exec(named);
    const numbers = range !== null ? Array.from({ length: Number(range[2]) - Number(range[1]) + 1 }, (_, i) => Number(range[1]) + i) : named.split(",").map((n) => Number(n.trim()));
    assert.equal(numbers.length, count, "the prompt names every page it hands over");
    const pages = numbers.map((n, i) => ({ page: i + 1, text: `Scanned text of page ${n}.${n === 1 ? "\n\n[Figure 1: a box with an arrow into a circle.]" : ""}`, holds: n === 1 ? ["figure"] : [] }));
    const reply = await callTool({ pages });
    assert.equal(reply.isError, false, reply.text);
    return [assistantText("done"), resultOk()];
  });
}

test("a scanned PDF's pages are written out by Claude, a few pages per call, and saved as the text", async () => {
  const { study, store } = setup();
  try {
    const fake = scanModel();
    const progress: number[] = [];
    // Seven pages with no text, then one with text (so only the seven go to Claude), in the middle of the file.
    const bytes = await pdfOf([null, null, null, LINE_1, null, null, null, null]);
    const taken = await takeFile(store, "cd", "scan.pdf", bytes, { pageReader: claudePageReader({ db: study.db, query: fake, tempRoot: study.dir }), onProgress: ({ page, of }) => progress.push(page * 100 + of) });

    assert.equal(fake.seen.length, 2, `${PAGES_PER_CALL} pages per call: 7 pages are 2 calls`);
    assert.deepEqual(fake.seen.map((s) => s.attachments.length), [1, 1]);
    assert.deepEqual(progress, [108, 708], "progress names the first page of each batch and the page count");
    const text = store.text(taken.record.id) ?? "";
    assert.deepEqual(taken.record.shownPages, [1], "only the scanned page that holds a figure is shown as printed");
    assert.equal(
      text,
      ["Scanned text of page 1.\n\n[Figure 1: a box with an arrow into a circle.]", "Scanned text of page 2.", "Scanned text of page 3.", LINE_1, "Scanned text of page 5.", "Scanned text of page 6.", "Scanned text of page 7.", "Scanned text of page 8."].join(`\n${PAGE_BREAK}\n`),
      "the text read from the file keeps its place among the scanned pages",
    );
    assert.equal(pageAt(text, text.indexOf("page 6")), 6);

    // Each call is logged as the pdf_reader job, with the pages' label and not their bytes.
    const rows = study.db.prepare("SELECT job, model, input, outcome FROM model_calls ORDER BY id").all() as { job: string; model: string; input: string; outcome: string }[];
    assert.deepEqual(rows.map((r) => [r.job, r.model, r.outcome]), [["pdf_reader", "claude-sonnet-5-5", "ok"], ["pdf_reader", "claude-sonnet-5-5", "ok"]]);
    const logged = JSON.parse(rows[0]?.input ?? "{}") as { attachments: string[] };
    assert.deepEqual(logged.attachments, ["scan.pdf, pages 1, 2, 3, 5, 6"]);
    assert.ok((rows[0]?.input.length ?? 0) < 5000);
  } finally {
    study.dispose();
  }
});

test("a scan that Claude cannot read is not taken, and the sentence says why", async () => {
  const { study, store } = setup();
  try {
    const fake = fakeQuery(async () => [resultError("Claude AI usage limit reached")]);
    const bytes = await pdfOf([null, null]);
    await assert.rejects(takeFile(store, "cd", "scan.pdf", bytes, { pageReader: claudePageReader({ db: study.db, query: fake, tempRoot: study.dir }) }), (e: unknown) => e instanceof FileRefused && /"scan.pdf" was not taken\. Claude could not read pages 1 to 2\./.test(e.message));
    assert.deepEqual(store.list(), []);
    // Without a way to call Claude, a scan is refused as well.
    await assert.rejects(takeFile(store, "cd", "scan.pdf", bytes), (e: unknown) => e instanceof FileRefused && /pictures/.test(e.message));
  } finally {
    study.dispose();
  }
});

test("a scan that stops part way keeps the pages already read, and the same file dropped again continues from the first unread page", async () => {
  const { study, store } = setup();
  try {
    const scanCache = new ScanCache(join(study.dir, "scan-cache"));
    // Twelve pictures of pages: three calls of 5, 5 and 2 pages. The usage limit stops the second call.
    const bytes = await pdfOf(Array.from({ length: 12 }, () => null));
    const first = scanModel(2);
    await assert.rejects(
      takeFile(store, "cd", "scan.pdf", bytes, { pageReader: claudePageReader({ db: study.db, query: first, tempRoot: study.dir }), scanCache }),
      (e: unknown) =>
        e instanceof FileRefused &&
        /"scan.pdf" was not taken. Claude could not read pages 6 to 10./.test(e.message) &&
        /The 5 pages read so far are kept: drop the file again later and it carries on from page 6./.test(e.message),
    );
    assert.deepEqual(store.list(), [], "nothing is saved as a source until every page is read");

    // Dropped again: only the pages from 6 on go to Claude, and the whole text is saved.
    const second = scanModel();
    const progress: number[] = [];
    const taken = await takeFile(store, "cd", "scan.pdf", bytes, {
      pageReader: claudePageReader({ db: study.db, query: second, tempRoot: study.dir }),
      scanCache,
      onProgress: ({ page }) => progress.push(page),
    });
    assert.deepEqual(progress, [6, 11]);
    assert.equal(second.seen.length, 2);
    const text = store.text(taken.record.id) ?? "";
    for (let n = 1; n <= 12; n++) assert.ok(text.includes(`Scanned text of page ${n}.`), `page ${n} is in the text`);
    assert.equal(pageAt(text, text.indexOf("page 3.")), 3, "the pages kept from the first try keep their places");
    assert.equal(pageAt(text, text.indexOf("page 8.")), 8);

    // The same file dropped once more reads nothing: every page is kept.
    const third = scanModel();
    await takeFile(store, "yd", "scan.pdf", bytes, { pageReader: claudePageReader({ db: study.db, query: third, tempRoot: study.dir }), scanCache });
    assert.equal(third.seen.length, 0);
    assert.deepEqual(store.list().map((r) => r.subjects), [["cd", "yd"]], "the same text is one source for both subjects");
  } finally {
    study.dispose();
  }
});

test("short names come from the title, stay short, and are never the same as one in use", () => {
  assert.equal(shortNameFromTitle("Hash maps", new Set()), "Hash maps");
  assert.equal(shortNameFromTitle("Designing Data-Intensive Applications: the big ideas behind reliable systems", new Set()), "Designing Data-Intensive Applications:");
  assert.equal(shortNameFromTitle("Notes (week 3)", new Set()), "Notes week 3");
  assert.equal(shortNameFromTitle("Hash maps", new Set(["Hash maps"])), "Hash maps 2");
  assert.equal(shortNameFromTitle("Hash maps", new Set(["Hash maps", "Hash maps 2"])), "Hash maps 3");
  assert.equal(shortNameFromTitle("   ", new Set()), "My file");
});

/** Waits for the inbox to finish and returns what the hook was called with. */
async function dropped(study: TempStudy, store: SourceStore, files: { name: string; bytes: Uint8Array | (() => Promise<Uint8Array>) }[], fake?: FakeQuery) {
  const states: string[] = [];
  const hook: { subject: string; taken: TakenFile[]; refused: RefusedFile[] }[] = [];
  const inbox = new Inbox({
    store,
    call: { db: study.db, tempRoot: study.dir, ...(fake === undefined ? {} : { query: fake }) },
    onChange: () => states.push(inbox.items().map((i) => describeInboxState(i.state)).join(" | ")),
    afterDrop: (subject, entries) => void hook.push({ subject, taken: entries.flatMap((e) => e.taken), refused: entries.flatMap((e) => e.refused) }),
  });
  inbox.add("cd", files.map((f) => ({ name: f.name, read: async () => (typeof f.bytes === "function" ? f.bytes() : f.bytes) })));
  await inbox.idle();
  return { inbox, states, hook };
}

test("the inbox takes dropped files one after another, shows each file's state, and calls the hook after the drop", async () => {
  const { study, store } = setup();
  try {
    const scan = await pdfOf([null, null]);
    const { inbox, states, hook } = await dropped(
      study,
      store,
      [
        { name: "hash_maps.html", bytes: enc(HTML) },
        { name: "notes.pages", bytes: enc("x") },
        { name: "scan.pdf", bytes: scan },
        { name: "hash_maps.html", bytes: enc(HTML) },
        { name: "gone.txt", bytes: async () => Promise.reject(new Error("the file was moved")) },
      ],
      scanModel(),
    );
    assert.deepEqual(
      inbox.items().map((i) => describeInboxState(i.state)),
      [`Taken as "Hash maps - Course notes"`, `"notes.pages" is not a kind of file the app reads. It reads HTML, Markdown, text, PDF, Excel (.xlsx), PowerPoint (.pptx) and Word (.docx) files.`, `Taken as "scan"`, `Already in your sources as "Hash maps - Course notes"`, `"gone.txt" could not be read (the file was moved).`],
    );
    assert.ok(states.some((s) => s.includes("Reading page 1 of 2")), "a scan shows the page being read");
    assert.ok(states.some((s) => s.startsWith("Reading | Waiting | Waiting")), "files wait their turn");

    assert.equal(hook.length, 1, "the hook is called once for the drop");
    assert.equal(hook[0]?.subject, "cd");
    assert.deepEqual(hook[0]?.taken.map((t) => [t.name, t.source.id, t.duplicate, t.had]), [["hash_maps.html", "yours-01", false, false], ["scan.pdf", "yours-02", false, false], ["hash_maps.html", "yours-01", true, true]]);
    assert.deepEqual(hook[0]?.refused.map((r) => r.name), ["notes.pages", "gone.txt"], "the hook is told of the files that could not be read too");
    const events = study.db.prepare("SELECT data FROM events WHERE kind = 'source_file_taken'").all() as { data: string }[];
    assert.equal(events.length, 3);

    inbox.clearFinished("cd");
    assert.deepEqual(inbox.items(), []);
  } finally {
    study.dispose();
  }
});

test("clearing the finished files of one subject leaves the other subjects' files on the list", async () => {
  const { study, store } = setup();
  try {
    const inbox = new Inbox({ store, call: { db: study.db } });
    const file = (name: string) => ({ name, read: async () => enc(`${name} has words in it.`) });
    inbox.add("cd", [file("first.md"), file("second.pages")]);
    inbox.add("bi", [file("third.md"), file("fourth.pages")]);
    await inbox.idle();
    inbox.clearFinished("cd");
    assert.deepEqual(inbox.items().map((i) => [i.subject, i.name]), [["bi", "third.md"], ["bi", "fourth.pages"]]);
  } finally {
    study.dispose();
  }
});

test("the hook is told of a drop from which nothing was taken, with the reason", async () => {
  const { study, store } = setup();
  try {
    const { hook, inbox } = await dropped(study, store, [{ name: "a.pages", bytes: enc("x") }]);
    assert.equal(hook.length, 1);
    assert.deepEqual([hook[0]?.taken.length, hook[0]?.refused.map((r) => r.name)], [0, ["a.pages"]]);
    assert.equal(inbox.items()[0]?.state.kind, "refused");
  } finally {
    study.dispose();
  }
});

/** A plain PNG of one colour. */
function png(width: number, height: number): Uint8Array {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#3a7";
  ctx.fillRect(0, 0, width, height);
  return new Uint8Array(canvas.toBuffer("image/png"));
}

/**
 * A PDF whose pages hold a line of text and, where asked, a photograph; or nothing for a null (a scan). Each page's photograph
 * sits a little lower than the last, as a book's would, so the photographs are not taken for something on every page.
 */
async function pdfWithPictures(pages: ({ text: string; photo: boolean } | null)[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const photo = await doc.embedPng(png(200, 120));
  for (const [i, p] of pages.entries()) {
    const page = doc.addPage([420, 300]);
    if (p === null) continue;
    page.drawText(p.text, { x: 24, y: 260, size: 13, font });
    if (p.photo) page.drawImage(photo, { x: 100, y: 100 - i * 10, width: 200, height: 120 });
  }
  return doc.save();
}

test("a PDF's pages with a figure, and the scanned pages that hold one, are shown as printed to whoever reads them", async () => {
  const { study, store } = setup();
  try {
    // A scan of a figure, a page of text with a photograph, a page of text alone, and a scan of words alone.
    const bytes = await pdfWithPictures([null, { text: LINE_1, photo: true }, { text: LINE_2, photo: false }, null]);
    const taken = await takeFile(store, "cd", "mixed.pdf", bytes, { pageReader: claudePageReader({ db: study.db, query: scanModel(), tempRoot: study.dir }) });
    assert.deepEqual(taken.record.shownPages, [1, 2]);

    const read = sourceTools({ store, subject: "cd", db: study.db, reader: "writer" }).find((t) => t.name === "read_source")!;
    const reply = await read.run({ source: taken.record.id });
    assert.match(reply.text, /Pages 1 to 4;.*That is the end of the text\. After this text you are shown pages 1 and 2 as printed, in that order\.\]/);
    assert.equal(reply.images?.length, 2);
    assert.deepEqual(reply.images?.map((i) => [i.mediaType, i.data[0]]), [["image/jpeg", 0xff], ["image/jpeg", 0xff]]);
    // A stretch inside the plain page shows nothing.
    const saved = store.text(taken.record.id) ?? "";
    const plain = await read.run({ source: taken.record.id, from: saved.indexOf(LINE_2), length: 20 });
    assert.equal(plain.images, undefined);
    assert.doesNotMatch(plain.text, /as printed/);
    // A stretch that starts in the middle of a shown page still shows it.
    const middle = await read.run({ source: taken.record.id, from: saved.indexOf(LINE_1) + 10, length: 20 });
    assert.match(middle.text, /you are shown page 2 as printed\.\]/);

    // The writers and planners are told how many pages are shown, and that the picture wins over its text.
    const pages = ownPagesOf(store, "cd");
    assert.match(ownPageLines(pages)[0] ?? "", /, 4 pages, 2 pages shown as printed\)$/);
    assert.match(pictureLines(pages, "writer").join("\n"), /^Pages shown as printed\..*Where the picture and the text differ, the picture is right\..*Quote only words that the text and the picture of the page both have\./);
    assert.match(pictureLines(pages, "planner").join("\n"), /Plan from what the page shows as you plan from its text\./);
  } finally {
    study.dispose();
  }
});

test("read_source shows at most as many printed pages as one reply has room for, and the next read goes on from the first left out", async () => {
  const { study, store } = setup();
  try {
    const bytes = await pdfWithPictures([1, 2, 3, 4, 5].map((n) => ({ text: `Page ${n}: ${LINE_1}`, photo: true })));
    const taken = await takeFile(store, "cd", "photos.pdf", bytes);
    assert.deepEqual(taken.record.shownPages, [1, 2, 3, 4, 5]);
    // A page of 420 by 300 points is drawn 1,800 by 1,286 pixels.
    const fit = Math.floor(PICTURE_ROOM / Math.ceil((1800 * 1286) / 750));
    assert.equal(fit, 3, "the test's pages must be large enough that five do not fit in one reply");

    const read = sourceTools({ store, subject: "cd", db: study.db, reader: "planner" }).find((t) => t.name === "read_source")!;
    const saved = store.text(taken.record.id) ?? "";
    const first = await read.run({ source: taken.record.id });
    assert.equal(first.images?.length, 3);
    const fourth = saved.indexOf(`${PAGE_BREAK}\nPage 4:`);
    assert.match(first.text, new RegExp(`characters 0 to ${fourth} of ${saved.length}\\. Pages 1 to 3;.*Continue with from=${fourth}\\. After this text you are shown pages 1, 2 and 3 as printed, in that order\\.`));
    assert.ok(!first.text.includes("Page 4:"), "the text ends before the page left out");
    const second = await read.run({ source: taken.record.id, from: fourth });
    assert.match(second.text, /Pages 4 to 5;.*you are shown pages 4 and 5 as printed/);
    assert.equal(second.images?.length, 2);
  } finally {
    study.dispose();
  }
});

test("the scan cache keeps which pages are shown; a file saved before that shows every page it read", () => {
  const { study } = setup();
  try {
    const dir = join(study.dir, "scan-cache");
    const cache = new ScanCache(dir);
    cache.save("new", new Map([[2, { text: "Two.", shown: true }], [1, { text: "One.", shown: false }]]));
    assert.deepEqual([...cache.load("new")], [[1, { text: "One.", shown: false }], [2, { text: "Two.", shown: true }]]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "old.json"), JSON.stringify({ pages: { "1": "One.", "3": "Three." } }));
    assert.deepEqual([...cache.load("old")], [[1, { text: "One.", shown: true }], [3, { text: "Three.", shown: true }]]);
  } finally {
    study.dispose();
  }
});
