// A large dummy library, for tuning and photographing the Library's graph (M36.2): about 300 notes in three courses, each
// course in several plan sections, with prerequisite, "follows from" and "kind of" links that mostly stay inside a section,
// a few notes two courses share, a few general notes no course holds, and a third of the notes not written yet (shells).
//
// This file is only data: it makes the same library every time (a fixed seed) and touches no folder, so the tests can build
// the graph from it too. scripts/seed-design-steps.ts ("graph-large") writes it into a dummy study folder.
import type { LibraryGraph, NotePlacement, NoteGraph } from "../src/shared/notes.ts";

export interface LargeCourse {
  code: string;
  name: string;
  sections: { title: string; notes: string[] }[];
}

const COURSES: LargeCourse[] = [
  {
    code: "cd",
    name: "Coding",
    sections: [
      { title: "Arrays and strings", notes: ["Array", "String", "Dynamic array", "Two pointers", "Prefix sum", "Sliding window", "Fixed-size window", "In-place update", "Matrix traversal", "Kadane's algorithm", "Interval merging", "Difference array", "Reservoir sampling", "Bit manipulation", "Palindrome check"] },
      { title: "Hashing", notes: ["Hash function", "Hash map", "Hash set", "Collision handling", "Frequency counting", "Two-sum with a map", "Anagram grouping", "Rolling hash", "Bloom filter", "LRU cache", "Consistent hashing", "Open addressing"] },
      { title: "Lists, stacks and queues", notes: ["Linked list", "Doubly linked list", "Fast and slow pointers", "List reversal", "Stack", "Queue", "Deque", "Monotonic stack", "Min stack", "Expression evaluation", "Parentheses matching", "Circular buffer", "Skip list"] },
      { title: "Sorting and searching", notes: ["Sorting", "Insertion sort", "Merge sort", "Quicksort", "Counting sort", "Binary search", "Binary search on the answer", "Halving a range", "Logarithmic time", "Search in a rotated array", "Quickselect", "Stable sort", "Radix sort"] },
      { title: "Trees", notes: ["Tree", "Binary tree", "Tree traversal", "Preorder", "Inorder", "Postorder", "Level-order", "Binary search tree", "Balanced tree", "Lowest common ancestor", "Tree diameter", "Tree serialisation", "Trie", "Segment tree", "Fenwick tree", "AVL tree", "Red-black tree"] },
      { title: "Heaps", notes: ["Heap", "Priority queue", "Heapify", "Top K", "Merge k lists", "Median of a stream", "Heap sort", "Task scheduling"] },
      { title: "Graphs", notes: ["Graph", "Adjacency list", "Breadth-first search", "Depth-first search", "Connected components", "Topological sort", "Cycle detection", "Shortest path", "Dijkstra's algorithm", "Bellman-Ford", "Union-find", "Minimum spanning tree", "Grid as a graph", "Bipartite check", "A* search", "Strongly connected components"] },
      { title: "Recursion and dynamic programming", notes: ["Recursion", "Base case", "Backtracking", "Memoisation", "Dynamic programming", "Tabulation", "Knapsack", "Longest common subsequence", "Edit distance", "Coin change", "Longest increasing subsequence", "State compression", "Subsets", "Permutations", "Matrix chain multiplication"] },
    ],
  },
  {
    code: "sd",
    name: "System design",
    sections: [
      { title: "Basics", notes: ["Latency", "Throughput", "Availability", "Reliability", "Scalability", "Back-of-envelope estimates", "Requirements gathering", "Functional and non-functional requirements", "Service level agreement", "Service level objective", "Percentiles", "Single point of failure", "Capacity planning"] },
      { title: "Networking", notes: ["DNS", "TCP", "UDP", "HTTP", "HTTPS", "TLS handshake", "REST", "gRPC", "WebSocket", "Long polling", "Content delivery network", "Forward proxy", "IP addressing", "Anycast"] },
      { title: "Load balancing and caching", notes: ["Load balancer", "Round robin", "Least connections", "Cache", "Cache-aside", "Write-through cache", "Write-back cache", "Eviction policy", "Cache stampede", "Hot key", "Reverse proxy", "Rate limiter", "Sticky sessions", "Load shedding"] },
      { title: "Storage", notes: ["Relational database", "Index", "B-tree", "Log-structured merge tree", "Transaction", "ACID", "Isolation level", "NoSQL", "Key-value store", "Document store", "Wide-column store", "Object storage", "Normalisation", "Denormalisation", "Write-ahead log", "Compaction"] },
      { title: "Distributed data", notes: ["Replication", "Leader and followers", "Multi-leader replication", "Sharding", "Partition key", "Rebalancing", "CAP theorem", "Eventual consistency", "Quorum", "Consensus", "Raft", "Paxos", "Two-phase commit", "Saga", "Gossip protocol"] },
      { title: "Messaging", notes: ["Message queue", "Publish and subscribe", "Kafka log", "Delivery guarantees", "Idempotency", "Dead-letter queue", "Backpressure", "Event sourcing", "CQRS", "Outbox pattern", "Exactly-once processing"] },
      { title: "Case studies", notes: ["URL shortener", "Pastebin", "News feed", "Chat system", "Rate-limited API", "Video streaming", "Ride matching", "Search autocomplete", "Notification system", "Web crawler", "File sync", "Distributed counter", "Typeahead service"] },
    ],
  },
  {
    code: "ds",
    name: "Data science",
    sections: [
      { title: "Data handling", notes: ["Dataset", "Feature", "Label", "Missing values", "Outliers", "Tidy data", "Dataframe", "Joins", "Group-by", "Pivot table", "Data cleaning", "Sampling", "Encoding categories"] },
      { title: "Statistics basics", notes: ["Mean", "Median", "Variance", "Standard deviation", "Distribution", "Normal distribution", "Central limit theorem", "Confidence interval", "Hypothesis test", "p-value", "Effect size", "Correlation", "Bayes' rule", "Law of large numbers", "Bootstrap"] },
      { title: "Linear models", notes: ["Linear regression", "Least squares", "Residuals", "Regularisation", "Ridge regression", "Lasso", "Logistic regression", "Odds", "Decision boundary", "Multicollinearity", "Feature scaling", "Polynomial features", "Generalised linear model"] },
      { title: "Evaluating models", notes: ["Train-test split", "Overfitting", "Underfitting", "Bias-variance trade-off", "Cross-validation", "Accuracy", "Precision and recall", "F1 score", "ROC curve", "Confusion matrix", "Calibration", "Data leakage", "Learning curve", "Hyperparameter search"] },
      { title: "Trees and ensembles", notes: ["Decision tree", "Entropy", "Gini impurity", "Random forest", "Bagging", "Boosting", "Gradient boosting", "Feature importance", "Pruning", "Out-of-bag error", "Extra trees"] },
      { title: "Neural networks", notes: ["Perceptron", "Neural network", "Activation function", "Backpropagation", "Gradient descent", "Learning rate", "Batch normalisation", "Dropout", "Convolution", "Pooling", "Recurrent network", "Attention", "Embedding", "Loss function", "Transformer", "Optimiser"] },
      { title: "Unsupervised learning", notes: ["Clustering", "K-means", "Hierarchical clustering", "DBSCAN", "Principal component analysis", "Dimensionality reduction", "t-SNE", "Anomaly detection", "Silhouette score", "Gaussian mixture", "Association rules"] },
    ],
  },
];

