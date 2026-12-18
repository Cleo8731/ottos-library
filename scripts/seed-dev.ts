// Writes about 16 sample notes into a study folder, to try the Library screens during
// development. They are sample text, not study material, and the app never writes them
// itself. The folder must be named in OTTO_STUDY_DIR, so the sample notes can never land
// in the user's real study folder by accident.
//
//   OTTO_STUDY_DIR=C:\temp\otto-dev npm run seed:dev
import { studyDirPath, STUDY_DIR_ENV } from "../src/core/study-folder.ts";
import { NoteStore, modelWriter } from "../src/core/notes/store.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import type { Claim, ClaimBasis, ClaimsFile } from "../src/shared/claims.ts";
import type { NoteDraft } from "../src/shared/notes.ts";

const chosen = process.env[STUDY_DIR_ENV];
if (chosen === undefined || chosen.trim() === "") {
  console.error(`Set ${STUDY_DIR_ENV} to a folder for the sample notes. This script never writes to the default study folder.`);
  process.exit(1);
}
const studyDir = studyDirPath();

const CODING = "Coding";
const DESIGN = "System design";

// Saved sources the sample claims quote, saved as the Librarian saves a web page: the page as it was fetched, with the tags in its head
// that name its author, date and site, and its text with the page's headings. Everything in them is made up for development: the
// sites are under example.org and example.net, which no one can own, and the people do not exist. Each claim's quote is looked up
// in the text.
interface SamplePage {
  title: string;
  url: string;
  site: string;
  author: string;
  published: string;
  subject: string;
  text: string;
}

const SOURCES: Record<string, SamplePage> = {
  "web-01": {
    title: "Hash tables",
    url: "https://algorithms.example.org/hash-tables",
    site: "Sample Algorithms Notes",
    author: "Jordan Sample",
    published: "2023-04-12T09:00:00Z",
    subject: "cd",
    text: `# Hash tables

Sample text for development, not a real source.

## How a hash map works

A hash map stores key and value pairs. It runs the key through a hash function, which gives a number, and uses that number to choose a position in an array.

A lookup, an insert and a delete each take constant time on average, because the position is computed from the key rather than found by searching.

## Collisions

Two different keys can hash to the same position. This is called a collision. A hash map must handle collisions, for example by keeping a short list of entries at each position.

In the worst case, when many keys collide, a lookup can take time proportional to the number of items.
`,
  },
  "web-02": {
    title: "Consistent hashing",
    url: "https://systems.example.net/primer/consistent-hashing",
    site: "Sample Systems Primer",
    author: "Riley Example",
    published: "2022-09",
    subject: "sd",
    text: `# Consistent hashing

Sample text for development, not a real source.

## The ring

Consistent hashing places the servers on a ring by hashing their names. Each key is hashed onto the same ring and goes to the first server found going clockwise.

## Adding a server

When a server joins, only the keys between it and the server before it move. With n servers and K keys, about K/(n+1) keys move. A plain hash mod n scheme moves almost every key when n changes.
`,
  },
  "web-03": {
    title: "Arrays and searching",
    url: "https://algorithms.example.org/arrays-and-searching",
    site: "Sample Algorithms Notes",
    author: "Jordan Sample",
    published: "2023-05-02T09:00:00Z",
    subject: "cd",
    text: `# Arrays and searching

Sample text for development, not a real source.

## Arrays

An array stores its items one after another in a block of memory. Because every item takes the same amount of space, the item at position i is found by arithmetic, in one step, whatever the length of the array.

Inserting an item in the middle of an array is slow. Every item after the new one has to move over by one place, so the work grows with the number of items that follow.

## Binary search

Binary search finds a value in a sorted array. It compares the value with the middle item. If the middle item is too large, the search continues in the left half; if it is too small, in the right half. Each comparison discards half of the remaining items.

Binary search only works on sorted data. On an unsorted array the middle item says nothing about which half holds the value.

### How fast it is

A range of n items can be halved at most log2(n) times before one item is left. For n = 1,000 that is about 10 halvings, and for n = 1,000,000 about 20.
`,
  },
};

