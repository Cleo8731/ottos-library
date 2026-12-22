import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { htmlToText, UNREAD_DRAWING, unreadDrawings } from "../src/core/sources/html-to-text.ts";
import { locateQuote } from "../src/core/sources/quote.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { ownPagesOf } from "../src/core/sources/own-pages.ts";
import { PageRefused, isPrivateHost, takePage } from "../src/core/sources/page.ts";
import { readSource, searchSources } from "../src/core/sources/search.ts";
import { sourceTools } from "../src/core/sources/tools.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";

const PAGE = `<html><head><title>Binary search - Docs</title><style>p{}</style></head><body><nav>Menu <a href="/">Home</a></nav>
<main><h1>Binary search</h1>
<p>Binary search finds an item in a <em>sorted</em> list in O(log&nbsp;n) time. Each step halves the range, so a list of a million items needs about twenty steps at most. The list must already be sorted, or the halving rule gives wrong answers.</p>
<ul><li>Needs sorted input<ul><li>ascending order</li></ul></li><li>Halves the range</li></ul>
<table><thead><tr><th>Case</th><th>Cost</th></tr></thead><tbody><tr><td>best</td><td>O(1)</td></tr><tr><td>worst | average</td><td>O(log n)</td></tr></tbody></table>
<pre class="language-python"><code>def search(a, x):
    lo, hi = 0, len(a)
    while lo &lt; hi:
        mid = (lo + hi) // 2
</code></pre>
<p>The formula <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">\\lceil \\log_2 n \\rceil</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">garbled copy</span></span> counts the steps.</p>
<script>alert("hidden")</script></main><footer>Copyright text</footer></body></html>`;

