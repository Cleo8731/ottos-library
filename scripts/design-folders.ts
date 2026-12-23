// The dummy study folders for the visual overhaul (milestone 4, steps 1 and 2): which folders there are, how each is
// filled, and how the app runs on it. scripts/seed-design.ts builds them and scripts/design-shots.ts photographs them.
//
// A folder is filled by a list of steps, run in order against the folder through OTTO_STUDY_DIR:
//   - a seed script of this project (scripts/seed-dev.ts and the others), with its arguments, or
//   - a step of seed-design-steps.ts ("own:<name>"): the first run, shells and the course stages that no seed makes.
// A folder can be photographed with calls "1" (every model call fails at once, so a button that calls a model shows its error) or
// "hang" (every call waits for ever, so a screen shows its loading state; see src/core/calls/no-calls.ts), or "on" (calls are made for
// real, on the user's own Claude sign-in: only for a folder whose app starts no model work by itself and whose tour presses nothing that
// calls a model).
//
// Why so many folders: a tour changes the folder it runs on (an answer is submitted, a plan gets its yes), so every state that one
// action leads to from another needs a folder of its own, built again before each run.

export type CallsMode = "1" | "hang" | "on";

export interface DesignStep {
  /** A script under scripts/ (for example "seed-dev.ts"), or "own:<name>" for a step in seed-design-steps.ts. */
  run: string;
  args?: string[];
}

export interface DesignFolder {
  /** The folder's short name: its study folder, its backups folder and its tour (scripts/design-tour/<name>.json) use it. */
  name: string;
  /** What the folder is for, one plain line (it goes into the screenshot index). */
  about: string;
  calls: CallsMode;
  steps: DesignStep[];
  /** True when the window gets an env file with a made-up Deepgram key (the microphone shows its idle button); otherwise it gets one with no key. */
  micKey?: boolean;
  /** True when the backups folder holds a failed backup record that stays the newest, so Home shows the failed-backup notice. */
  backupBroken?: boolean;
  /** Extra environment variables for the app's run (the tour's window), for example the fakes in src/main/fakes.ts. */
  env?: Record<string, string>;
}

const own = (name: string): DesignStep => ({ run: `own:${name}` });
const seed = (script: string, ...args: string[]): DesignStep => ({ run: `${script}.ts`, args });

/** A Review day: sample notes, then the day. The first run is Review's own (Coding and System design). */
const REVIEW_BASE: DesignStep[] = [seed("seed-dev"), seed("seed-review")];
/** Practice for three subjects, with the first run done before it (Practice's own seed would also do it, but with Review in the folder it must come first). */
const PRACTICE_BASE: DesignStep[] = [own("first-run-all"), seed("seed-practice")];

const conversation = (stage: string, about: string, calls: CallsMode = "1"): DesignFolder => ({
  name: calls === "1" ? `conversation-${stage}` : `conversation-${stage}-hang`,
  about,
  calls,
  steps: [...REVIEW_BASE, seed("seed-conversation", stage)],
});