/** Notes that a second course holds too: the title, and where the second course puts it. */
const SHARED: { title: string; course: string; section: string }[] = [
  { title: "Hash function", course: "sd", section: "Load balancing and caching" },
  { title: "Bloom filter", course: "sd", section: "Storage" },
  { title: "LRU cache", course: "sd", section: "Load balancing and caching" },
  { title: "Consistent hashing", course: "sd", section: "Load balancing and caching" },
  { title: "Median of a stream", course: "ds", section: "Statistics basics" },
  { title: "Reservoir sampling", course: "ds", section: "Data handling" },
  { title: "Priority queue", course: "sd", section: "Messaging" },
  { title: "Gradient descent", course: "cd", section: "Recursion and dynamic programming" },
];

/** General notes: no course holds them, and notes of every course lean on them. */
const GENERAL = ["Big-O notation", "Amortised analysis", "Probability", "Logarithm", "Modular arithmetic"];

export interface LargeConcept {
  id: string;
  title: string;
  /** The course that first holds the note, and its section there. */
  course: string;
  section: string;
  /** Other courses that hold the note, with the section in each. */
  also: { course: string; section: string }[];
  /** False for a shell: a note not written yet. */
  written: boolean;
  prerequisites: string[];
  kindOf: string | null;
  followsFrom: { premises: string[]; basis: string }[];
  /** For a written note: how many days ago it was started, or null for never studied. */
  startedDaysAgo: number | null;
}

export interface LargeLibrary {
  courses: LargeCourse[];
  concepts: LargeConcept[];
}