test("the converter keeps headings, lists, a table, a code block and a formula, and drops the page's furniture", () => {
  const { title, text } = htmlToText(PAGE);
  assert.equal(title, "Binary search - Docs");
  assert.match(text, /^# Binary search$/m);
  assert.match(text, /in O\(log n\) time\./);
  assert.match(text, /^- Needs sorted input\n {2}- ascending order\n- Halves the range$/m);
  assert.match(text, /^\| Case \| Cost \|\n\| --- \| --- \|\n\| best \| O\(1\) \|\n\| worst \\\| average \| O\(log n\) \|$/m);
  assert.match(text, /^```python\ndef search\(a, x\):\n {4}lo, hi = 0, len\(a\)\n {4}while lo < hi:\n {8}mid = \(lo \+ hi\) \/\/ 2\n```$/m);
  assert.match(text, /\$\\lceil \\log_2 n \\rceil\$ counts the steps/);
  for (const gone of ["Menu", "Copyright", "alert", "garbled copy", "p{}"]) assert.ok(!text.includes(gone), `${gone} is dropped`);
});

test("a link that only marks its own place on the page (a chain, a pilcrow, a hash) is dropped; a real link's words stay", () => {
  const page = `<html><body><main><h3>Activity 1.3.4 <a class="permalink" href="#a">🔗</a></h3>
<p>Row operations keep the solutions. <a href="#p1">¶</a> <a href="#p2" class="headerlink">link</a> See <a href="/more">the next section</a>.</p></main></body></html>`;
  const { text } = htmlToText(page);
  assert.match(text, /^### Activity 1\.3\.4$/m);
  assert.match(text, /Row operations keep the solutions\. See the next section\./);
  for (const gone of ["🔗", "¶", "link See"]) assert.ok(!text.includes(gone), `${gone} is dropped`);
});

test("a formula keeps its fractions, powers and tables, from its LaTeX where the page has it and from its markup where not", () => {
  const read = (body: string) => htmlToText(`<html><body><main><p>${body}</p></main></body></html>`).text;
  const row = (...cells: string[]) => `<mtr>${cells.map((c) => `<mtd><mn>${c}</mn></mtd>`).join("")}</mtr>`;
  assert.equal(
    read(`So <math class="mwe-math-element" data-mw='{"name":"math","body":{"extsrc":"T(n) = a \\\\; T\\\\left(\\\\frac{n}{b}\\\\right)"}}'><mi>T</mi></math> holds.`),
    "So $T(n) = a \\; T\\left(\\frac{n}{b}\\right)$ holds.",
  );
  assert.equal(read(`<math alttext="x^{2}"><msup><mi>x</mi><mn>2</mn></msup></math>`), "$x^{2}$");
  const markup: [string, string][] = [
    ["<mi>a</mi><mi>T</mi><mo>(</mo><mfrac><mi>n</mi><mi>b</mi></mfrac><mo>)</mo>", "$aT(\\frac{n}{b})$"],
    ["<mi>O</mi><mo>(</mo><msup><mi>n</mi><mi>c</mi></msup><mi>log</mi><mo>\u2061</mo><mi>n</mi><mo>)</mo>", "$O(n^{c}\\log n)$"],
    ["<msup><mrow><mo>(</mo><mi>a</mi><mo>)</mo></mrow><mn>2</mn></msup><mo>≤</mo><msqrt><msub><mi>x</mi><mn>1</mn></msub></msqrt>", "${(a)}^{2}≤\\sqrt{x_{1}}$"],
    ["<munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><mover><mi>v</mi><mo>→</mo></mover>", "$∑_{i=1}^{n}\\vec{v}$"],
    [`<mo>[</mo><mtable>${row("1", "2")}${row("3", "4")}</mtable><mo>]</mo>`, "$[\\begin{matrix} 1 & 2 \\\\ 3 & 4 \\end{matrix}]$"],
  ];
  for (const [math, tex] of markup) assert.equal(read(`<math><mrow>${math}</mrow></math>`), tex);
  assert.equal(read(`Check that <img class="ql-img-inline-formula" src="a.svg" alt="currentNode"> is smaller.`), "Check that $currentNode$ is smaller.");
});

/** A formula as some books draw it: a picture that places each letter. */
const DRAWN = `<span class="pretex-inline"><svg class="pretex"><text><tspan>R</tspan></text><text><tspan>n</tspan></text></svg></span>`;

test("a formula drawn letter by letter leaves a mark, an icon leaves none, and a picture that carries its LaTeX gives it", () => {
  const page = `<html><body><main><h2>Labels <svg><path d="M0 0"/></svg></h2><p>Use ${DRAWN} to label points.</p><div class="pretex-display">${DRAWN}</div>
<p>Here <img src="img1.png" alt="$ x^2 + 1$"> is positive <img src="cat.png" alt="A cat for $5">always.</p></main></body></html>`;
  const { text } = htmlToText(page);
  assert.equal(text, `## Labels\n\nUse ${UNREAD_DRAWING} to label points.\n\n${UNREAD_DRAWING}\n\nHere $x^2 + 1$ is positive always.`);
  assert.equal(unreadDrawings(text), 2);
});

test("saving a page whose formulas are pictures tells the model how many the app cannot read", async () => {
  const study = tempStudy();
  try {
    const page = (formulas: string) => `<html><body><main><h1>Vectors</h1><p>${"A vector has a length and a direction. ".repeat(20)}${formulas}</p></main></body></html>`;
    const fetchImpl = fakeFetch({ "https://drawn.example/": () => htmlResponse(page(DRAWN.repeat(3))), "https://plain.example/": () => htmlResponse(page("")) });
    const [save] = sourceTools({ store: new SourceStore(study.dir), subject: "la", db: study.db, reader: "planner", page: { fetch: fetchImpl } });
    assert.match((await save!.run({ url: "https://drawn.example/" })).text, /cannot read 3 of its formulas or drawings/);
    assert.doesNotMatch((await save!.run({ url: "https://plain.example/" })).text, /cannot read/);
  } finally {
    study.dispose();
  }
});

test("a quote can span lines and still distinguishes different words and capital letters", () => {
  const text = "Each step halves\nthe  range, so it is fast.\n\nThe next paragraph.";
  const found = locateQuote(text, "halves the range, so");
  assert.ok(found);
  assert.equal(text.slice(found.start, found.end), "halves\nthe  range, so");
  assert.equal(locateQuote(text, "halves the ranges, so"), null);
  assert.equal(locateQuote(text, "Halves the range"), null, "capital letters count");
  assert.equal(locateQuote(text, "   "), null);
});

test("source lists and writer outlines follow sharing, renaming and replacement under the same id", () => {
  const dir = tempStudyDir();
  try {
    const store = new SourceStore(dir.dir);
    const other = new SourceStore(dir.dir);
    const add = (text: string) => store.add({ kind: "yours", text, original: Buffer.from(text), originalExtension: "md", url: "", title: "Trees", short: "Trees", subject: "cd", contentType: "text/markdown" }).record;
    const first = add("# Roots\n\nStart at the root.");
    assert.match(ownPagesOf(store, "cd")[0]!.headings, /Roots/);
    const list = store.list();
    list[0]!.subjects.push("xx");
    assert.equal(store.record(first.id, "xx"), null);
    other.join(first, "ab");
    assert.deepEqual(store.index().record(first.id, "ab")?.subjects, ["ab", "cd"]);
    store.update({ ...store.record(first.id)!, short: "Trunk" });
    assert.equal(ownPagesOf(store, "cd", new Set([first.id]))[0]?.short, "Trunk");
    assert.equal(ownPagesOf(store, "cd")[0]?.forGaps, false);
    other.release(first.id, "ab");
    store.release(first.id, "cd");
    assert.equal(store.record(first.id), null);
    assert.equal(add("# Leaves\n\nA leaf has no children.").id, first.id);
    assert.match(ownPagesOf(store, "cd")[0]!.headings, /Leaves/);
  } finally {
    dir.remove();
  }
});

test("the same text saved twice is one source; a second subject is added to it", () => {
  const dir = tempStudyDir();
  try {
    const store = new SourceStore(dir.dir, () => new Date("2026-11-24T10:00:00Z"));
    const one = { text: "Same words here.\nOn two lines.", original: new TextEncoder().encode("<p>Same</p>"), originalExtension: "html" as const, url: "https://a.example/x", title: "A", short: "Docs A", subject: "cd", contentType: "text/html" };
    const first = store.add(one);
    assert.equal(first.duplicate, false);
    assert.equal(first.record.id, "web-01");
    // The same words with different line breaks are the same text.
    const again = store.add({ ...one, text: "Same words   here. On two\nlines.", url: "https://b.example/y" });
    assert.equal(again.duplicate, true);
    assert.equal(again.record.id, "web-01");
    const other = store.add({ ...one, subject: "sd" });
    assert.equal(other.duplicate, true);
    assert.deepEqual(store.record("web-01")?.subjects, ["cd", "sd"]);
    const second = store.add({ ...one, text: "Different words altogether." });
    assert.equal(second.record.id, "web-02");
    assert.deepEqual(store.list().map((r) => r.id), ["web-01", "web-02"]);

    // The folder holds the record, the saved text and the original.
    for (const file of ["record.json", "text.txt", "original.html"]) assert.ok(existsSync(join(dir.dir, "sources", "web-01", file)), file);
    const record = JSON.parse(readFileSync(join(dir.dir, "sources", "web-01", "record.json"), "utf8")) as Record<string, unknown>;
    assert.equal(record["kind"], "web");
    assert.equal(record["short"], "Docs A");
    assert.equal(record["takenAt"], "2026-11-24T10:00:00.000Z");
    assert.equal(store.text("web-02"), "Different words altogether.");
    assert.equal(store.text("../x"), null);
  } finally {
    dir.remove();
  }
});

const htmlResponse = (body: string, extra: ResponseInit & { url?: string } = {}): Response => {
  const res = new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, ...extra });
  if (extra.url !== undefined) Object.defineProperty(res, "url", { value: extra.url });
  return res;
};
const fakeFetch = (pages: Record<string, () => Response>): typeof fetch =>
  (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const make = pages[url];
    if (make === undefined) return new Response("missing", { status: 404 });
    const res = make();
    if (res.url === "") Object.defineProperty(res, "url", { value: url });
    return res;
  }) as typeof fetch;