export const DESIGN_FOLDERS: readonly DesignFolder[] = [
  { name: "firstrun", about: "A brand-new study folder: the first-run page filled in step by step; its yes with every model call failing", calls: "1", steps: [] },
  { name: "firstrun-hang", about: "A brand-new study folder: the first run's yes, with the course planner still working", calls: "hang", steps: [] },
  { name: "blank", about: "The first run is done with one subject and nothing else: the empty state of every page", calls: "1", steps: [own("first-run-blank")] },
  { name: "courses", about: "Seven subjects, each at a different stage of its course (plan waiting for a yes, repaired plan, failed, writing notes, written ahead, all written), with calls failing", calls: "1", steps: [own("courses")] },
  { name: "courses-hang", about: "The same seven subjects with every model call left waiting: planning and note writing in progress", calls: "hang", steps: [own("courses")] },
  {
    name: "full",
    about: "Everything the seeds can share one folder for: three courses, sample notes and shells, a Review day, Practice at every stage, goals of each kind, practice files, the next lessons, finished lessons and a re-teach for Learn's History, and a lesson that goes deeper",
    calls: "1",
    steps: [own("first-run-all"), seed("seed-dev"), seed("seed-review"), seed("seed-practice"), own("full-extras"), own("figures"), own("text-figures"), own("learn-history"), own("learn-deeper")],
    micKey: true,
  },
  {
    name: "stats",
    about: "The full folder with thirteen months of invented history for Stats: time on lessons, Review, Practice and reading notes on most days, finished lessons, and four concepts with older starts and answers far apart (young, mature and relearning notes)",
    calls: "1",
    steps: [own("first-run-all"), seed("seed-dev"), seed("seed-review"), seed("seed-practice"), own("full-extras"), own("learn-history"), own("stats-history")],
  },
  { name: "graph-large", about: "The Library's graph on a large library: about 300 notes in three courses and their plan sections, a few notes two courses share, some general notes, and a third of the notes not written yet", calls: "1", steps: [own("first-run-all"), own("graph-large")] },
  { name: "lesson-part", about: "Learn with a lesson part-way (one question answered) and the next lessons waiting", calls: "1", steps: [seed("seed-dev"), seed("seed-lesson"), own("learn-next"), own("text-figures")] },
  { name: "lesson-done", about: "Learn with a finished lesson (every question answered) and the next lessons waiting", calls: "1", steps: [seed("seed-dev"), seed("seed-lesson", "--all"), own("learn-next")] },
  { name: "learn-studied", about: "Learn with a lesson part-way, the next lessons waiting, and four concepts marked Studied before: the two tabs over the list", calls: "1", steps: [seed("seed-dev"), seed("seed-lesson"), own("learn-next"), own("learn-studied")] },
  { name: "learn-hang", about: "Learn with the next lessons being written (calls left waiting)", calls: "hang", steps: [seed("seed-dev"), seed("seed-lesson"), own("learn-next")] },
  { name: "review-day", about: "A Review day not started: Home's Review card, the quiz in each question format, the review screen after a sitting", calls: "1", steps: REVIEW_BASE },
  { name: "review-writing-hang", about: "A Review day whose questions are not written yet, with calls left waiting: Writing question 1 of 6", calls: "hang", steps: [...REVIEW_BASE, own("review-unwritten")] },
  { name: "review-writing-fail", about: "A Review day whose questions are not written yet, with calls failing: the notice on Home and in Review", calls: "1", steps: [...REVIEW_BASE, own("review-unwritten")] },
  conversation("choice", "A Review sitting whose probing conversation waits on a choice question (with its Other row)"),
  conversation("other", "A Review conversation whose first turn was answered in the user's own words and whose second asks for a written answer"),
  conversation("written", "A Review conversation whose first turn was answered with the user's thinking and whose second asks for a written answer"),
  conversation("paused", "A Review conversation that is saved and not running"),
  conversation("write", "A Review conversation that has ended and waits for Write my re-teach"),
  conversation("reteach", "A Review re-teach that is written and waits to be read"),
  conversation("choice", "A Review conversation on a choice question whose reply is sent while calls are left waiting", "hang"),
  conversation("write", "A Review conversation at Write my re-teach while calls are left waiting", "hang"),
  { name: "practice-a", about: "Practice at every stage (first copy: lists, LeetCode items, hints, report back, text box, sketch on paper)", calls: "1", steps: PRACTICE_BASE, micKey: true },
  { name: "practice-b", about: "Practice at every stage (second copy: the code box with Run and Submit, the results)", calls: "1", steps: PRACTICE_BASE },
  { name: "practice-c", about: "Practice at every stage (third copy: result screens, Find what went wrong, contests, the Practice conversation)", calls: "1", steps: PRACTICE_BASE },
  { name: "practice-hang", about: "Practice with every model call left waiting: hints, judging, planning and conversations in progress", calls: "hang", steps: PRACTICE_BASE },
  { name: "goals", about: "The Goals page with goals of each kind, scopes and after-the-date cards (a copy that the tour changes)", calls: "1", steps: PRACTICE_BASE },
  {
    name: "schedule",
    about: "Practice schedules (M29.7) on the Practice seed, with two ended schedules in the archive: the first card, Create new schedule, a schedule for Test 2 being planned (the scheduler faked, src/main/fakes.ts) and then ready, its card in Practice's title row (today's bar and its figure; the next row lifted with a glow in its colour), a second schedule and the arrows and dots, a new colour, the minutes set too low, the archive and Remove",
    calls: "1",
    steps: [...PRACTICE_BASE, own("schedule-archived")],
    env: { OTTO_FAKE_SCHEDULER: "1", OTTO_FAKE_WAIT_MS: "5000" },
  },
  {
    name: "practice-waiting",
    about: "Practice with two skills whose lessons are not taken and a capstone that waits for them: the New column ends with Waiting to join New, its page lists them by section (Take the lesson on each skill), and Take the lesson opens Learn on it (calls left waiting)",
    calls: "hang",
    steps: [...PRACTICE_BASE, own("practice-waiting")],
  },
  {
    name: "practice-imported",
    about: "Practice for a course learned in class (Coding made from the class's pages): a Trees skill whose note is written starts at the app's start and joins New with no lesson, the other waits for its note on Waiting to join New (no Take the lesson), Learn still lists the started one, and Settings > Advanced's two counts of lessons written ahead (calls left waiting)",
    calls: "hang",
    steps: [...PRACTICE_BASE, own("practice-imported")],
  },
  {
    name: "usage-stop",
    about: "Claude's usage faked at 95% of the 5-hour window (src/main/fakes.ts), over the usage stop, with three Practice problems not written: the rows say Paused and do not open, the notices on Practice and Home say what waits, and Resume now lets the writing go on (calls left waiting, so the rows then say Being written)",
    calls: "hang",
    steps: [...PRACTICE_BASE, own("practice-unwritten")],
    env: { OTTO_FAKE_USAGE: "95" },
  },
  {
    name: "setup",
    about: "A computer with no git and a signed-out Claude (both faked, src/main/fakes.ts): the git setup screen with its installer failing, then working; then Home's sign-in card and Settings' sign-in section, with the sign-in failing, then working",
    calls: "1",
    steps: [own("first-run-blank")],
    env: { OTTO_FAKE_NO_GIT: "1", OTTO_FAKE_SIGNED_OUT: "1", OTTO_FAKE_WAIT_MS: "6000" },
  },
  {
    name: "docker",
    about: "Docker Desktop installed but stopped (faked, src/main/fakes.ts): the app starts it by itself when a code box asks whether code can run; the code box's starting line and the notice in the corner, then the notice saying it runs",
    calls: "1",
    steps: PRACTICE_BASE,
    env: { OTTO_FAKE_DOCKER_STOPPED: "1", OTTO_FAKE_WAIT_MS: "9000" },
  },
  {
    name: "docker-install",
    about: "No Docker Desktop (faked, src/main/fakes.ts): Settings > Checking code with Install Docker Desktop, the install failing, then working with Windows asking for a restart; then Start Docker Desktop and the start",
    calls: "1",
    steps: [own("first-run-blank")],
    env: { OTTO_FAKE_NO_DOCKER: "1", OTTO_FAKE_DOCKER_STOPPED: "1", OTTO_FAKE_WAIT_MS: "12000" },
  },
  {
    name: "updates",
    about: "A newer version faked (OTTO_FAKE_UPDATE, src/main/updates-bridge.ts) with automatic updates on: the update screen at the start with its download, Open without updating, the title strip's Update button once that download is ready, its window, Settings > Installation, and Update now's backup (the fake installs nothing)",
    calls: "1",
    steps: [own("first-run-blank")],
    env: { OTTO_FAKE_UPDATE: "0.2.0", OTTO_FAKE_WAIT_MS: "20000" },
  },
  {
    name: "updates-off",
    about: "The same newer version with automatic updates off: the app opens at once and the look only looks, so the Update button shows as soon as the version is found, with nothing downloaded; Settings > Installation and its Check now; then the Update button's Update now downloads (its bar in the window), backs up and installs in one step",
    calls: "1",
    steps: [own("first-run-blank"), own("updates-off")],
    env: { OTTO_FAKE_UPDATE: "0.2.0", OTTO_FAKE_WAIT_MS: "8000" },
  },
  {
    name: "formula-pass",
    about: "Three Finance notes that show their maths as plain text (src/core/librarian/formula-pass.ts): the Library's card that asks before rewriting it as formulas, then its backup and progress, with calls left waiting",
    calls: "hang",
    steps: [own("formula-notes")],
  },
  {
    name: "formula-pass-fail",
    about: "The same three Finance notes with every model call failing: the formula pass stops, keeps every note as it was, and offers Try again",
    calls: "1",
    steps: [own("formula-notes")],
  },
  {
    name: "packed",
    about: "The packed app (npm run dist, then shots:design -- packed --packed) on a study folder with one subject and no plan, so it starts no model work: Home with no sign-in banner (the packed Claude Code answered the sign-in check) and Settings with the plan's usage read through it (a reading, not a model call)",
    calls: "on",
    steps: [own("first-run-blank")],
  },
  {
    name: "zip-intake",
    about: "Coding as a course whose files came from a zip of a four-part course (each file keeps its path); a zip given in Coding's Materials, Refine's list of the course's files, then a zip with a scanned PDF while calls are left waiting; the Goals page's Describe it",
    calls: "hang",
    steps: [own("first-run-all"), own("zip-intake")],
  },
  {
    name: "materials",
    about: "Coding's Materials with a file in every state: a zip with what it left out, a file for each use, a long name, a read that stopped, unsorted files, a changed copy, saved pages and practice sites; and Coding's Timetable as the app read it from the syllabus, with nothing confirmed yet",
    calls: "1",
    steps: [own("first-run-all"), own("zip-intake"), own("materials"), own("timetable")],
  },
  {
    name: "files-look",
    about: "Files looked at before a plan is made from them: Cell biology, a new course with a term's files sorted, and Coding with three files added later",
    calls: "1",
    steps: [own("first-run-all"), own("zip-intake"), own("materials"), own("files-look")],
  },
  {
    name: "timetable-class",
    about: "Coding as a course learned in class that follows its class's timetable: the Timetable's topics in two groups (covered in class, not covered yet) with Start now, a skill on Practice's Waiting to join New that waits for the class, and Learn's line for it",
    calls: "1",
    steps: [...PRACTICE_BASE, own("practice-imported"), own("timetable-class")],
  },
  { name: "backup-failed", about: "Home when the last backup did not work (the backups folder holds a failed record)", calls: "1", steps: [own("first-run-blank")], backupBroken: true },
];
