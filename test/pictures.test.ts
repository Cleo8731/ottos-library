// The pictures of a Markdown file (src/core/sources/pictures.ts): found in the text, kept with the source, marked in the saved
// text, handed to a model with the stretch that holds their mark, and left out of a folder's list of what was not taken.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { replyContent } from "../src/core/calls/app-tools.ts";
import { replyWithPictureFiles, type PictureFolder } from "../src/core/calls/codex-tools.ts";
import { buildClaims } from "../src/core/librarian/writer.ts";
import { openFolder } from "../src/core/sources/bundle.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { Inbox } from "../src/core/sources/inbox.ts";
import { ownPageLines, ownPagesOf, pictureLines } from "../src/core/sources/own-pages.ts";
import { drawPicture, fileOfTarget, keepPictures, marksIn, pictureMark, pictureRefs, placeBeside, svgWords, type BesideReader } from "../src/core/sources/pictures.ts";
import { searchSources } from "../src/core/sources/search.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { PICTURE_ROOM, sourceTools } from "../src/core/sources/tools.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A drawing that gives its frame and no size, as a sketching tool saves one. */
const svg = (width: number, height: number, words: string[] = []): Uint8Array =>
  enc(
    `<svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><rect x="2" y="2" width="${width - 4}" height="${height - 4}" fill="none" stroke="black"/>` +
      words.map((w, i) => `<text x="10" y="${30 + i * 24}" font-size="20">${w}</text>`).join("") +
      "</svg>",
  );

/** A plain PNG of one colour, of a size. */
function png(width: number, height: number): Uint8Array {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#336699";
  ctx.fillRect(0, 0, width, height);
  return new Uint8Array(canvas.toBuffer("image/png"));
}

const besideOf =
  (files: Record<string, Uint8Array>): BesideReader =>
  async (reference) =>
    files[reference] ?? null;

test("a Markdown text's pictures are found, with the file each names", () => {
  const text = [
    "# Caching",
    "![](images/cache.svg)",
    '![The request path](images/path%20one.png "A title")',
    "![](<images/with space.jpg>)",
    "![](images/figure (1).png)",
    "![](https://example.com/far.png)",
    '<img src="images/tag.webp" alt="A tag">',
    "![not a picture](notes.pdf)",
  ].join("\n\n");
  const refs = pictureRefs(text);
  assert.deepEqual(
    refs.map((r) => [r.alt, r.file]),
    [
      ["", "images/cache.svg"],
      ["The request path", "images/path one.png"],
      ["", "images/with space.jpg"],
      ["", "images/figure (1).png"],
      ["", null],
      ["A tag", "images/tag.webp"],
      ["not a picture", null],
    ],
  );
  // Each place is the picture's whole line.
  assert.equal(text.slice(refs[0]!.at, refs[0]!.at + refs[0]!.length), "![](images/cache.svg)");
  // Words with square brackets in pairs, as Markdown allows.
  assert.deepEqual(pictureRefs("![The list [1, 2] after one step](images/step.png)").map((r) => [r.alt, r.file]), [["The list [1, 2] after one step", "images/step.png"]]);
  assert.equal(text.slice(refs[5]!.at, refs[5]!.at + refs[5]!.length), '<img src="images/tag.webp" alt="A tag">');
});

test("a picture's target is a file beside the Markdown file, never a web address or a path from a drive or a root", () => {
  assert.equal(fileOfTarget("images\\a.PNG"), "images/a.PNG");
  assert.equal(fileOfTarget("a.png?raw=true#top"), "a.png");
  assert.equal(fileOfTarget("C:/Users/someone/a.png"), null);
  assert.equal(fileOfTarget("/etc/a.png"), null);
  assert.equal(fileOfTarget("data:image/png;base64,AAAA"), null);
  assert.equal(fileOfTarget("file:///c:/a.png"), null);
});

test("a file named from a folder is placed with its dots worked out, and never above the top", () => {
  assert.equal(placeBeside("notes/week 2", "images/a.png"), "notes/week 2/images/a.png");
  assert.equal(placeBeside("notes/week 2", "../images/a.png"), "notes/images/a.png");
  assert.equal(placeBeside("", "./a.png"), "a.png");
  assert.equal(placeBeside("notes", "../../a.png"), null);
  assert.equal(placeBeside("", "../a.png"), null);
});