test("a page that needs JavaScript or a sign-in, a PDF and a private address are refused with a reason", async () => {
  const fetchImpl = fakeFetch({
    "https://spa.example/": () => htmlResponse("<html><body><div id=root></div><noscript>Please enable JavaScript to run this app.</noscript></body></html>"),
    "https://login.example/": () => new Response("denied", { status: 403, headers: { "content-type": "text/html" } }),
    "https://files.example/a.pdf": () => new Response("%PDF-1.4", { status: 200, headers: { "content-type": "application/pdf" } }),
    "https://data.example/x": () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
  });
  const reason = async (url: string): Promise<string> => {
    try {
      await takePage(url, { fetch: fetchImpl });
    } catch (e) {
      assert.ok(e instanceof PageRefused);
      return e.message;
    }
    return "accepted";
  };
  assert.match(await reason("https://spa.example/"), /almost no text.*JavaScript or a sign-in/);
  assert.match(await reason("https://login.example/"), /sign-in/);
  assert.match(await reason("https://files.example/a.pdf"), /PDF/);
  assert.match(await reason("https://data.example/x"), /cannot be saved/);
  assert.match(await reason("http://localhost:8080/secret"), /private network/);
  assert.match(await reason("http://192.168.1.5/router"), /private network/);
  assert.match(await reason("file:///etc/passwd"), /only web addresses/);
  assert.match(await reason("not a url"), /not a web address/);
  assert.equal(isPrivateHost("docs.python.org"), false);
  assert.equal(isPrivateHost("172.20.0.1"), true);
  assert.equal(isPrivateHost("[::1]"), true);
});