/** A small random number generator that gives the same numbers for the same seed. */
function randomFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The library: the same each time. */
export function largeLibrary(): LargeLibrary {
  const random = randomFrom(20261202);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const concepts: LargeConcept[] = [];
  const byTitle = new Map<string, LargeConcept>();
  const counters: Record<string, number> = {};
  const make = (course: string, section: string, title: string, prefix = course): LargeConcept => {
    counters[prefix] = (counters[prefix] ?? 0) + 1;
    const concept: LargeConcept = {
      id: `${prefix}-${String(counters[prefix]).padStart(2, "0")}`,
      title,
      course,
      section,
      also: [],
      written: true,
      prerequisites: [],
      kindOf: null,
      followsFrom: [],
      startedDaysAgo: null,
    };
    concepts.push(concept);
    byTitle.set(title, concept);
    return concept;
  };

  const sectionNotes = new Map<string, LargeConcept[]>();
  for (const course of COURSES) {
    for (const section of course.sections) {
      sectionNotes.set(`${course.code}/${section.title}`, section.notes.map((title) => make(course.code, section.title, title)));
    }
  }
  // A shared note joins a section of its second course, in the middle of the section's notes so the others can lean on it.
  for (const s of SHARED) {
    const concept = byTitle.get(s.title) as LargeConcept;
    concept.also.push({ course: s.course, section: s.section });
    const list = sectionNotes.get(`${s.course}/${s.section}`) as LargeConcept[];
    list.splice(Math.floor(list.length / 2), 0, concept);
  }
  const general = GENERAL.map((title, i) => {
    const concept: LargeConcept = { id: `lib-${String(i + 1).padStart(2, "0")}`, title, course: "", section: "", also: [], written: true, prerequisites: [], kindOf: null, followsFrom: [], startedDaysAgo: null };
    concepts.push(concept);
    return concept;
  });

  // Links. Most stay inside a section; some reach an earlier section of the course; a few reach another course.
  const addPrerequisite = (note: LargeConcept, from: LargeConcept): void => {
    if (from !== note && !note.prerequisites.includes(from.id)) note.prerequisites.push(from.id);
  };
  for (const course of COURSES) {
    const earlier: LargeConcept[] = [];
    for (const section of course.sections) {
      const list = sectionNotes.get(`${course.code}/${section.title}`) as LargeConcept[];
      list.forEach((note, i) => {
        const before = list.slice(0, i);
        // A shared note is linked into its second course by a prerequisite from that section only.
        if (note.course !== course.code) {
          if (before.length > 0) addPrerequisite(note, pick(before));
          return;
        }
        if (before.length > 0) {
          addPrerequisite(note, random() < 0.6 ? (before[before.length - 1] as LargeConcept) : pick(before));
          if (before.length > 1 && random() < 0.25) addPrerequisite(note, pick(before));
        }
        if (earlier.length > 0 && (before.length === 0 ? random() < 0.7 : random() < 0.12)) addPrerequisite(note, pick(earlier));
        if (before.length > 1 && random() < 0.08) note.kindOf = (pick(before) as LargeConcept).id;
        if (before.length > 2 && random() < 0.07) {
          const premises = [pick(before), pick(before)].filter((p, k, all) => all.indexOf(p) === k);
          if (premises.length === 2) note.followsFrom.push({ premises: premises.map((p) => p.id), basis: `${premises[0]?.title} and ${premises[1]?.title} together give ${note.title}` });
        }
        if (random() < 0.03) {
          const other = COURSES.filter((c) => c.code !== course.code);
          const otherSection = pick(pick(other).sections);
          addPrerequisite(note, pick(sectionNotes.get(`${other.find((c) => c.sections.includes(otherSection))?.code}/${otherSection.title}`) ?? list));
        }
      });
      earlier.push(...list);
    }
  }
  // Every course leans on the general notes: a few notes of each point to one.
  for (const note of concepts) {
    if (note.id.startsWith("lib-")) continue;
    if (random() < 0.035) addPrerequisite(note, pick(general));
  }
  general.forEach((g, i) => {
    if (i > 0 && random() < 0.5) addPrerequisite(g, pick(general.slice(0, i)));
  });

  // Written or not, and how long ago the written ones were started (about a third of the written ones are studied).
  for (const note of concepts) {
    note.written = note.id.startsWith("lib-") || random() < 0.68;
    note.startedDaysAgo = note.written && random() < 0.45 ? 1 + Math.floor(random() * 40) : null;
    // A shell has no "follows from": the plan has none to give it.
    if (!note.written) note.followsFrom = [];
  }
  return { courses: COURSES, concepts };
}

/** The graph the Library screen would load for the library: written notes and shells, their links, and each note's places. */
export function largeLibraryGraph(library: LargeLibrary = largeLibrary()): LibraryGraph {
  const idOf = new Set(library.concepts.map((c) => c.id));
  const courseName = new Map(library.courses.map((c) => [c.code, c.name]));
  const graph: NoteGraph = { notes: [], prerequisites: [], arguments: [], kindOf: [] };
  const placements: Record<string, NotePlacement[]> = {};
  for (const c of library.concepts) {
    graph.notes.push({ id: c.id, title: c.title, subject: courseName.get(c.course) ?? "General", term: c.title.toLowerCase(), ...(c.written ? {} : { shell: true as const }) });
    if (c.course !== "") placements[c.id] = [c, ...c.also.map((a) => ({ ...a }))].map((p) => ({ course: p.course, courseName: courseName.get(p.course) as string, courseOrder: library.courses.findIndex((c) => c.code === p.course), section: p.section }));
    for (const from of c.prerequisites) if (idOf.has(from)) graph.prerequisites.push({ from, to: c.id });
    if (c.kindOf !== null) graph.kindOf.push({ child: c.id, parent: c.kindOf });
    c.followsFrom.forEach((a, i) => graph.arguments.push({ id: `${c.id}#${i + 1}`, conclusion: c.id, premises: a.premises, basis: a.basis }));
  }
  return { graph, recall: {}, placements, unreadable: [] };
}