test("a drawing's words are its text pieces, each once, with entities read", () => {
  const drawing = enc('<svg viewBox="0 0 10 10"><text x="1">Client</text><text><tspan>API</tspan> <tspan>Gateway</tspan></text><text>Client</text><text>R&amp;D &#x2192; DB</text><text>  </text></svg>');
  assert.deepEqual(svgWords(drawing), ["Client", "API Gateway", "R&D → DB"]);
});

test("a drawing with a frame and no size is drawn at the frame's size, and a large one is made smaller", async () => {
  const drawn = await drawPicture(svg(900, 400), "a.svg");
  assert.ok(drawn !== null);
  assert.deepEqual([drawn.width, drawn.height, drawn.image.mediaType], [900, 400, "image/png"]);
  // What was kept is a PNG of that size, with the drawing's dark lines on white.
  const back = await loadImage(Buffer.from(drawn.image.data));
  assert.deepEqual([back.width, back.height], [900, 400]);

  const large = await drawPicture(svg(3600, 1200), "wide.svg");
  assert.deepEqual([large?.width, large?.height], [1800, 600]);
});

test("a PNG or JPEG that is small enough is kept byte for byte; a large one is made smaller; a broken file is not drawn", async () => {
  const small = png(320, 200);
  const kept = await drawPicture(small, "photo.png");
  assert.ok(kept !== null);
  assert.deepEqual(kept.image.data, small);
  assert.deepEqual([kept.width, kept.height], [320, 200]);

  const big = await drawPicture(png(3600, 900), "wide.png");
  assert.deepEqual([big?.width, big?.height, big?.image.mediaType], [1800, 450, "image/png"]);

  assert.equal(await drawPicture(enc("this is not a picture"), "bad.png"), null);
});

test("each picture a Markdown text names becomes a mark, the same file once; a missing one keeps its line", async () => {
  const text = ["# Caching", "", "![](images/cache.svg)", "", "A cache keeps answers.", "", "![The hit rate](images/rate.png)", "", "![](images/gone.png)", "", "Again: ![](images/cache.svg)"].join("\n");
  const kept = await keepPictures(text, besideOf({ "images/cache.svg": svg(400, 200, ["Client", "Cache [fast]"]), "images/rate.png": png(100, 80) }));
  assert.equal(
    kept.text,
    ["# Caching", "", "[Picture 1. Words in it: Client; Cache (fast)]", "", "A cache keeps answers.", "", "[Picture 2: The hit rate]", "", "![](images/gone.png)", "", "Again: [Picture 1. Words in it: Client; Cache (fast)]"].join("\n"),
  );
  assert.deepEqual(kept.pictures.map((p) => [p.number, p.width, p.height]), [[1, 400, 200], [2, 100, 80]]);
  assert.equal(pictureMark(7, "", []), "[Picture 7]");
  // The marks of a stretch, a mark the stretch only touches included.
  const second = kept.text.indexOf("[Picture 2");
  assert.deepEqual(marksIn(kept.text, 0, second).map((m) => m.number), [1]);
  assert.deepEqual(marksIn(kept.text, second + 5, kept.text.length).map((m) => m.number), [2, 1]);
});