test("plain text and Markdown pages are saved as they are", async () => {
  const body = `# Heap notes\n\n${"A heap keeps its smallest item on top. ".repeat(20)}`;
  const fetchImpl = fakeFetch({ "https://raw.example/heap.md": () => new Response(body, { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } }) });
  const page = await takePage("https://raw.example/heap.md", { fetch: fetchImpl });
  assert.equal(page.originalExtension, "md");
  assert.equal(page.title, "Heap notes");
  assert.ok(page.text.startsWith("# Heap notes"));
});

test("the three tools save a page, find passages with their place, and read on from a place", async () => {
  const dir = tempStudy();
  try {
    const store = new SourceStore(dir.dir);
    const fetchImpl = fakeFetch({ "https://docs.example/bs": () => htmlResponse(PAGE) });
    const [save, search, read] = sourceTools({ store, subject: "cd", db: dir.db, reader: "writer", page: { fetch: fetchImpl } });
    assert.deepEqual([save?.name, search?.name, read?.name], ["save_page", "search_sources", "read_source"]);

    const saved = await save!.run({ url: "https://docs.example/bs", short_name: "Search docs" });
    assert.ok(saved.isError !== true);
    assert.match(saved.text, /Saved as web-01 \("Search docs"\)/);
    assert.match(saved.text, /# Binary search \(at 0\)/);
    const duplicate = await save!.run({ url: "https://docs.example/bs" });
    assert.match(duplicate.text, /Already saved as web-01/);
    const refused = await save!.run({ url: "https://docs.example/missing" });
    assert.equal(refused.isError, true);
    assert.match(refused.text, /Not saved: .*404/);

    const found = await search!.run({ query: "how many steps does halving the range need" });
    assert.match(found.text, /^1\. \[web-01 "Search docs" at \d+\]/);
    assert.match(found.text, /halves the range/);
    const none = await search!.run({ query: "quantum chromodynamics" });
    assert.match(none.text, /No saved passage/);

    const passage = searchSources(store, "cd", "halving rule sorted")[0];
    assert.ok(passage);
    assert.equal(store.text("web-01")?.startsWith(passage.text.slice(0, 40), passage.at), true, "the place is where the passage starts");
    assert.deepEqual(searchSources(store, "sd", "halving rule sorted"), [], "another subject's search does not see it");

    const first = readSource(store, "web-01", 0, 50);
    assert.equal(first?.text.length, 50);
    assert.equal(first?.next, 50);
    const text = store.text("web-01") ?? "";
    const rest = readSource(store, "web-01", 50, 100000);
    assert.equal(rest?.text, text.slice(50, 50 + 12000), "a read is capped");
    const reply = await read!.run({ source: "web-01", from: 10, length: 20 });
    assert.match(reply.text, /^\[web-01, characters 10 to 30 of \d+\. Continue with from=30\.\]/);
    assert.equal((await read!.run({ source: "web-99" })).isError, true);
  } finally {
    dir.dispose();
  }
});

test("source tools look up plain spellings but read, resume and identify duplicates in saved coordinates", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const prefix = "One\u200B page.\n\f\n";
    const body = "## A\uE88E heading\n\u0088 Cafe\u0301’s oﬃce co\u00ADoperate.";
    const text = prefix + body;
    const source = { text, original: new TextEncoder().encode(text), originalExtension: "txt", url: "", title: "A\u200B title", short: "Guide", subject: "cd", contentType: "text/plain" };
    const { record } = store.add(source);
    assert.equal(store.text(record.id), text);
    assert.equal(record.title, "A title");
    assert.equal(store.add({ ...source, text: text.replace(" page", "   page") }).record.id, record.id);
    const [, search, read] = sourceTools({ store, subject: "cd", db: study.db, reader: "writer" });
    for (const query of ["cafe", "café", "office", "cooperate", "Cafe's office"]) {
      const passage = searchSources(store, "cd", query)[0]!;
      assert.equal(passage.page, 2);
      assert.equal(passage.at, prefix.length);
      assert.match(passage.text, /• Cafe\u0301’s oﬃce cooperate/);
      assert.doesNotMatch((await search!.run({ query })).text, /[\p{Co}\p{Cf}\u0088]/u);
    }
    const first = await read!.run({ source: record.id, length: prefix.length });
    assert.ok(first.text.includes("Continue with from=" + prefix.length));
    assert.ok(first.text.endsWith("One page.\n\f\n"));
    const last = await read!.run({ source: record.id, from: prefix.length });
    assert.ok(last.text.endsWith("## A  heading\n• Cafe\u0301’s oﬃce cooperate."));
    assert.equal(store.add({ ...source, text: text.replace("oﬃce", "office") }).duplicate, false, "source identity is stricter than a quotation");
  } finally {
    study.dispose();
  }
});

test("a search returns at most 8 passages, and no more than 4 from one source", () => {
  const dir = tempStudyDir();
  try {
    const store = new SourceStore(dir.dir);
    const paragraphs = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} about hashing. ${"The hash map stores keys and values for fast lookup. ".repeat(10)}`).join("\n\n");
    store.add({ text: paragraphs, original: new Uint8Array(), originalExtension: "txt", url: "https://a.example", title: "A", short: "A", subject: "cd", contentType: "text/plain" });
    store.add({ text: `Other page. ${"A hash map is also called a dictionary. ".repeat(30)}`, original: new Uint8Array(), originalExtension: "txt", url: "https://b.example", title: "B", short: "B", subject: "cd", contentType: "text/plain" });
    const found = searchSources(store, "cd", "hash map lookup");
    assert.ok(found.length <= 8);
    assert.ok(found.filter((p) => p.source === "web-01").length <= 4);
    assert.ok(found.some((p) => p.source === "web-02"));
  } finally {
    dir.remove();
  }
});