/** A sample page as the site would serve it: its head's tags, and its text's headings and paragraphs as HTML. */
function pageHtml(page: SamplePage): string {
  const esc = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const body = page.text
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const h = /^(#{1,6}) (.+)$/.exec(block);
      return h?.[1] !== undefined && h[2] !== undefined ? `<h${h[1].length}>${esc(h[2])}</h${h[1].length}>` : `<p>${esc(block)}</p>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(page.title)} - ${esc(page.site)}</title>
<meta name="author" content="${esc(page.author)}">
<meta property="og:site_name" content="${esc(page.site)}">
<meta property="article:published_time" content="${esc(page.published)}">
</head>
<body><main>
${body}
</main></body>
</html>
`;
}

/** A claim's basis: a passage of a saved source, quoted word for word. */
function quote(source: string, phrase: string): ClaimBasis {
  if (!(SOURCES[source]?.text ?? "").includes(phrase)) throw new Error(`the sample source ${source} does not contain: ${phrase}`);
  return { kind: "quote", source, quote: phrase };
}
const computed = (detail: string): ClaimBasis => ({ kind: "computed", detail });
const reasoned = (...from: string[]): ClaimBasis => ({ kind: "reasoned", from });
const cited = (id: string, basis: ClaimBasis): Claim => ({ id, basis, status: "cited" });

const claimsFile = (claims: Claim[]): ClaimsFile => ({ claims });

/** The claims files of the sample notes that have one. A note with none is not ready to study. */
const CLAIMS: Record<string, ClaimsFile> = {
  "cd-01": claimsFile([
    cited("c1", quote("web-03", "the item at position i is found by arithmetic, in one step, whatever the length of the array")),
    cited("c2", reasoned("c1")),
    cited("c3", quote("web-03", "Every item after the new one has to move over by one place")),
  ]),
  "cd-02": claimsFile([
    cited("c1", quote("web-01", "A hash map stores key and value pairs.")),
    cited("c2", quote("web-01", "A lookup, an insert and a delete each take constant time on average")),
    cited("c3", quote("web-01", "Two different keys can hash to the same position.")),
    // A disputed claim (M33.1): the Library marks it "(disputed)" and the Teacher never sees it (M33.2).
    { id: "c4", basis: reasoned("c2", "c3"), status: "disputed" },
  ]),
  // cd-03 has no claims file, so it is not ready to study.
  "cd-05": claimsFile([
    cited("c1", quote("web-03", "Binary search finds a value in a sorted array.")),
    cited("c2", quote("web-03", "If the middle item is too large, the search continues in the left half; if it is too small, in the right half.")),
    cited("c3", quote("web-03", "Each comparison discards half of the remaining items.")),
    cited("c4", quote("web-03", "Binary search only works on sorted data.")),
  ]),
  "cd-06": claimsFile([
    cited("c1", computed("n items halved k times leaves n / 2^k items")),
    cited("c2", quote("web-03", "A range of n items can be halved at most log2(n) times before one item is left.")),
    cited("c3", computed("log2(1000) = 9.97 and log2(1000000) = 19.93, rounded")),
  ]),
  "cd-07": claimsFile([
    cited("c1", reasoned("c2", "c3")),
    cited("c2", quote("web-03", "Each comparison discards half of the remaining items.")),
    cited("c3", quote("web-03", "A range of n items can be halved at most log2(n) times before one item is left.")),
  ]),
};

type Sample = Partial<NoteDraft> & Pick<NoteDraft, "id" | "title" | "body"> & { subject: string };

const samples: Sample[] = [
  {
    id: "cd-01",
    subject: CODING,
    title: "Array",
    terms: ["array"],
    sources: [{ id: "web-03", kind: "web" }],
    body: `An array keeps items one after another in memory, so the item at position \`i\` is found in one step.⟦c1⟧

Reading or writing by position is fast.⟦c2⟧ Inserting in the middle is slow, because every later item must move over by one place.⟦c3⟧`,
  },
  {
    id: "cd-02",
    subject: CODING,
    title: "Hash map",
    terms: ["hash map", "dictionary"],
    prerequisites: ["cd-01"],
    body: `A hash map stores pairs of a key and a value.⟦c1⟧ It turns the key into a position in an [array](cd-01), so a lookup takes one step on average.⟦c2⟧

\`\`\`python
seen = {}
for i, x in enumerate(nums):
    if target - x in seen:
        return [seen[target - x], i]
    seen[x] = i
\`\`\`

Two different keys can land on the same position.⟦c3⟧ Good hash maps handle that, and it is why a lookup is fast *on average* and not always.⟦c4⟧`,
    sources: [{ id: "web-01", kind: "web" }],
  },
  {
    id: "cd-03",
    subject: CODING,
    title: "Two pointers",
    terms: ["two pointers"],
    prerequisites: ["cd-01"],
    body: `Keep two positions in an [array](cd-01) and move them toward each other, or both forward, depending on what the problem asks. It often replaces a nested loop with one pass.⟦c1⟧

Example: in a sorted array, to find two numbers that add up to a target, start one pointer at each end. If the sum is too big, move the right pointer left. If it is too small, move the left pointer right.`,
  },
  {
    id: "cd-04",
    subject: CODING,
    title: "Sliding window",
    terms: ["sliding window", "window"],
    prerequisites: ["cd-01"],
    kindOf: "cd-03",
    body: `A sliding window is a kind of [two pointers](cd-03): the pointers mark the two edges of a range that slides along the array. Grow the right edge to take in a new item. Shrink the left edge when the range breaks the rule.

\`\`\`python
left = 0
for right, x in enumerate(nums):
    total += x
    while total > limit:
        total -= nums[left]
        left += 1
    best = max(best, right - left + 1)
\`\`\`

Each item enters and leaves the window once, so the whole pass takes time proportional to the length.

**Trap.** Forgetting to shrink the window *before* recording the answer.`,
  },
  {
    id: "cd-05",
    subject: CODING,
    title: "Binary search",
    terms: ["binary search"],
    prerequisites: ["cd-01"],
    sources: [{ id: "web-03", kind: "web" }],
    body: `Binary search finds a value in a *sorted* [array](cd-01).⟦c1⟧ Look at the middle item and compare it with the value: if the middle item is too big, throw away the right half; if it is too small, throw away the left half.⟦c2⟧ Repeat on what is left. Each step throws away half of what remains.⟦c3⟧

\`\`\`python
lo, hi = 0, len(a) - 1
while lo <= hi:
    mid = (lo + hi) // 2
    if a[mid] == x:
        return mid
    if a[mid] < x:
        lo = mid + 1
    else:
        hi = mid - 1
\`\`\`

Binary search only works on sorted data.⟦c4⟧`,
  },
  {
    id: "cd-06",
    subject: CODING,
    title: "Halving a range",
    terms: ["halving"],
    sources: [{ id: "web-03", kind: "web" }],
    body: `If a range of $n$ items is cut in half again and again, how many cuts leave one item?

After $k$ cuts, about $n / 2^k$ items remain.⟦c1⟧ The range is one item when $n / 2^k = 1$, so $k = \\log_2 n$.⟦c2⟧

For $n = 1000$ that is about 10 cuts; for $n = 1{,}000{,}000$ it is about 20.⟦c3⟧`,
  },
  {
    id: "cd-07",
    subject: CODING,
    title: "Binary search takes logarithmic time",
    terms: ["logarithmic time", "O(log n)"],
    prerequisites: ["cd-05", "cd-06"],
    followsFrom: [{ premises: ["cd-05", "cd-06"], basis: "each step of cd-05 halves the range, and cd-06 counts the halvings" }],
    sources: [{ id: "web-03", kind: "web" }],
    body: `Binary search ([cd-05](cd-05)) takes $O(\\log n)$ steps on a range of $n$ items.⟦c1⟧ Each step does a fixed amount of work and halves the range.⟦c2⟧ A range of $n$ items can be halved only about $\\log_2 n$ times ([halving](cd-06)).⟦c3⟧`,
  },
  {
    id: "cd-08",
    subject: CODING,
    title: "Heap",
    terms: ["heap", "priority queue"],
    prerequisites: ["cd-01"],
    body: `A heap keeps the smallest item (a min-heap) or the largest (a max-heap) ready at the top. Adding an item and removing the top each take $O(\\log n)$ time.

\`\`\`python
import heapq
h = []
heapq.heappush(h, 5)
heapq.heappush(h, 2)
heapq.heappop(h)  # 2
\`\`\``,
  },
  {
    id: "cd-09",
    subject: CODING,
    title: "Top K with a heap",
    terms: ["top k"],
    prerequisites: ["cd-08", "cd-02"],
    body: `To find the $k$ largest items of a long list, keep a min-[heap](cd-08) of size $k$. For each new item, push it; if the heap now holds more than $k$ items, pop the smallest. When the list ends, the heap holds the $k$ largest.

To find the *most frequent* items, first count them with a [hash map](cd-02), then use the heap on the counts.`,
  },
  {
    id: "sd-01",
    subject: DESIGN,
    title: "Load balancer",
    terms: ["load balancer"],
    body: `A load balancer sits in front of several servers and sends each request to one of them. The user sees one address, and no single server takes all the traffic.

Common ways to choose a server: take turns (round robin), pick the one with the fewest open connections, or pick by a hash of the request.`,
  },
  {
    id: "sd-02",
    subject: DESIGN,
    title: "Cache",
    terms: ["cache"],
    body: `A cache keeps a copy of data that is slow to get, in a place that is quick to read, such as memory. A request that finds its data in the cache (a *hit*) skips the slow work. A request that does not (a *miss*) pays the full cost and may fill the cache.

The cost of a cache is staleness: the copy can fall behind the real data.`,
  },
  {
    id: "sd-03",
    subject: DESIGN,
    title: "Consistent hashing",
    terms: ["consistent hashing"],
    prerequisites: ["cd-02", "sd-01"],
    body: `Consistent hashing spreads keys over servers so that adding or removing a server moves few keys.

Place the servers on a ring by hashing their names. Hash each key onto the same ring, and give it to the first server found going clockwise. With $n$ servers and $K$ keys, adding one server moves only about

$$\\frac{K}{n+1}$$

keys. A plain "hash mod $n$" scheme would move almost all of them.`,
    sources: [{ id: "web-02", kind: "web" }],
  },
  {
    id: "sd-04",
    subject: DESIGN,
    title: "Database sharding",
    terms: ["sharding", "shard"],
    prerequisites: ["sd-03"],
    body: `Sharding splits one large database into pieces (shards), each on its own server. A rule chooses the shard for each row, often a hash of its key, as in [consistent hashing](sd-03).

It lets the data and the traffic grow past one machine. The price is that a query touching several shards is harder and slower.`,
  },
  {
    id: "sd-05",
    subject: DESIGN,
    title: "Replication",
    terms: ["replication", "replica"],
    body: `Replication keeps copies of the same data on several servers. If one fails, another has the data. Reads can also be spread over the copies.

With one leader taking all writes and followers copying them, a follower can be a little behind the leader. Reading from it can return old data.`,
  },
  {
    id: "sd-06",
    subject: DESIGN,
    title: "Cache-aside",
    terms: ["cache-aside"],
    prerequisites: ["sd-02"],
    kindOf: "sd-02",
    body: `Cache-aside is a kind of [cache](sd-02) where the application manages the cache itself. To read, look in the cache first; on a miss, read the database and put the result in the cache. To write, change the database and remove the cached copy.

**Trap.** Updating the cache and the database in two steps can leave them disagreeing if one step fails. Removing the cached copy is the safer second step.`,
  },
  {
    id: "sd-07",
    subject: DESIGN,
    title: "Read replicas scale reads",
    terms: ["read replicas"],
    prerequisites: ["sd-05", "sd-01"],
    followsFrom: [{ premises: ["sd-05", "sd-01"], basis: "replicas hold the data, and a balancer spreads the reads over them" }],
    body: `Adding [replicas](sd-05) and spreading reads over them with a [load balancer](sd-01) lets a system serve more reads. It does not help with writes: every write still goes to the leader.`,
  },
];

const store = await NoteStore.open(studyDir);
const sources = new SourceStore(studyDir);
for (const [id, page] of Object.entries(SOURCES)) {
  const { record } = sources.add({
    kind: "web",
    text: page.text,
    original: new TextEncoder().encode(pageHtml(page)),
    originalExtension: "html",
    url: page.url,
    title: page.title,
    short: page.site,
    subject: page.subject,
    contentType: "text/html",
  });
  if (record.id !== id) throw new Error(`the sample source meant to be ${id} was saved as ${record.id}: the folder already held other saved pages`);
}
// The sample notes name a real model, as every note the app writes does, so the byline (when switched on in Settings) reads "Written by Opus 5.5".
const writer = modelWriter({ model: "claude-opus-5-5", effort: "high" });
for (const sample of samples) {
  const draft: NoteDraft = {
    terms: [],
    prerequisites: [],
    followsFrom: [],
    kindOf: null,
    sources: [],
    ...sample,
  };
  const claims = CLAIMS[draft.id];
  const result = await store.write({
    draft,
    by: writer,
    what: `Add sample note ${draft.id}`,
    why: "Sample note for trying the Library and Learn during development.",
    ...(claims === undefined ? {} : { claims }),
  });
  console.log(`${result.commit === null ? "unchanged" : "written"} ${draft.id} ${draft.title}`);
}
console.log(`${samples.length} sample notes in ${studyDir}`);