test("a Markdown file is saved with its pictures, and its saved text is searched by a drawing's words", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const text = "# Caching\n\nA cache keeps the answers to earlier requests close to the reader.\n\n![](images/cache.svg)\n\n![](images/rate.png)\n";
    const rate = png(120, 90);
    const added = await takeFile(store, "cd", "caching.md", enc(text), { beside: besideOf({ "images/cache.svg": svg(400, 200, ["Load balancer"]), "images/rate.png": rate }) });
    assert.deepEqual(added.record.pictures, [
      { number: 1, file: "1.png", width: 400, height: 200 },
      { number: 2, file: "2.png", width: 120, height: 90 },
    ]);
    assert.ok(existsSync(join(study.dir, "sources", "yours-01", "pictures", "1.png")));
    assert.deepEqual(store.picture("yours-01", 2), { data: rate, mediaType: "image/png" });
    assert.equal(store.picture("yours-01", 3), null);
    assert.match(store.text("yours-01") ?? "", /\[Picture 1\. Words in it: Load balancer\]\n\n\[Picture 2\]/);
    // The file as it was given is kept unchanged.
    assert.deepEqual(store.original("yours-01"), enc(text));
    assert.equal(store.sameBytes(enc(text))?.id, added.record.id);
    const copy = await takeFile(store, "sd", "notes.md", enc(text), { beside: besideOf({}) });
    assert.equal(copy.record.id, added.record.id);
    assert.deepEqual(copy.record.pictures, added.record.pictures);
    assert.equal(searchSources(store, "cd", "load balancer")[0]?.source, "yours-01");

    // The planners and writers are told how many pictures a file shows, and what a mark is.
    const pages = ownPagesOf(store, "cd");
    assert.match(ownPageLines(pages)[0] ?? "", /characters, 2 pictures\)$/);
    assert.match(pictureLines(pages, "writer")[0] ?? "", /read_source shows you the picture itself.*Never quote a mark/);
    assert.match(pictureLines(pages, "planner")[0] ?? "", /never give a mark as the first words of a passage/);

    // A Markdown file given with no way to read beside it keeps its picture lines as text, as before.
    const plain = await takeFile(store, "cd", "plain.md", enc("# Queues\n\nA queue hands work to whoever is free next.\n\n![](images/queue.svg)\n"));
    assert.equal(plain.record.pictures, undefined);
    assert.match(store.text(plain.record.id) ?? "", /!\[\]\(images\/queue\.svg\)/);
    assert.deepEqual(pictureLines(ownPagesOf(store, "cd").filter((p) => p.id === plain.record.id), "writer"), []);
  } finally {
    study.dispose();
  }
});

test("read_source shows the pictures of the stretch it reads, and stops before a picture that one reply has no room for", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const big = png(1800, 1800);
    const cost = Math.ceil((1800 * 1800) / 750);
    const fit = Math.floor(PICTURE_ROOM / cost);
    assert.ok(fit >= 1 && fit < 5, "the test's pictures must be large enough that five do not fit in one reply");
    const text = `# Queues\n\nA qu\u200Beue hands work to whoever is free next.\n\n${[1, 2, 3, 4, 5].map((n) => `![](images/q${n}.png)\n\nWords after picture ${n}.`).join("\n\n")}\n`;
    const files = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`images/q${n}.png`, big]));
    await takeFile(store, "cd", "queues.md", enc(text), { beside: besideOf(files) });
    const read = sourceTools({ store, subject: "cd", db: study.db, reader: "writer" }).find((t) => t.name === "read_source")!;
    const saved = store.text("yours-01") ?? "";

    const first = await read.run({ source: "yours-01" });
    assert.match(first.text, /A queue hands work/);
    assert.equal(first.images?.length, fit);
    assert.deepEqual(first.images?.[0], { data: big, mediaType: "image/png" });
    // The stretch ends just before the first picture that did not fit, and the reply says where to go on.
    const next = saved.indexOf(`[Picture ${fit + 1}]`);
    assert.match(first.text, new RegExp(`^\\[yours-01, characters 0 to ${next} of ${saved.length}\\. Continue with from=${next}\\. After this text you are shown pictures? [0-9, and]+ of this source, in that order\\.\\]\\n`));
    assert.ok(first.text.endsWith(`Words after picture ${fit}.\n\n`));

    // Reading on from there shows the rest, and nothing is shown twice or left out.
    const shown: number[] = [];
    for (let from = 0; ; ) {
      const reply = await read.run({ source: "yours-01", from });
      for (const m of reply.text.matchAll(/^\[Picture (\d+)\]$/gm)) shown.push(Number(m[1]));
      const more = /Continue with from=(\d+)\./.exec(reply.text);
      if (more === null) break;
      from = Number(more[1]);
    }
    assert.deepEqual(shown, [1, 2, 3, 4, 5]);

    // A stretch with no picture carries none, and a reply's parts are the text and then each picture.
    const none = await read.run({ source: "yours-01", from: 0, length: 20 });
    assert.equal(none.images, undefined);
    const parts = replyContent({ text: "Two pictures.", images: [{ data: enc("a"), mediaType: "image/png" }, { data: enc("b"), mediaType: "image/jpeg" }] });
    assert.deepEqual(parts, [
      { type: "text", text: "Two pictures." },
      { type: "image", data: "YQ==", mimeType: "image/png" },
      { type: "image", data: "Yg==", mimeType: "image/jpeg" },
    ]);

    // For a provider that is given a reply's pictures as files: each is written into the call's folder under a name of its
    // own, the text names them in order, and the reply carries no picture part. The numbers run on through the call.
    const to: PictureFolder = { folder: study.dir, written: 0 };
    const asFiles = replyWithPictureFiles({ text: "Two pictures.", images: [{ data: enc("a"), mediaType: "image/png" }, { data: enc("b"), mediaType: "image/jpeg" }] }, to);
    assert.equal(asFiles.images, undefined);
    assert.match(asFiles.text, /^Two pictures\.\n\n\[The pictures of this reply are files in your working folder \(.+\), in this order: tool-picture-1\.png, tool-picture-2\.jpg\. Open each one with your file reader/);
    assert.equal(readFileSync(join(study.dir, "tool-picture-2.jpg"), "utf8"), "b");
    const second = replyWithPictureFiles({ text: "One.", images: [{ data: enc("c"), mediaType: "image/png" }] }, to);
    assert.match(second.text, /The picture of this reply is the file tool-picture-3\.png in your working folder/);
    assert.deepEqual(replyContent(second), [{ type: "text", text: second.text }]);
    assert.deepEqual(replyWithPictureFiles({ text: "No picture." }, to), { text: "No picture." });
  } finally {
    study.dispose();
  }
});

test("a folder's pictures go with the Markdown files that show them, and only the others are listed as left out", async () => {
  const study = tempStudy();
  const temp = tempStudyDir();
  try {
    const root = join(temp.dir, "Design");
    mkdirSync(join(root, "01 - Basics", "images"), { recursive: true });
    mkdirSync(join(root, "shared"), { recursive: true });
    writeFileSync(join(root, "01 - Basics", "caching.md"), "# Caching\n\nA cache keeps answers close to the reader.\n\n![](images/Cache.svg)\n\n![](../shared/logo.png)\n\n![](../../outside.png)\n");
    writeFileSync(join(root, "01 - Basics", "images", "cache.svg"), svg(300, 150, ["Cache"]));
    writeFileSync(join(root, "01 - Basics", "images", "unused.png"), png(10, 10));
    writeFileSync(join(root, "shared", "logo.png"), png(40, 40));
    writeFileSync(join(temp.dir, "outside.png"), png(40, 40));

    const opened = await openFolder(root);
    assert.deepEqual(opened.files.map((f) => f.path), ["Design/01 - Basics/caching.md"]);
    assert.deepEqual(opened.skipped, [{ path: "Design/01 - Basics/images/unused.png", reason: "not a kind of file the app reads" }]);

    // The inbox takes the file with its pictures; a picture outside the folder is not read.
    const store = new SourceStore(study.dir);
    const inbox = new Inbox({ store, call: { db: study.db } });
    inbox.addDrop("cd", [{ type: "bundle", bundle: { name: "Design", what: "folder", open: () => openFolder(root) } }]);
    await inbox.idle();
    const record = store.list()[0];
    assert.equal(record?.pictures?.length, 2);
    assert.equal(store.text(record?.id ?? ""), "# Caching\n\nA cache keeps answers close to the reader.\n\n[Picture 1. Words in it: Cache]\n\n[Picture 2]\n\n![](../../outside.png)");
  } finally {
    study.dispose();
    temp.remove();
  }
});

test("a note's claim never quotes a picture's mark", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    await takeFile(store, "cd", "caching.md", enc("# Caching\n\nA cache keeps answers close to the reader.\n\n![](c.svg)\n"), { beside: besideOf({ "c.svg": svg(300, 150, ["Cache"]) }) });
    const body = "A cache keeps answers close.⟦c1⟧ It sits beside the reader.⟦c2⟧";
    const { claims, problems } = buildClaims(
      {
        body,
        claims: [
          { id: "c1", basis: { kind: "quote", source: "yours-01", quote: "A cache keeps answers close to the reader." } },
          { id: "c2", basis: { kind: "quote", source: "yours-01", quote: "[Picture 1. Words in it: Cache]" } },
        ],
      },
      store,
    );
    assert.deepEqual(claims.map((c) => c.id), ["c1"]);
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /^Claim c2's quote holds a picture's mark/);
  } finally {
    study.dispose();
  }
});
