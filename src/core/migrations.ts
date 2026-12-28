import type { DatabaseSync } from "node:sqlite";
import { migratePractice } from "./practice/migrate.ts";

// The database's numbered migrations. Each one runs once, in order, and is never edited
// after it ships: a change to the schema is a new migration with the next number.
// Later builds append their own tables here.
export interface Migration {
  version: number;
  name: string;
  sql: string;
  /** Data conversions that need the app's own normalisation, inside the same transaction. */
  convert?: (db: DatabaseSync) => void;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "model calls and events",
    sql: `
      -- One row per model call (R43), written when the call ends.
      CREATE TABLE model_calls (
        id                 INTEGER PRIMARY KEY,
        job                TEXT NOT NULL,            -- the job's name in the call layer's job table
        model              TEXT NOT NULL,            -- the model id the call was asked to run on
        effort             TEXT NOT NULL,
        started_at         TEXT NOT NULL,            -- real time, ISO 8601 in UTC
        ended_at           TEXT NOT NULL,
        study_day          TEXT NOT NULL,            -- "YYYY-MM-DD", the day the call started in (R20)
        input              TEXT NOT NULL,            -- JSON {system, prompt}: what the app built
        output             TEXT,                     -- the tool call's JSON, or the model's text
        input_tokens       INTEGER NOT NULL DEFAULT 0,
        output_tokens      INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        models_used        TEXT,                     -- the models the SDK reports it ran, comma-separated
        attempts           INTEGER NOT NULL DEFAULT 0, -- output tries: 1, or 2 after a rewrite
        outcome            TEXT NOT NULL,            -- ok, refused_shape, signed_out, account_problem,
                                                     -- usage_limit, unreachable, timeout or error
        error              TEXT
      );
      CREATE INDEX model_calls_by_day ON model_calls (study_day);

      -- A general log of the user's actions and the app's events (R43).
      CREATE TABLE events (
        id        INTEGER PRIMARY KEY,
        at        TEXT NOT NULL,                     -- real time, ISO 8601 in UTC
        study_day TEXT NOT NULL,
        kind      TEXT NOT NULL,                     -- e.g. "app_started", "mode_opened"
        data      TEXT NOT NULL DEFAULT '{}'         -- JSON
      );
      CREATE INDEX events_by_day ON events (study_day);
    `,
  },
  {
    version: 2,
    name: "note search",
    sql: `
      -- Instant keyword search over the notes (M45), one row per note. The note files are
      -- the truth; the notes store rebuilds this table from them when the app opens.
      CREATE VIRTUAL TABLE note_search USING fts5(
        id UNINDEXED,
        subject UNINDEXED,
        title,
        terms,
        body,
        tokenize = 'unicode61 remove_diacritics 2',
        prefix = '2 3'
      );
    `,
  },
  {
    version: 3,
    name: "learner, goals, subjects and the Librarian's course plans",
    sql: `
      -- About me: one row, written at the first run (M2). Its presence means the first run is done.
      CREATE TABLE learner (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        about_me   TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      -- The goals, in the user's order (M3). A date is "YYYY-MM-DD", the user's own day.
      CREATE TABLE goals (
        id         INTEGER PRIMARY KEY,
        position   INTEGER NOT NULL,
        text       TEXT NOT NULL,
        due_date   TEXT,
        created_at TEXT NOT NULL
      );

      -- The subjects (M27). The code is the note ids' prefix: "cd" for note cd-07.
      CREATE TABLE subjects (
        code       TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        mode       TEXT NOT NULL,              -- taught, course or collected
        goal_id    INTEGER REFERENCES goals(id),
        position   INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      -- One course plan for each Taught subject (M28).
      CREATE TABLE course_plans (
        subject_code TEXT PRIMARY KEY REFERENCES subjects(code),
        status       TEXT NOT NULL,            -- queued, planning, ready (waits for the yes), approved or failed
        plan         TEXT,                     -- the checked plan, JSON
        edits        TEXT NOT NULL DEFAULT '{}', -- the user's changes before the yes: {"depth": {key: level}, "dropped": [key]}
        note         TEXT,                     -- plain words: why it failed, or what it waits for
        call_id      INTEGER,                  -- the model_calls row of the call that made the plan
        planned_at   TEXT,
        approved_at  TEXT
      );

      -- The concepts of an approved plan, in teaching order. This is also the writing
      -- queue: closing the app mid-way and opening it later carries on from here.
      CREATE TABLE plan_concepts (
        subject_code TEXT NOT NULL REFERENCES subjects(code),
        key          TEXT NOT NULL,            -- the plan's name for the concept
        note_id      TEXT NOT NULL,            -- the note it becomes, such as cd-07
        position     INTEGER NOT NULL,         -- teaching order within the subject
        title        TEXT NOT NULL,
        depth        TEXT NOT NULL,            -- Reference, Recognize, Understand or Apply
        depth_reason TEXT NOT NULL,
        entry        TEXT NOT NULL,            -- JSON: what the writer is given about the concept
        status       TEXT NOT NULL,            -- queued, writing, done, failed, dropped or existing
        attempts     INTEGER NOT NULL DEFAULT 0, -- how many times the user or the app started it
        problem      TEXT,                     -- plain words: why it failed (the model call failed or its output was refused twice)
        updated_at   TEXT NOT NULL,
        PRIMARY KEY (subject_code, key)
      );
      CREATE UNIQUE INDEX plan_concepts_by_note ON plan_concepts (note_id);

      -- Whether the Librarian is waiting (a usage limit, a sign-in problem). One row.
      CREATE TABLE librarian_state (
        id            INTEGER PRIMARY KEY CHECK (id = 1),
        paused_until  TEXT,                    -- when to try again, ISO 8601 in UTC
        paused_why    TEXT,                    -- usage_limit, signed_out, account_problem or unreachable
        paused_text   TEXT                     -- the sentence the screen shows
      );
      INSERT INTO librarian_state (id) VALUES (1);
    `,
  },
  {
    version: 4,
    name: "lessons and concept starts",
    sql: `
      -- Lessons the Teacher wrote (M22). A lesson is kept as shown: its blocks, the
      -- passages it cites, and (once the user answers) the answers given (M22.10).
      CREATE TABLE lessons (
        id                 INTEGER PRIMARY KEY,
        note_id            TEXT NOT NULL,
        note_hash          TEXT NOT NULL,            -- fingerprint of the note and its claims when written (M22.6)
        written_at         TEXT NOT NULL,            -- real time, ISO 8601 in UTC
        study_day          TEXT NOT NULL,
        call_id            INTEGER REFERENCES model_calls (id), -- the Teacher's call that wrote it
        author             TEXT NOT NULL,            -- JSON authorial tag: model, effort, time (R14)
        lesson             TEXT NOT NULL,            -- JSON: the lesson as shown (src/shared/lesson.ts)
        state              TEXT NOT NULL CHECK (state IN ('written', 'finished', 'replaced')),
        opened_at          TEXT,                     -- when the user first opened it; null while unopened
        answers            TEXT NOT NULL DEFAULT '{}', -- JSON: the user's response to each inline question
        finished_at        TEXT,
        finished_study_day TEXT
      );
      CREATE INDEX lessons_by_note ON lessons (note_id);

      -- A concept the user has started: the record that begins its reviews (milestone 2
      -- schedules from it). One row per concept, written when the lesson ends.
      CREATE TABLE concept_starts (
        note_id    TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,                    -- real time, ISO 8601 in UTC
        study_day  TEXT NOT NULL,                    -- the study day it started in (R20)
        how        TEXT NOT NULL,                    -- 'lesson'; 'split' for a general note split out of a started note (SN-8); later 'first_check' or 'probe' (M22.7, M22.8)
        lesson_id  INTEGER REFERENCES lessons (id)
      );
    `,
  },
  {
    version: 5,
    name: "the imported course: pages read, and plans for pages added later",
    sql: `
      -- The ids of the user's pages a subject's plan read when it was made. A page of an
      -- imported subject that no plan has read yet is a new page (M27).
      ALTER TABLE course_plans ADD COLUMN pages TEXT NOT NULL DEFAULT '[]';

      -- The plan for the concepts that pages added later bring (M27, imported course). It is
      -- shown on Home for the user's yes like a course plan; after the yes its concepts join
      -- plan_concepts after the ones already there. A subject may have many over time; the
      -- one still open is the newest whose status is not approved or dismissed.
      CREATE TABLE course_more (
        id           INTEGER PRIMARY KEY,
        subject_code TEXT NOT NULL REFERENCES subjects(code),
        status       TEXT NOT NULL,            -- queued, planning, ready (waits for the yes), nothing (nothing new, waits to be dismissed), failed, approved or dismissed
        pages        TEXT NOT NULL,            -- JSON: the ids of the pages this plan reads
        plan         TEXT,                     -- the checked plan, JSON
        edits        TEXT NOT NULL DEFAULT '{}', -- the user's changes before the yes
        note         TEXT,                     -- plain words: why it failed, or what it waits for
        call_id      INTEGER,
        planned_at   TEXT,
        approved_at  TEXT
      );
      CREATE INDEX course_more_by_subject ON course_more (subject_code);
    `,
  },
  {
    version: 6,
    name: "the model and effort chosen for each job, and the provider of each call",
    sql: `
      -- The user's own choice of model and effort for a job (R12, Settings). A job with no row
      -- runs on its default from the job table; resetting a job deletes its row.
      CREATE TABLE model_settings (
        job        TEXT PRIMARY KEY,           -- the job's name in the call layer's job table
        model      TEXT NOT NULL,              -- a Claude model id, or a Codex model id
        effort     TEXT NOT NULL,
        updated_at TEXT NOT NULL               -- real time, ISO 8601 in UTC
      );

      -- Who ran each call: claude (the Agent SDK) or codex (the Codex command-line tool).
      ALTER TABLE model_calls ADD COLUMN provider TEXT NOT NULL DEFAULT 'claude';
    `,
  },
  {
    version: 7,
    name: "passages of the user's files left out or chosen at a yes",
    sql: `
      -- What the user's yes decided about passages of their own files (M27, M28.2). The planner
      -- judges each passage against the user's goals: padding (promotion, bios, stories) is left
      -- out silently; a passage it was unsure about is asked on the yes page. These rows are what
      -- the note writer is told: a left-out passage is never built from or cited; a chosen one is
      -- material. Rows are written when a plan gets its yes.
      CREATE TABLE passage_choices (
        id           INTEGER PRIMARY KEY,
        subject_code TEXT NOT NULL REFERENCES subjects(code),
        source       TEXT NOT NULL,            -- the user's page, such as yours-01
        starts_with  TEXT NOT NULL,            -- the passage's first words, so the writer can find it
        verdict      TEXT NOT NULL,            -- left_out or material
        about        TEXT NOT NULL,            -- left out: what kind of padding; material: what the passage says
        concept_key  TEXT                      -- material only: the concept whose note it feeds; null for any note of the subject
      );
      CREATE INDEX passage_choices_by_subject ON passage_choices (subject_code);
    `,
  },
  {
    version: 8,
    name: "refining a course plan: the user's input, the files waiting for it, and the marks it leaves",
    sql: `
      -- Each time the user refines a plan (M28.1, M27), with what they gave: their words and the
      -- ids of the files. target 'plan' rewrites the course's plan before its yes; 'more' rewrites
      -- the open plan for later concepts before its yes; 'new' (after the course's yes) is handed to
      -- a plan for later concepts (course_more.id in more_id), which holds the work's state.
      CREATE TABLE course_refines (
        id           INTEGER PRIMARY KEY,
        subject_code TEXT NOT NULL REFERENCES subjects(code),
        target       TEXT NOT NULL,            -- plan, more or new
        more_id      INTEGER,                  -- the course_more row it rewrote (more) or made (new)
        text         TEXT NOT NULL,            -- the user's words; empty when they only gave files
        sources      TEXT NOT NULL,            -- JSON: the ids of the files given with it
        status       TEXT NOT NULL,            -- queued, running, done, failed, or dismissed (a failure the user cleared, or one that a yes or a new plan made moot); 'new' is done once handed over
        note         TEXT,                     -- plain words: why it failed
        summary      TEXT,                     -- the planner's one line on what it did with the input
        call_id      INTEGER,
        requested_at TEXT NOT NULL,            -- real time, ISO 8601 in UTC
        finished_at  TEXT
      );
      CREATE INDEX course_refines_by_subject ON course_refines (subject_code);

      -- Files the user dropped on a Refine area and that the next refine will read. A refine
      -- takes them (they are then in its sources); a plan made again reads every file anyway.
      CREATE TABLE refine_files (
        subject_code TEXT NOT NULL REFERENCES subjects(code),
        source_id    TEXT NOT NULL,
        PRIMARY KEY (subject_code, source_id)
      );

      -- What the latest refine changed in a plan that waits for its yes (JSON: new and changed
      -- keys, dropped titles, the planner's summary); null when nothing was refined.
      ALTER TABLE course_plans ADD COLUMN marks TEXT;
      ALTER TABLE course_more ADD COLUMN marks TEXT;
      -- The user's words behind a plan for later concepts made by a refine; empty for pages added later.
      ALTER TABLE course_more ADD COLUMN text TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 9,
    name: "what the app repaired in a plan the planner got wrong",
    sql: `
      -- When the planner's answer fails the app's checks even after its one rewrite but still has the
      -- plan's shape, code repairs what it can and the plan waits for the yes as usual. These columns
      -- hold what it changed (JSON: plain sentences, and the keys of the concepts it changed); null
      -- when the answer passed as it was.
      ALTER TABLE course_plans ADD COLUMN repairs TEXT;
      ALTER TABLE course_more ADD COLUMN repairs TEXT;
    `,
  },
  {
    version: 10,
    name: "which of a subject's files are gap material",
    sql: `
      -- A subject's own files have two roles, fixed by where the user dropped them. Files given on
      -- the welcome page or in the Inbox are course material: the plan is made from them. Files
      -- dropped on a plan's "Refine the plan" area are gap material for good: they only fill what
      -- the plan lacks or covers thinly, and never decide what the course contains. A file with no
      -- row here is course material.
      CREATE TABLE gap_files (
        subject_code TEXT NOT NULL REFERENCES subjects(code),
        source_id    TEXT NOT NULL,
        PRIMARY KEY (subject_code, source_id)
      );

      -- Files that refines took before this table existed were dropped on a Refine area, so they are gap material.
      INSERT OR IGNORE INTO gap_files (subject_code, source_id) SELECT subject_code, source_id FROM refine_files;
      INSERT OR IGNORE INTO gap_files (subject_code, source_id)
        SELECT r.subject_code, j.value FROM course_refines r, json_each(r.sources) j;
    `,
  },
  {
    version: 11,
    name: "the plan's usage readings, the user's usage thresholds, and what each Claude call used",
    sql: `
      -- The newest reading of the user's Claude plan usage (one row): each window's percent used and
      -- its reset time, with when each was read. full_at is when the usage method last gave every
      -- window at once; a window that a call's rate-limit message updated since carries its own time.
      CREATE TABLE plan_usage (
        id       INTEGER PRIMARY KEY CHECK (id = 1),
        read_at  TEXT NOT NULL,                -- when anything in this row was last read, ISO 8601 in UTC
        full_at  TEXT,                         -- when the usage method last read every window; null if it never has
        windows  TEXT NOT NULL                 -- JSON: the windows (id, label, kind, family, percent, resetsAt, at)
      );

      -- The percents at which the app stops starting new Claude work (the user, 2026-11-27). One row;
      -- with no row the defaults apply (90 for the 5-hour window, 97 for any weekly window).
      CREATE TABLE usage_limits (
        id        INTEGER PRIMARY KEY CHECK (id = 1),
        five_hour REAL NOT NULL,
        weekly    REAL NOT NULL
      );

      -- What each Claude call took from the 5-hour and weekly windows, as the readings at its start and
      -- end say. A value is null when it could not be measured (a reading too old, or the window reset
      -- meanwhile). overlap is how many of this app's Claude calls ran during this one, itself included,
      -- on average over its time; the cost shown in Settings splits each difference by it.
      CREATE TABLE call_usage (
        call_id           INTEGER PRIMARY KEY REFERENCES model_calls(id),
        job               TEXT NOT NULL,
        overlap           REAL NOT NULL,
        five_hour_before  REAL,
        five_hour_after   REAL,
        weekly_before     REAL,
        weekly_after      REAL
      );
      CREATE INDEX call_usage_by_job ON call_usage (job);

      -- The jobs the app is not starting because of those percents, for the cards that wait: JSON
      -- {job name: {until, text}}; null when none is held back. The pause above (paused_why
      -- "usage_stop") shows the one that waits longest.
      ALTER TABLE librarian_state ADD COLUMN usage_stopped TEXT;
    `,
  },
  {
    version: 12,
    name: "shell notes: concepts whose notes are not written yet",
    sql: `
      -- A concept of an approved plan is a "shell" until its note is written: it shows in the Library,
      -- the graph and search from the plan's own rows, with no note file. Only the concepts the Librarian
      -- has released (queued, writing) are written; the rest wait as shells until the user comes close to
      -- them in Learn, or presses "Write now". Every concept that was queued before this change becomes a
      -- shell, so the Librarian decides again how many to write ahead (src/core/librarian/ahead.ts).
      UPDATE plan_concepts SET status = 'shell' WHERE status = 'queued';

      -- "Write now": a concept the user asked for goes to the front of the writing queue. 0 is not asked
      -- for; a larger number was asked for later than a smaller one, and goes first.
      ALTER TABLE plan_concepts ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 13,
    name: "app options: the switches in Settings > Advanced",
    sql: `
      -- One row per switch the user turned on or off in Settings > Advanced (src/core/options.ts). A switch
      -- with no row has its default.
      CREATE TABLE app_options (
        name TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
  },
  {
    version: 14,
    name: "notes the user asked for: they pass the usage stop",
    sql: `
      -- 1 when the user asked for this note: "Write now" on it (or on a note that builds on it), or "Write
      -- more now" on its course. Such a note starts even past the usage stop, because the user pressed for it
      -- (the user, 2026-11-28). "Write now" also sets urgent, which puts it first; "Write more now" keeps
      -- teaching order. Notes queued by keeping-ahead keep 0 and wait for the stop.
      ALTER TABLE plan_concepts ADD COLUMN asked INTEGER NOT NULL DEFAULT 0;
      -- Notes already asked for with Write now count as asked.
      UPDATE plan_concepts SET asked = 1 WHERE urgent > 0;
    `,
  },
  {
    version: 15,
    name: "Review's written questions",
    sql: `
      -- The Review questions the writer made (RD-49). A question is kept as shown, with the fingerprint of
      -- the note it was written from and the answer it was written after, so a note that changed or a newer
      -- answer marks it out of date (RD-27). The answers, the plans and the other Review tables come in
      -- later builds of milestone 2.
      CREATE TABLE review_questions (
        id             INTEGER PRIMARY KEY,
        note_id        TEXT NOT NULL,
        note_hash      TEXT NOT NULL,            -- fingerprint of the note and its claims when written (as lessons.note_hash)
        last_answer_id INTEGER,                  -- the review_answers row of the concept's last answer when this was written; null before the first answer. No foreign key: that table comes later
        written_at     TEXT NOT NULL,            -- real time, ISO 8601 in UTC
        study_day      TEXT NOT NULL,
        call_id        INTEGER REFERENCES model_calls (id), -- the writer's call
        author         TEXT NOT NULL,            -- JSON authorial tag: model, effort, time (R14)
        input          TEXT NOT NULL,            -- JSON: what the writer was given (ReviewWriterInput, src/shared/review.ts)
        question       TEXT NOT NULL,            -- JSON: the question as shown, with its citations (WrittenReviewQuestion)
        state          TEXT NOT NULL CHECK (state IN ('ready', 'served', 'answered', 'replaced', 'dropped'))
      );
      CREATE INDEX review_questions_by_note ON review_questions (note_id, state);
    `,
  },
  {
    version: 16,
    name: "Review's memory, targets, plan and answers",
    sql: `
      -- What the scheduling reads (RD-8, RD-11, RD-13, RD-49). The screens that edit these come in a later
      -- build (the Goals page); until then they hold the design's defaults, so the plan works.

      -- A subject's priority sets its concepts' retention target and its weight on a full day (RD-8). Its rank
      -- orders the subjects in one list and breaks ties in the quiz (RD-22). Both start as the design says:
      -- Medium, and the subject's place in the order it was added.
      ALTER TABLE subjects ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium'
        CHECK (priority IN ('max', 'high', 'medium', 'low', 'very_low', 'off'));
      ALTER TABLE subjects ADD COLUMN rank INTEGER NOT NULL DEFAULT 0;
      UPDATE subjects SET rank = position;

      -- A dated goal (one with a due_date) has a level and may be put first each day (RD-11, RD-16, RD-46).
      -- A new dated goal starts at Strong. done_at is when the user marked the goal Done.
      ALTER TABLE goals ADD COLUMN level TEXT NOT NULL DEFAULT 'strong' CHECK (level IN ('good', 'strong', 'amazing'));
      ALTER TABLE goals ADD COLUMN put_first INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE goals ADD COLUMN done_at TEXT;

      -- The subjects a goal serves (RD-11). Every goal there is now covers every subject there is now, as
      -- the first run has always meant (a subject served every goal).
      CREATE TABLE goal_subjects (
        goal_id      INTEGER NOT NULL REFERENCES goals (id),
        subject_code TEXT NOT NULL REFERENCES subjects (code),
        PRIMARY KEY (goal_id, subject_code)
      );
      INSERT INTO goal_subjects (goal_id, subject_code) SELECT g.id, s.code FROM goals g, subjects s;

      -- The daily limit: minutes for each weekday, 0 = Sunday to 6 = Saturday (RD-13). With no row at all the
      -- user has not set their minutes yet, and Review has no plan.
      CREATE TABLE study_time (
        weekday INTEGER PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
        minutes INTEGER NOT NULL CHECK (minutes >= 0)
      );

      -- The forgetting-speed number and its variance, saved once, at the start of the study day (RD-5).
      -- stepped_day is the study day of the last answer that moved it, from which the drift counts.
      CREATE TABLE memory_fit (
        study_day   TEXT PRIMARY KEY,
        theta       REAL NOT NULL,
        variance    REAL NOT NULL,
        stepped_day TEXT,
        saved_at    TEXT NOT NULL
      );

      -- Each change to a concept's skip offset, and what made it (RD-9). The newest row of a concept holds
      -- its current offset (0 for a concept with no row). A skip lowers the concept's target by the offset.
      CREATE TABLE concept_targets (
        id          INTEGER PRIMARY KEY,
        note_id     TEXT NOT NULL,
        changed_at  TEXT NOT NULL,
        study_day   TEXT NOT NULL,
        kind        TEXT NOT NULL CHECK (kind IN ('skip', 'undo', 'back_to_normal', 'see_more_often')),
        skip_offset REAL NOT NULL CHECK (skip_offset >= 0)
      );
      CREATE INDEX concept_targets_by_note ON concept_targets (note_id, id);

      -- The Review answers (RD-49), one row for each question shown. A row is made when the question is shown
      -- (outcome shown: it holds its planned minutes against the day's limit, RD-14) and finished when the user
      -- answers or skips it. The sitting's table comes with the quiz, so session_id has no foreign key yet.
      CREATE TABLE review_answers (
        id               INTEGER PRIMARY KEY,
        note_id          TEXT NOT NULL,
        question_id      INTEGER REFERENCES review_questions (id),
        session_id       INTEGER,
        study_day        TEXT NOT NULL,            -- the day the sitting began (RD-31)
        shown_at         TEXT NOT NULL,            -- real time, ISO 8601 in UTC
        submitted_at     TEXT,                     -- null while the question is shown and not answered
        planned_minutes  REAL NOT NULL,            -- what the question holds against the day's limit
        time_factors     TEXT NOT NULL,            -- JSON: words, format, subject and level (RD-15)
        outcome          TEXT NOT NULL DEFAULT 'shown' CHECK (outcome IN ('shown', 'pass', 'miss', 'idk', 'skipped')),
        response         TEXT,                     -- JSON: the user's response (src/shared/lesson.ts)
        wrong_choice     TEXT,                     -- the wrong option or arrangement the response matched
        predicted_recall REAL,                     -- the recall the model gave just before the answer (RD-6)
        planned_recall   REAL,                     -- the recall the day's plan used when it chose the question (RD-6)
        due_day          TEXT,                     -- the due day this answer set, spread included (RD-12); null on an answer that moved nothing
        due_spread       INTEGER,                  -- how many days the spread moved it from the model's day
        due_basis        TEXT,                     -- the target and goal day that due day was worked out for
        key_wrong        INTEGER NOT NULL DEFAULT 0, -- 1 when "The key is wrong" took the answer out (RD-36)
        key_wrong_note   TEXT,
        key_wrong_at     TEXT
      );
      CREATE INDEX review_answers_by_note ON review_answers (note_id, id);
      CREATE INDEX review_answers_by_day ON review_answers (study_day);

      -- The first review's due day, kept on the lesson's start the way an answer keeps the next one (RD-12).
      ALTER TABLE concept_starts ADD COLUMN due_day TEXT;
      ALTER TABLE concept_starts ADD COLUMN due_spread INTEGER;
      ALTER TABLE concept_starts ADD COLUMN due_basis TEXT;

      -- Each day's plan with its trace (RD-17). stamp says what the plan depended on; a later opening makes a
      -- new plan only when it differs. The older plan of the day is kept, marked replaced.
      CREATE TABLE review_plans (
        id        INTEGER PRIMARY KEY,
        study_day TEXT NOT NULL,
        made_at   TEXT NOT NULL,
        stamp     TEXT NOT NULL,
        plan      TEXT NOT NULL,                   -- JSON: the plan and its trace (DayPlan, src/shared/review.ts)
        state     TEXT NOT NULL CHECK (state IN ('current', 'replaced'))
      );
      CREATE INDEX review_plans_by_day ON review_plans (study_day, state);

      -- A concept whose question could not be written today (RD-28). The row is cleared when a question is
      -- written, and ignored from the next study day, when the queue tries again.
      CREATE TABLE review_question_failures (
        note_id   TEXT PRIMARY KEY,
        study_day TEXT NOT NULL,
        failed_at TEXT NOT NULL,
        outcome   TEXT NOT NULL,
        message   TEXT NOT NULL
      );
    `,
  },
  {
    version: 17,
    name: "Review's sittings and review-screen rows",
    sql: `
      -- A sitting: one run of Review across all subjects (RD-29, RD-31). It starts with the questions it holds
      -- (queue: the note ids in the order they are served, fixed when the sitting begins, RD-17), moves through
      -- the steps, and is paused by leaving (nothing is stored for a pause: the row and its answers say where
      -- the user was). study_day is the day the sitting began; its answers count on that day (RD-31).
      -- The conversation and re-teach steps come in a later build; 'conversation' holds the place for them.
      CREATE TABLE review_sessions (
        id                 INTEGER PRIMARY KEY,
        study_day          TEXT NOT NULL,
        began_at           TEXT NOT NULL,            -- real time, ISO 8601 in UTC
        step               TEXT NOT NULL CHECK (step IN ('quiz', 'review', 'conversation', 'ended')),
        queue              TEXT NOT NULL,            -- JSON: the note ids this sitting asks, in order
        quiz_ended_at      TEXT,
        ended_at           TEXT,
        ended_how          TEXT CHECK (ended_how IN ('continued', 'closed_unfinished', 'nothing_asked', 'conversation_skipped')),
        screen_opened_at   TEXT,                     -- set while the review screen is on show, to time the reading
        screen_seconds     REAL NOT NULL DEFAULT 0   -- the reading time of the review screen: study time outside the day's limit (RD-32)
      );
      CREATE INDEX review_sessions_by_day ON review_sessions (study_day, step);

      -- review_answers.session_id now names a sitting. SQLite cannot add a foreign key to a column, so the table
      -- is made again with the same columns and rows.
      CREATE TABLE review_answers_new (
        id               INTEGER PRIMARY KEY,
        note_id          TEXT NOT NULL,
        question_id      INTEGER REFERENCES review_questions (id),
        session_id       INTEGER REFERENCES review_sessions (id),
        study_day        TEXT NOT NULL,            -- the day the sitting began (RD-31)
        shown_at         TEXT NOT NULL,            -- real time, ISO 8601 in UTC
        submitted_at     TEXT,                     -- null while the question is shown and not answered
        planned_minutes  REAL NOT NULL,            -- what the question holds against the day's limit
        time_factors     TEXT NOT NULL,            -- JSON: words, format, subject and level (RD-15)
        outcome          TEXT NOT NULL DEFAULT 'shown' CHECK (outcome IN ('shown', 'pass', 'miss', 'idk', 'skipped')),
        response         TEXT,                     -- JSON: the user's response (src/shared/lesson.ts)
        wrong_choice     TEXT,                     -- the wrong option or arrangement the response matched
        predicted_recall REAL,                     -- the recall the model gave just before the answer (RD-6)
        planned_recall   REAL,                     -- the recall the day's plan used when it chose the question (RD-6)
        due_day          TEXT,                     -- the due day this answer set, spread included (RD-12); null on an answer that moved nothing
        due_spread       INTEGER,                  -- how many days the spread moved it from the model's day
        due_basis        TEXT,                     -- the target and goal day that due day was worked out for
        key_wrong        INTEGER NOT NULL DEFAULT 0, -- 1 when "The key is wrong" took the answer out (RD-36)
        key_wrong_note   TEXT,
        key_wrong_at     TEXT
      );
      INSERT INTO review_answers_new
        (id, note_id, question_id, session_id, study_day, shown_at, submitted_at, planned_minutes, time_factors, outcome, response,
         wrong_choice, predicted_recall, planned_recall, due_day, due_spread, due_basis, key_wrong, key_wrong_note, key_wrong_at)
      SELECT id, note_id, question_id, session_id, study_day, shown_at, submitted_at, planned_minutes, time_factors, outcome, response,
         wrong_choice, predicted_recall, planned_recall, due_day, due_spread, due_basis, key_wrong, key_wrong_note, key_wrong_at
      FROM review_answers;
      DROP TABLE review_answers;
      ALTER TABLE review_answers_new RENAME TO review_answers;
      CREATE INDEX review_answers_by_note ON review_answers (note_id, id);
      CREATE INDEX review_answers_by_day ON review_answers (study_day);
      CREATE INDEX review_answers_by_session ON review_answers (session_id);

      -- One row for each answer a review screen has shown (RD-32 to RD-35): the user's Unclear tick and note, why a
      -- row came ticked, and whether it was closed. A difficulty is open while nothing here closes it and no later
      -- pass on the concept does; it is worked out from these rows and the answers each time, never stored (RD-42).
      CREATE TABLE review_rows (
        answer_id    INTEGER PRIMARY KEY REFERENCES review_answers (id),
        note_id      TEXT NOT NULL,
        session_id   INTEGER NOT NULL REFERENCES review_sessions (id), -- the sitting whose review screen first showed it
        seen_at      TEXT NOT NULL,
        ticked       INTEGER NOT NULL DEFAULT 0,
        note         TEXT NOT NULL DEFAULT '',
        pre_tick     TEXT CHECK (pre_tick IN ('missed_twice')), -- why it came ticked, when it did
        updated_at   TEXT NOT NULL,
        resolved_at  TEXT,
        resolved_how TEXT CHECK (resolved_how IN ('continue', 'key_wrong', 'reteach'))
      );
      CREATE INDEX review_rows_by_note ON review_rows (note_id);
    `,
  },
  {
    version: 18,
    name: "Review's conversation, assessments and re-teaches",
    sql: `
      -- The probing conversation and the re-teach (RD-37 to RD-40, RD-49). The sitting keeps its step 'conversation' for
      -- all three parts (the conversation, "Write my re-teach", reading the re-teach): which one it is comes from these
      -- columns and tables, so the sittings table is not made again (its step and ended_how lists stay as they were).

      -- The rows the user ticked when they pressed Continue: a JSON list of { noteId, title, note, answerIds }, kept so
      -- every turn is built from the same rows (RD-37). conversation_ended_at is set when the Teacher gave its
      -- assessment, or the user pressed "Teach me now" (conversation_end says which).
      ALTER TABLE review_sessions ADD COLUMN ticked_rows TEXT;
      ALTER TABLE review_sessions ADD COLUMN conversation_ended_at TEXT;
      ALTER TABLE review_sessions ADD COLUMN conversation_end TEXT CHECK (conversation_end IN ('assessed', 'teach_me_now'));

      -- The study day a review-screen row was last shown on, so a concept shown there is cut from that day's quiz (RD-20).
      ALTER TABLE review_rows ADD COLUMN shown_day TEXT;

      -- One turn of the conversation: what the Teacher wrote, then what the user answered (RD-37). A turn is kept when the
      -- Teacher's call has finished, so a turn cut off is never half-saved; the reply is kept when the user sends it.
      CREATE TABLE probe_turns (
        id          INTEGER PRIMARY KEY,
        session_id  INTEGER NOT NULL REFERENCES review_sessions (id),
        number      INTEGER NOT NULL,            -- 1, 2, ... within the sitting
        written_at  TEXT NOT NULL,               -- real time, ISO 8601 in UTC
        call_id     INTEGER REFERENCES model_calls (id),
        author      TEXT NOT NULL,               -- JSON authorial tag: model, effort, time (R14)
        explanation TEXT NOT NULL,               -- plain text with [1] marks; may be empty when the turn opens with its question
        marks       TEXT NOT NULL,               -- JSON: the claim each [n] stands for
        citations   TEXT NOT NULL,               -- JSON: those claims' passages as they were then, by citation key (src/shared/lesson.ts)
        note_titles TEXT NOT NULL,               -- JSON: the cited notes' titles, by note id
        question    TEXT,                        -- JSON: the question with its key and the idea behind each wrong option; null for "Go on"
        reply       TEXT,                        -- JSON: what the user answered; null while the turn waits
        thinking    TEXT NOT NULL DEFAULT '',    -- the user's optional thinking, read by the Teacher with the answer
        replied_at  TEXT,
        UNIQUE (session_id, number)
      );

      -- The conversation's conclusion, one row for each cause found (RD-38). Kept for good: later conversations, re-teaches
      -- and the question writer read them. covers lists the concepts of the ticked rows the cause explains.
      CREATE TABLE probe_assessments (
        id             INTEGER PRIMARY KEY,
        session_id     INTEGER NOT NULL REFERENCES review_sessions (id),
        study_day      TEXT NOT NULL,
        written_at     TEXT NOT NULL,
        call_id        INTEGER REFERENCES model_calls (id),
        author         TEXT NOT NULL,
        cause          INTEGER NOT NULL,         -- 1, 2, ... within the assessment
        note_id        TEXT NOT NULL,            -- the cause's concept: a ticked one, a prerequisite, or a linked one
        title          TEXT NOT NULL,            -- its title then, so a later reader needs no note
        knows          TEXT NOT NULL,
        breaks         TEXT NOT NULL,
        misconceptions TEXT NOT NULL,            -- JSON list of sentences
        build_from     TEXT NOT NULL,
        covers         TEXT NOT NULL             -- JSON list of note ids
      );
      CREATE INDEX probe_assessments_by_note ON probe_assessments (note_id);
      CREATE INDEX probe_assessments_by_session ON probe_assessments (session_id);

      -- A re-teach: a list of units, one for each cause, each a lesson in v2's lesson format (RD-39, RD-40). It is written
      -- once, kept until finished, and opens where the user stopped (unit_at, and the practice answers, which are
      -- never recorded as grades). Finishing it closes the rows it covers.
      CREATE TABLE reteaches (
        id                 INTEGER PRIMARY KEY,
        session_id         INTEGER NOT NULL REFERENCES review_sessions (id),
        study_day          TEXT NOT NULL,
        written_at         TEXT NOT NULL,
        call_id            INTEGER REFERENCES model_calls (id),
        author             TEXT NOT NULL,
        units              TEXT NOT NULL,        -- JSON list of { noteId, title, covers: [note ids], assessmentId, lesson }
        answers            TEXT NOT NULL DEFAULT '{}', -- JSON: the practice answers, by unit number then question id
        unit_at            INTEGER NOT NULL DEFAULT 0, -- the unit the user is on, from 0
        state              TEXT NOT NULL CHECK (state IN ('written', 'finished')),
        finished_at        TEXT,
        finished_study_day TEXT
      );
      CREATE INDEX reteaches_by_session ON reteaches (session_id);
    `,
  },
  {
    version: 19,
    name: "containers the app downloaded or built",
    sql: `
      -- Each container image the app put into Docker's own store (RD-62): one pulled from Docker Hub, or a checking
      -- container the app built for a subject. Docker keeps the image itself; this records what the app did, so
      -- Settings can list it with its size and offer Remove. A row is deleted when the image is removed.
      CREATE TABLE containers (
        id             INTEGER PRIMARY KEY,
        reference      TEXT NOT NULL UNIQUE,     -- the name in Docker's store: "python:3.13-slim" or "otto-check/cd:3fa9c1d2b7e0"
        kind           TEXT NOT NULL CHECK (kind IN ('image', 'checking')), -- image: pulled as it is; checking: built by the app
        recipe         TEXT,                     -- checking only: JSON { base, libraries: [{ name, version }] }
        size_bytes     INTEGER,                  -- the size Docker reports on disk after the download or build; null when not known
        added_at       TEXT NOT NULL,            -- real time, ISO 8601 in UTC
        already_there  INTEGER NOT NULL DEFAULT 0 -- 1: the image was in Docker before the app asked, so Remove forgets it but leaves it
      );

      -- Which subjects use a container. A subject's code is a subjects.code; no foreign key, so a subject can go first.
      CREATE TABLE container_subjects (
        container_id INTEGER NOT NULL REFERENCES containers (id),
        subject_code TEXT NOT NULL,
        added_at     TEXT NOT NULL,
        PRIMARY KEY (container_id, subject_code)
      );
      CREATE INDEX container_subjects_by_subject ON container_subjects (subject_code);
    `,
  },
  {
    version: 20,
    name: "the tool finder: each subject's pick, the dismissed offer, and writers' requests for a library",
    sql: `
      -- Where each subject stands with the tool finder (RD-61): one row for each subject it has been run for.
      -- A subject with no row was approved before the finder existed, or has not been looked at yet.
      CREATE TABLE tool_finds (
        subject_code TEXT PRIMARY KEY,
        status       TEXT NOT NULL CHECK (status IN ('finding', 'failed', 'picked', 'nothing', 'downloading', 'ready', 'declined')),
                     -- finding: the model is working; failed: the finder's call did not work out; picked: waits for the user's yes
                     -- (a note here is why the last download failed); nothing: no code check would help this subject;
                     -- downloading: pulling and building; ready: the latest pick is built; declined: the user said Not now
        note         TEXT,                       -- plain words: why it failed, or why the last download failed
        call_id      INTEGER REFERENCES model_calls (id),
        found_at     TEXT,                       -- real time, ISO 8601 in UTC, when the pick was made
        pick         TEXT,                       -- JSON, the app's checked version of what the finder named (finder-state.ts)
        reference    TEXT                        -- the subject's current checking container in Docker's store; kept while a newer pick waits
      );

      -- A course approved before the finder existed is offered "Find checking tools" once; this keeps a No thanks for good.
      CREATE TABLE tool_offers_dismissed (
        subject_code TEXT PRIMARY KEY,
        dismissed_at TEXT NOT NULL
      );

      -- A library a writer asked for while it wrote (ask_for_library). One row for each library a subject's writers
      -- ever asked for, so a library is never shown twice.
      CREATE TABLE library_requests (
        id           INTEGER PRIMARY KEY,
        subject_code TEXT NOT NULL,
        name         TEXT NOT NULL,              -- as the writer spelled it
        name_key     TEXT NOT NULL,              -- PyPI's normal form of the name
        why          TEXT NOT NULL,
        job          TEXT NOT NULL,              -- the job that asked: teacher, review_writer or reteach
        asked_at     TEXT NOT NULL,
        status       TEXT NOT NULL CHECK (status IN ('asked', 'ready', 'added', 'dismissed', 'not_found')),
                     -- asked: not looked up yet; ready: found on PyPI and shown to the user; added: built in; dismissed: Not now;
                     -- not_found: PyPI has no such library
        version      TEXT,                       -- the release the lookup found
        size_bytes   INTEGER,                    -- its download size from the lookup; null when PyPI lists none
        note         TEXT,                       -- why the last Add failed
        UNIQUE (subject_code, name_key)
      );
    `,
  },
  {
    version: 21,
    name: "languages beyond Python: each container, subject container and library request has a language",
    sql: `
      -- RD-64. Everything recorded before this step is Python, which the default says.
      -- A container (a base image pulled for a language, or a checking container built for one).
      ALTER TABLE containers ADD COLUMN language TEXT NOT NULL DEFAULT 'python';

      -- A subject now has one current checking container for each language it picked. This holds them as JSON,
      -- { "python": "otto-check/cd:3fa9c1d2b7e0", "go": "otto-check/cd:91ab..." }. The old single reference column stays
      -- for the rows written before this step and is no longer written; the line below carries its value over as Python's.
      ALTER TABLE tool_finds ADD COLUMN references_by_language TEXT;
      UPDATE tool_finds SET references_by_language = json_object('python', reference) WHERE reference IS NOT NULL;

      -- The language a writer's requested library is for. A library of a language other than Python is keyed
      -- "<language>:<name>" in name_key, so two languages' libraries of one name are two requests.
      ALTER TABLE library_requests ADD COLUMN language TEXT NOT NULL DEFAULT 'python';
    `,
  },
  {
    version: 22,
    name: "Practice: settings, plans, sources, the problem bank, entries and ladders",
    sql: `
      -- Practice (milestone 3, PD-35). This step holds a subject's practice plan and its ladders. The items, attempts and
      -- results come in later migrations and refer to practice_entries by id.

      -- A subject's ways of practising and its words (PD-12); each change is also written to the events log. No row means
      -- every switch on and no words. updated_at moves with the switches, the words and the links, so the course card can
      -- offer "Plan practice again" when it is later than the plan.
      CREATE TABLE practice_settings (
        subject_code  TEXT PRIMARY KEY,
        outside_sites INTEGER NOT NULL DEFAULT 1,
        code_box      INTEGER NOT NULL DEFAULT 1,
        paper         INTEGER NOT NULL DEFAULT 1,
        microphone    INTEGER NOT NULL DEFAULT 1,
        words         TEXT NOT NULL DEFAULT '',
        updated_at    TEXT NOT NULL
      );

      -- A subject's practice plan: one row for each subject, made new each time the plan is made again. The entries, sources
      -- and bank rows of an earlier approved plan stay while a new plan waits for its yes.
      CREATE TABLE practice_plans (
        subject_code TEXT PRIMARY KEY,
        status       TEXT NOT NULL CHECK (status IN ('planning', 'ready', 'approved', 'failed', 'none')),
                     -- planning: the planner's call runs; ready: waits for the user's yes; approved: the entries are made;
                     -- failed: the call did not work out; none: the course has no Apply concepts, so it has no Practice
        plan         TEXT,                        -- JSON: the planner's answer after code's checks (PracticePlanAnswer)
        edits        TEXT NOT NULL DEFAULT '{}',  -- JSON: the user's changes on the yes page (PracticeEdits)
        refines      TEXT NOT NULL DEFAULT '[]',  -- JSON: the words of each refine of this plan
        note         TEXT,                        -- plain words: why it failed
        call_id      INTEGER REFERENCES model_calls (id),
        started_at   TEXT NOT NULL,
        planned_at   TEXT,                        -- real time, ISO 8601 in UTC, when the plan was made
        approved_at  TEXT
      );

      -- A one-time "Set up Practice" offer that the user turned down is never shown again.
      CREATE TABLE practice_offers_dismissed (
        subject_code TEXT PRIMARY KEY,
        dismissed_at TEXT NOT NULL
      );

      -- The sources of a subject's practice (PD-3): links the user gave and sites the planner found. A file source (practice
      -- material, slice 6) will be a row with kind 'file' and its saved source's id.
      CREATE TABLE practice_sources (
        id             INTEGER PRIMARY KEY,
        subject_code   TEXT NOT NULL,
        origin         TEXT NOT NULL CHECK (origin IN ('user', 'found')),
        kind           TEXT NOT NULL DEFAULT 'link' CHECK (kind IN ('link', 'file')),
        url            TEXT,
        file_id        TEXT,
        title          TEXT NOT NULL DEFAULT '',
        line           TEXT NOT NULL DEFAULT '',   -- the user's optional line about a link
        offers         TEXT NOT NULL DEFAULT '',
        checks_answers INTEGER,                    -- 1: the site checks answers itself; null: not known yet
        account        TEXT CHECK (account IN ('none', 'sign_in', 'paid')),
        can_read       TEXT CHECK (can_read IN ('yes', 'no', 'unknown')), -- whether the app can read its pages
        ticked         INTEGER NOT NULL DEFAULT 1,
        broken_reason  TEXT,                       -- a source the user marked broken (PD-24), with why
        added_at       TEXT NOT NULL
      );
      CREATE UNIQUE INDEX practice_sources_by_url ON practice_sources (subject_code, url);

      -- The problem bank (PD-14): each problem the planner found on a site or list, and each outside problem a ladder names.
      -- A problem from a file (slice 6) keeps its text and where in the file it is.
      CREATE TABLE practice_bank (
        id             INTEGER PRIMARY KEY,
        subject_code   TEXT NOT NULL,
        key            TEXT NOT NULL,
        origin         TEXT NOT NULL CHECK (origin IN ('plan', 'ladder', 'file')),
        source_id      INTEGER REFERENCES practice_sources (id),
        title          TEXT NOT NULL,
        url            TEXT,
        file_ref       TEXT,
        summary        TEXT NOT NULL DEFAULT '',
        statement      TEXT,                       -- the problem's text, once it has been read or pasted
        solution       TEXT,
        solution_by    TEXT,                       -- 'source' or 'app' (P-9)
        skills         TEXT NOT NULL DEFAULT '[]', -- JSON: concept keys
        difficulty     INTEGER,
        needs_figure   INTEGER NOT NULL DEFAULT 0,
        figure_file    TEXT,
        broken_reason  TEXT,                       -- marked broken (PD-24), with why; a broken problem is never used again
        broken_at      TEXT,
        added_at       TEXT NOT NULL,
        UNIQUE (subject_code, key)
      );

      -- A Practice entry (PD-35): a skill (an Apply concept) or a capstone; later a rehearsal. subject_code and section are not
      -- required, so a rehearsal entry for a goal that covers two subjects fits without rebuilding the table.
      CREATE TABLE practice_entries (
        id              INTEGER PRIMARY KEY,
        kind            TEXT NOT NULL CHECK (kind IN ('skill', 'capstone', 'rehearsal')),
        subject_code    TEXT,
        section         TEXT,
        goal_id         INTEGER,                   -- empty until rehearsals
        key             TEXT NOT NULL,             -- a skill's is its concept's key; a capstone's is the planner's own
        concept_key     TEXT,                      -- none for a capstone
        note_id         TEXT,
        title           TEXT NOT NULL,
        position        REAL NOT NULL DEFAULT 0,   -- teaching order: a skill's concept position; a capstone just after its last skill
        recipe          TEXT,                      -- JSON Recipe; null until the section call proposes one (a concept a refine added)
        recipe_notice   INTEGER NOT NULL DEFAULT 0, -- 1: the section call proposed the recipe and the user has not looked at it yet
        needs           TEXT NOT NULL DEFAULT '[]', -- JSON: the concept keys a capstone needs
        phase           TEXT NOT NULL DEFAULT 'new' CHECK (phase IN ('new', 'climbing', 'mastered')),
        rung            INTEGER NOT NULL DEFAULT 1, -- the rung the entry is on now, from 1
        joined_new_day  TEXT,
        two_pass        TEXT,                      -- JSON after a miss: { upTo, passes: { rung: clean passes so far } } (PD-11)
        fsrs            TEXT,                      -- JSON for a mastered entry: stability, difficulty, last upkeep, next due (PD-21)
        mastered_day    TEXT,
        back_to_rung    INTEGER,                   -- the rung an entry sent back down went back to, and when
        back_at         TEXT,
        created_at      TEXT NOT NULL
      );
      CREATE UNIQUE INDEX practice_entries_by_key ON practice_entries (subject_code, key);
      CREATE INDEX practice_entries_by_note ON practice_entries (note_id);

      -- An entry's ladder, rung by rung, with each item's specification (PD-44), and the section call that planned it.
      CREATE TABLE practice_rungs (
        entry_id     INTEGER NOT NULL REFERENCES practice_entries (id),
        number       INTEGER NOT NULL,
        kind         TEXT NOT NULL,
        items        TEXT NOT NULL,                -- JSON: the items' specifications (ItemSpec)
        call_id      INTEGER REFERENCES model_calls (id),
        planned_at   TEXT NOT NULL,
        PRIMARY KEY (entry_id, number)
      );

      -- Where each section's ladders stand (PD-44). A section with no row has not been asked for yet.
      CREATE TABLE practice_sections (
        subject_code TEXT NOT NULL,
        section      TEXT NOT NULL,
        status       TEXT NOT NULL CHECK (status IN ('waiting', 'planning', 'planned', 'failed')),
                     -- waiting: queued in the background, which the usage stop may hold; planning: the call runs;
                     -- planned: the ladders are made; failed: the call did not work out
        note         TEXT,                         -- why it waits or failed, in plain words
        hold_until   TEXT,                         -- while the usage stop holds it: when it may start, ISO 8601 in UTC
        call_id      INTEGER REFERENCES model_calls (id),
        updated_at   TEXT NOT NULL,
        PRIMARY KEY (subject_code, section)
      );
    `,
  },
  {
    version: 23,
    name: "Practice: items, attempts, the user's word, Practice's own forgetting speed",
    sql: `
      -- Practice items (PD-35, PD-17): each problem the item writer wrote (or an outside problem's name and link), with who wrote it, what
      -- its key rests on and where it stands. An entry has at most one waiting item (state written, served or started, spare 0).
      CREATE TABLE practice_items (
        id            INTEGER PRIMARY KEY,
        entry_id      INTEGER NOT NULL REFERENCES practice_entries (id),
        rung          INTEGER NOT NULL,            -- the rung the item was written for
        slot          INTEGER NOT NULL,            -- which item of the rung's list its specification is (from 1); a variant keeps its original's slot
        kind          TEXT NOT NULL DEFAULT 'ladder' CHECK (kind IN ('ladder', 'variant')),
        variant_of    INTEGER REFERENCES practice_items (id), -- for a variant: the item whose idea it keeps
        layer         TEXT NOT NULL DEFAULT 'skill' CHECK (layer IN ('skill', 'capstone', 'rehearsal')),
        spec          TEXT NOT NULL,               -- JSON: the ItemSpec the rung gave
        content       TEXT NOT NULL,               -- JSON: ItemContent (statement, minutes, nudge, reference, key points, key, code parts)
        basis         TEXT NOT NULL CHECK (basis IN ('source_solution', 'code_run', 'tests_passed', 'outside_site', 'writer_answer', 'key_points', 'none')),
                      -- PD-18: what the key rests on; none: an outside problem the app cannot read, which has no key of its own yet
        reference_by  TEXT CHECK (reference_by IN ('source', 'app')), -- who wrote the reference solution: the source, or the app (P-9)
        author        TEXT,                        -- JSON AuthorTag (R14); null for an item no model wrote
        call_id       INTEGER REFERENCES model_calls (id),
        input         TEXT,                        -- JSON: what the writer was given
        spare         INTEGER NOT NULL DEFAULT 0,  -- 1: kept for its rung after Too easy, used if the entry steps back down to it (PD-11)
        state         TEXT NOT NULL CHECK (state IN ('written', 'served', 'started', 'finished', 'set_aside', 'withdrawn')),
        state_reason  TEXT,                        -- why it was set aside or withdrawn
        written_at    TEXT NOT NULL,
        study_day     TEXT NOT NULL,
        served_at     TEXT,
        finished_at   TEXT
      );
      CREATE INDEX practice_items_by_entry ON practice_items (entry_id, state);

      -- Each attempt at an item (PD-35). The item screen (step 1c) and the later slices fill the columns for the work, the hints, the
      -- judge and the contests; this step fills what moves an entry: its day, phase and rung, the recall before an upkeep result, and
      -- how it counted.
      CREATE TABLE practice_attempts (
        id               INTEGER PRIMARY KEY,
        item_id          INTEGER NOT NULL REFERENCES practice_items (id),
        entry_id         INTEGER NOT NULL REFERENCES practice_entries (id),
        study_day        TEXT NOT NULL,
        phase            TEXT NOT NULL CHECK (phase IN ('climbing', 'mastered')), -- the entry's phase when it was tried
        rung             INTEGER NOT NULL,                                       -- the entry's rung when it was tried
        recall_before    REAL,                      -- upkeep: the recall FSRS gave just before this result
        started_at       TEXT,
        finished_at      TEXT NOT NULL,
        minutes          REAL,
        work             TEXT,                      -- JSON: text, code, photo files
        hints            TEXT,                      -- JSON: each hint asked for, with what the user wrote
        studied          INTEGER NOT NULL DEFAULT 0,
        gave_up          INTEGER NOT NULL DEFAULT 0,
        outcome_reported TEXT,                      -- an outside item: what the user reported
        tests            TEXT,                      -- JSON: test results
        verdict          TEXT,                      -- the judge's, or the key's, tests' or site's
        score            REAL,                      -- work judged by key points: the share of points, 0 to 1
        judge            TEXT,                      -- JSON: the judge's reasons
        weak             TEXT,                      -- JSON: the skills it named weak (PD-39)
        contests         TEXT,                      -- JSON: contests and regrades
        counted_as       TEXT NOT NULL CHECK (counted_as IN ('pass', 'assisted', 'study', 'miss', 'nothing')),
        choice           TEXT CHECK (choice IN ('same', 'up')), -- after a pass with hints: what the user chose (null until they choose)
        moved_fsrs       INTEGER NOT NULL DEFAULT 0, -- 1: this upkeep result moved the entry's FSRS state
        rating           TEXT CHECK (rating IN ('good', 'hard', 'again')), -- the rating it gave when it moved FSRS
        memory_before    TEXT,                      -- JSON: the FSRS state it moved from, for the personal fit
        rung_after       INTEGER,
        phase_after      TEXT,
        created_at       TEXT NOT NULL
      );
      CREATE INDEX practice_attempts_by_entry ON practice_attempts (entry_id, id);

      -- The user's word moving an entry (PD-11, PD-21): Too easy, I know this, Back to rung N. It is not a result.
      CREATE TABLE practice_word (
        id           INTEGER PRIMARY KEY,
        entry_id     INTEGER NOT NULL REFERENCES practice_entries (id),
        kind         TEXT NOT NULL CHECK (kind IN ('too_easy', 'know_this', 'back_to_rung')),
        rung         INTEGER,                     -- too_easy: the rung passed; back_to_rung: the rung it went back to
        item_id      INTEGER REFERENCES practice_items (id), -- too_easy: the item kept as a spare, if one was written
        fsrs_before  TEXT,                        -- know_this: the entry's FSRS state before, so Undo can put it back (JSON, or null)
        study_day    TEXT NOT NULL,
        at           TEXT NOT NULL,
        undone_at    TEXT
      );
      CREATE INDEX practice_word_by_entry ON practice_word (entry_id, id);

      -- Practice's own forgetting speed (PD-21), fitted from upkeep results only: one row for each study day it was saved, as
      -- Review's memory_fit does. A day's row is the fit at the start of that day.
      CREATE TABLE practice_theta (
        study_day   TEXT PRIMARY KEY,
        theta       REAL NOT NULL,
        variance    REAL NOT NULL,
        stepped_day TEXT,
        saved_at    TEXT NOT NULL
      );

      -- An entry whose next item could not be written, so the Practice page can say so and the press that writes it again starts clean.
      CREATE TABLE practice_item_failures (
        entry_id   INTEGER PRIMARY KEY REFERENCES practice_entries (id),
        study_day  TEXT NOT NULL,
        failed_at  TEXT NOT NULL,
        outcome    TEXT NOT NULL,
        message    TEXT NOT NULL
      );
    `,
  },
  {
    version: 24,
    name: "Practice: the work on an item (hints, pasted work, screenshots, the report)",
    sql: `
      -- What the user has done on an item that is not finished (PD-24, PD-25): kept as it happens, so leaving the item keeps the work, a
      -- report is saved before any call, and the judge can run later after an outage. When the item is finished the attempt copies it.
      CREATE TABLE practice_work (
        item_id        INTEGER PRIMARY KEY REFERENCES practice_items (id),
        seconds        REAL NOT NULL DEFAULT 0,     -- time with the item open, which the timer counts up
        studied        INTEGER NOT NULL DEFAULT 0,  -- Study was opened
        hints          TEXT NOT NULL DEFAULT '[]',  -- JSON: each hint asked for (what the user wrote, what came back, who wrote it)
        code           TEXT NOT NULL DEFAULT '',    -- the user's code or work, pasted
        words          TEXT NOT NULL DEFAULT '',    -- the site's result pasted, and the user's typed words
        images         TEXT NOT NULL DEFAULT '[]',  -- JSON: screenshots saved under sources/practice/, as taken
        outcome        TEXT CHECK (outcome IN ('site_pass', 'after_solution', 'not_solved', 'done')),
        minutes        REAL,
        skip_check     INTEGER NOT NULL DEFAULT 0,  -- "Skip the approach check": the site's verdict counts alone
        reported_at    TEXT,                        -- the report was handed in; the judge may still be waiting
        judge_failure  TEXT,                        -- why the judge did not run, in plain words
        judge          TEXT,                        -- JSON: the judge's answer once it came back, kept until the work or the report changes, so the attempt never asks twice
        updated_at     TEXT NOT NULL
      );
    `,
  },
  {
    version: 25,
    name: "one idea in more than one course",
    sql: `
      -- A note may be held by several courses, each with its own row for it (its lens, SN-1): the rule is now
      -- one row for each course and note, instead of one row for each note. The new rule is looser than the old
      -- one, so every row that exists stays valid and no row changes.
      DROP INDEX plan_concepts_by_note;
      CREATE UNIQUE INDEX plan_concepts_by_course_note ON plan_concepts (subject_code, note_id);
      -- Reads by note id alone (Review's merged view of a note's rows) use this index.
      CREATE INDEX plan_concepts_by_note_id ON plan_concepts (note_id);
      -- concept_starts.how also takes 'split' (SN-8): a general note split out of a started note starts on the day of the split.
      -- The column is plain text with no check, so nothing changes in the table.
    `,
  },
  {
    version: 26,
    name: "Practice: written work (the reveal's ticks) and weak findings",
    sql: `
      -- A design problem done on paper (PD-27): Done reveals the reference, and the user ticks the key points their sketch had. The ticks
      -- are kept as they go (a JSON list of key point numbers counted from 0), so leaving the reveal keeps them. They pick the next
      -- item and count nothing.
      ALTER TABLE practice_work ADD COLUMN revealed_at TEXT;
      ALTER TABLE practice_work ADD COLUMN ticks TEXT;

      -- Weak findings (PD-39): when the judge reads a capstone's work, it may name skills the work used badly. A named skill that is on the
      -- Practice lists gets a row here: it counts in Recent trouble (PD-22), its waiting item is written again to aim at it (PD-17), and a
      -- mastered one is due for upkeep on the next study day with "Back to rung N" the user's choice (PD-21). The skill's rung and FSRS state
      -- do not move. A skill named but not on the lists is kept only in the attempt's weak column, for the result screen.
      CREATE TABLE practice_weak (
        id           INTEGER PRIMARY KEY,
        entry_id     INTEGER NOT NULL REFERENCES practice_entries (id), -- the skill named weak
        attempt_id   INTEGER NOT NULL REFERENCES practice_attempts (id), -- the capstone's attempt that named it
        rung         INTEGER NOT NULL,            -- the rung the judge says the work went wrong at: what "Back to rung N" offers
        why          TEXT NOT NULL,               -- what the judge found, in a sentence, to the learner
        study_day    TEXT NOT NULL,
        found_at     TEXT NOT NULL,
        answered_by  INTEGER REFERENCES practice_items (id), -- the item written to aim at it; null until one is
        settled_at   TEXT,                        -- the user answered it with Back to rung N or I know this
        settled_how  TEXT CHECK (settled_how IN ('back_to_rung', 'know_this')),
        UNIQUE (attempt_id, entry_id)
      );
      CREATE INDEX practice_weak_by_entry ON practice_weak (entry_id, id);
    `,
  },
  {
    version: 27,
    name: "Practice: probing conversations and re-teaches (the mode on Review's shared tables), and contests",
    sql: `
      -- The conversation and the re-teach serve both Review and Practice (PD-31). Each record carries its mode, and every query for an
      -- unfinished conversation or re-teach names it, so one left open in Practice reopens only in Practice and never opens before Review's
      -- quiz. Every row that exists is Review's. A Practice conversation is a row of review_sessions with mode 'practice' (its queue is empty
      -- and it has no ticked rows: practice_conversations says what it is about), so the turns, assessments and re-teaches keep their
      -- foreign key to a session.
      ALTER TABLE review_sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'review' CHECK (mode IN ('review', 'practice'));
      ALTER TABLE probe_turns ADD COLUMN mode TEXT NOT NULL DEFAULT 'review' CHECK (mode IN ('review', 'practice'));
      ALTER TABLE probe_assessments ADD COLUMN mode TEXT NOT NULL DEFAULT 'review' CHECK (mode IN ('review', 'practice'));
      ALTER TABLE reteaches ADD COLUMN mode TEXT NOT NULL DEFAULT 'review' CHECK (mode IN ('review', 'practice'));
      CREATE INDEX review_sessions_by_mode ON review_sessions (mode, step);

      -- What a Practice conversation is about (PD-30): the attempt whose work it reads, and the entry whose ladder its assessment may move
      -- (the attempt's own entry, or a skill a capstone's result named weak). One conversation for each attempt and entry.
      --   step      the ladder's next step the assessment picked (JSON: decision, rung, skills, reason), kept when the assessment is
      --   applied_at when that step was applied to the entry (a step is applied once)
      --   back_rung for a mastered entry: the rung "Back to rung N" offers, when the assessment found more than a slip
      --   ended_at  the conversation and its re-teach ended, or the user left it; the entry's next item is written then (PD-17, PD-19)
      CREATE TABLE practice_conversations (
        id             INTEGER PRIMARY KEY,
        session_id     INTEGER NOT NULL UNIQUE REFERENCES review_sessions (id),
        attempt_id     INTEGER NOT NULL REFERENCES practice_attempts (id),
        entry_id       INTEGER NOT NULL REFERENCES practice_entries (id),
        finding_id     INTEGER REFERENCES practice_weak (id),
        label          TEXT NOT NULL CHECK (label IN ('find', 'teach')),
        study_day      TEXT NOT NULL,
        started_at     TEXT NOT NULL,
        step           TEXT,
        applied_at     TEXT,
        back_rung      INTEGER,
        back_taken_at  TEXT,
        ended_at       TEXT,
        ended_how      TEXT CHECK (ended_how IN ('finished', 'left')),
        UNIQUE (attempt_id, entry_id)
      );
      CREATE INDEX practice_conversations_by_entry ON practice_conversations (entry_id, id);

      -- A contest (PD-28): the user's argument against a verdict, and the answer one live call gave. The attempt is never edited: a regrade
      -- sits beside it. An attempt counts as its latest changed regrade says; a kept verdict changes nothing. rung_after and phase_after are
      -- where the entry stood after this attempt once the regrade was worked in (the entry is worked out again from its attempts, replay.ts).
      CREATE TABLE practice_regrades (
        id           INTEGER PRIMARY KEY,
        attempt_id   INTEGER NOT NULL REFERENCES practice_attempts (id),
        argument     TEXT NOT NULL,
        outcome      TEXT NOT NULL CHECK (outcome IN ('kept', 'changed')),
        reason       TEXT NOT NULL,
        verdict      TEXT,                          -- changed: the new verdict line
        score        REAL,                          -- changed: the new share of key points, 0 to 1; null for a result with no key points
        points       TEXT,                          -- changed: JSON, the key points with the new verdict on each
        slower       INTEGER NOT NULL DEFAULT 0,
        counted_as   TEXT CHECK (counted_as IN ('pass', 'assisted', 'study', 'miss')), -- changed: how the attempt counts now
        rung_after   INTEGER,
        phase_after  TEXT,
        call_id      INTEGER REFERENCES model_calls (id),
        author       TEXT,
        study_day    TEXT NOT NULL,
        created_at   TEXT NOT NULL
      );
      CREATE INDEX practice_regrades_by_attempt ON practice_regrades (attempt_id, id);
    `,
  },
  {
    version: 28,
    name: "Practice: the user's own practice files (where each one stands in being read)",
    sql: `
      -- A practice file (PD-14) is a row of practice_sources with kind 'file'. Its file_id is the id of its saved source in the practice
      -- files' own folder (sources/practice/files), which the course planner and the note writer never read. Each file is read in a call of
      -- its own into bank rows (practice_bank, origin 'file', source_id = this row). read_status says where that stands:
      --   waiting: queued behind the files before it; reading: its call runs; read: its problems are in the bank; failed: the call did
      --   not work out (read_note says why, and the user may read it again).
      ALTER TABLE practice_sources ADD COLUMN file_name TEXT;
      ALTER TABLE practice_sources ADD COLUMN read_status TEXT CHECK (read_status IN ('waiting', 'reading', 'read', 'failed'));
      ALTER TABLE practice_sources ADD COLUMN read_note TEXT;
      ALTER TABLE practice_sources ADD COLUMN read_call_id INTEGER REFERENCES model_calls (id);
      ALTER TABLE practice_sources ADD COLUMN read_at TEXT;
      CREATE INDEX practice_sources_by_file ON practice_sources (subject_code, file_id);
    `,
  },
  {
    version: 29,
    name: "Goals: a kind for each goal, and a scope for each subject it serves",
    sql: `
      -- A goal's kind (PD-40): exam, interview or other. Every goal there is now is Other, as it has always been read, so nothing about
      -- it changes. Picking a kind fills in a few settings; the settings themselves stay the goal's own columns.
      ALTER TABLE goals ADD COLUMN kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('exam', 'interview', 'other'));

      -- What a goal covers in each subject it serves (PD-41): 'all' (every concept, the default, and what every goal covered until now) or
      -- 'part' (only what the two tables below name).
      ALTER TABLE goal_subjects ADD COLUMN scope TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'part'));

      -- A part scope's sections ticked whole: the section's title in the subject's course plan. A concept that a later refine adds to the
      -- section is in the scope too, because the scope is worked out from the plan each time it is read. keys is the JSON list of the
      -- section's concept keys when the scope was last saved: if a refine renames or removes the section, those of its concepts still in
      -- the plan stay covered one by one, and the Goals page says the section has gone.
      CREATE TABLE goal_scope_sections (
        goal_id      INTEGER NOT NULL,
        subject_code TEXT NOT NULL,
        section      TEXT NOT NULL,
        keys         TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (goal_id, subject_code, section),
        FOREIGN KEY (goal_id, subject_code) REFERENCES goal_subjects (goal_id, subject_code)
      );

      -- A part scope's single concepts, by the plan's key for the concept: included = 1 is a concept ticked on its own (its section is not
      -- ticked whole), included = 0 a concept unticked inside a section that is ticked whole. It stays unticked when the section grows.
      CREATE TABLE goal_scope_concepts (
        goal_id      INTEGER NOT NULL,
        subject_code TEXT NOT NULL,
        concept_key  TEXT NOT NULL,
        included     INTEGER NOT NULL CHECK (included IN (0, 1)),
        PRIMARY KEY (goal_id, subject_code, concept_key),
        FOREIGN KEY (goal_id, subject_code) REFERENCES goal_subjects (goal_id, subject_code)
      );
    `,
  },
  {
    version: 30,
    name: "Goals: a name (a short title) apart from the description",
    sql: `
      -- A goal's words used to be one column, text. It becomes the goal's name, so every goal keeps the title it had; the description
      -- (what the goal is for or covers) starts empty. No note, course plan or why-here line is touched: they keep the words they had.
      ALTER TABLE goals RENAME COLUMN text TO name;
      ALTER TABLE goals ADD COLUMN description TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 31,
    name: "Practice: handwriting on an item done on paper",
    sql: `
      -- What the user wrote by hand on an item's pages (PD-27): JSON with the pages and each page's strokes (src/shared/ink.ts), kept as they
      -- write so leaving the item keeps it. NULL is no handwriting. The pictures of the pages the judge reads are rows of the images column.
      ALTER TABLE practice_work ADD COLUMN ink TEXT;
    `,
  },
  {
    version: 32,
    name: "Practice: a final answer beside the work",
    sql: `
      -- The one-line final answer of an item with an answer key, compared alone with the key; the typed text, handwriting and photos beside
      -- it are the work shown. Empty is no final answer typed.
      ALTER TABLE practice_work ADD COLUMN final_answer TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 33,
    name: "Practice schedules",
    sql: `
      -- A practice schedule (M29.7): one for a goal at most. The scheduler's checked answer (the order of the goal's entries, the rung each
      -- should reach at each level, the minutes estimates and the summary) is kept as JSON in plan; the days are fitted from it by code each
      -- time they are shown. state: 'ladders' while the goal's missing Practice ladders are planned first, 'planning' while the call runs,
      -- 'failed' with failure saying why, 'ready'. A Plan again keeps the old plan until the new one is ready. entries_key names the entries
      -- (and their ladders' sizes) the plan was made for, so a change shows as stale. minutes is the user's own minutes a day; NULL follows
      -- the level's recommendation. shown is 1 on the one schedule the Practice page shows.
      CREATE TABLE practice_schedules (
        goal_id INTEGER PRIMARY KEY,
        state TEXT NOT NULL,
        failure TEXT,
        plan TEXT,
        entries_key TEXT,
        minutes INTEGER,
        shown INTEGER NOT NULL DEFAULT 0,
        call_id INTEGER,
        made_at TEXT NOT NULL,
        planned_at TEXT
      );
      -- Today's list of a schedule as it was first shown (M29.7): the topics stay put through the day and are ticked off as they are done;
      -- the days after it are fitted again from what the user did. A row of an earlier day is no longer read.
      CREATE TABLE practice_schedule_days (
        goal_id INTEGER NOT NULL,
        day TEXT NOT NULL,
        topics TEXT NOT NULL,
        PRIMARY KEY (goal_id, day)
      );
    `,
  },
  {
    version: 34,
    name: "Sections studied before",
    sql: `
      -- A section of a course the user has studied before (M27, the user, 2026-12-06), for example the parts an earlier exam covered. The
      -- course planner marks each section with a reason; the user can change the mark (set_by 'user'). A section with no row is not
      -- studied before. A concept in a marked section is started on the day of the mark with no lesson (concept_starts.how 'studied', a
      -- plain text column, so that table does not change).
      CREATE TABLE studied_sections (
        subject_code TEXT NOT NULL,
        section TEXT NOT NULL,
        studied INTEGER NOT NULL,
        why TEXT NOT NULL DEFAULT '',
        set_by TEXT NOT NULL,
        set_at TEXT NOT NULL,
        PRIMARY KEY (subject_code, section)
      );
    `,
  },
  {
    version: 35,
    name: "Skills studied before are in progress",
    sql: `
      -- A skill studied before starts partway up its ladder, so it is under way: In progress, not New (the user, 2026-12-07). Skills moved
      -- up before this change kept the phase 'new'. Only that start leaves a skill at 'new' above its first rung; every other step up
      -- sets 'climbing' too.
      UPDATE practice_entries SET phase = 'climbing' WHERE phase = 'new' AND rung > 1;
    `,
  },
  {
    version: 36,
    name: "Courses learned in class",
    sql: `
      -- A course made from the user's pages is either taught by the app, with lessons, or learned in the user's class (in_class 1, M27,
      -- the user, 2026-12-07): the class teaches it, so it gets no lessons unless asked, every note is written at once, and a concept
      -- starts when its note is written. The imported courses made before this choice existed were university courses, learned in class.
      ALTER TABLE subjects ADD COLUMN in_class INTEGER NOT NULL DEFAULT 0;
      UPDATE subjects SET in_class = 1 WHERE mode = 'course';
    `,
  },
  {
    version: 37,
    name: "A bank problem is given to one skill",
    sql: `
      -- Ladders are planned one section at a time, so two skills' ladders may name the same bank problem as itself; from now on the
      -- second skill gets a new problem modelled on it (nextItemPlan). This takes back the repeats already written and not started: the
      -- later one of each pair, unless the other one is the one the user has begun. The writer then writes it again as a model.
      UPDATE practice_items SET state = 'withdrawn', state_reason = 'another skill was already given this bank problem'
      WHERE state IN ('written', 'served') AND json_extract(spec, '$.origin') = 'bank' AND json_extract(spec, '$.bank') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM practice_items o
          JOIN practice_entries oe ON oe.id = o.entry_id
          JOIN practice_entries me ON me.id = practice_items.entry_id
          WHERE o.entry_id != practice_items.entry_id AND oe.subject_code IS me.subject_code AND o.state != 'withdrawn'
            AND json_extract(o.spec, '$.origin') = 'bank' AND json_extract(o.spec, '$.bank') = json_extract(practice_items.spec, '$.bank')
            AND (o.id < practice_items.id OR o.state IN ('started', 'finished', 'set_aside'))
        );
    `,
  },
  {
    version: 38,
    name: "The formula pass",
    sql: `
      -- The notes the one-time formula pass has finished (formula-pass.ts, the user, 2026-12-07): rewritten with their maths as formulas,
      -- or given back unchanged because they hold no maths. A finished note is never offered again. A note whose rewrite failed the
      -- checks has no row, so the Library offers it again.
      CREATE TABLE formula_pass (
        note_id TEXT PRIMARY KEY,
        outcome TEXT NOT NULL CHECK (outcome IN ('rewritten', 'unchanged')),
        at TEXT NOT NULL
      );
    `,
  },
  {
    version: 39,
    name: "A practice schedule's colour",
    sql: `
      -- Each practice schedule has a colour of its own (the user, 2026-12-07): its card on the Practice page, the bars on its rows and
      -- the pulse of its next rungs use it. A new schedule gets one at random; the user can change it on the schedule's page. The
      -- schedules made before this keep the blue they had.
      ALTER TABLE practice_schedules ADD COLUMN color TEXT NOT NULL DEFAULT 'blue';
    `,
  },
  {
    version: 40,
    name: "Concepts studied before",
    sql: `
      -- A "Studied before" tick on one concept (the user, 2026-12-09). A concept with a row here follows the row; a concept with none
      -- follows its section (studied_sections). Ticking a
      -- section removes the rows of its concepts, so all of them follow the section again.
      CREATE TABLE studied_concepts (
        subject_code TEXT NOT NULL,
        key TEXT NOT NULL,
        studied INTEGER NOT NULL,
        set_at TEXT NOT NULL,
        PRIMARY KEY (subject_code, key)
      );
    `,
  },
  {
    version: 41,
    name: "Materials: what each of a course's files may be used for",
    sql: `
      -- A row for a file of a course (a saved source, sources/<source_id>/) says what the app may do with what is in it, for that
      -- course (src/shared/materials.ts): uses is a JSON list of teach, gaps, problems, solutions, needed, marking and facts; an
      -- empty list is "not used". kind is what the file is, in free words a model wrote ("Lecture slides, week 3"). sorted_by says who
      -- chose the uses: the app proposed them, or the user set them; null while nobody has (the file is then read as course material).
      -- A file with no row was given before uses existed: it is "not sorted yet", and is read as course material too.
      --   copy_of: the file looks like a changed copy of that one (same name, other words), and the user has not yet said whether
      --     it is a new version or a file of its own.
      --   replaced_by: the user said that file is this one's new version. This one stays, because notes cite it, and is used for
      --     no new work.
      CREATE TABLE materials (
        subject_code TEXT NOT NULL,
        source_id    TEXT NOT NULL,
        uses         TEXT NOT NULL DEFAULT '["teach"]',
        kind         TEXT NOT NULL DEFAULT '',
        sorted_by    TEXT CHECK (sorted_by IN ('app', 'user')),
        copy_of      TEXT,
        replaced_by  TEXT,
        set_at       TEXT NOT NULL,
        PRIMARY KEY (subject_code, source_id)
      );

      -- Gap material becomes a use. A file dropped on a plan's Refine area was marked for good as filling gaps only; the user
      -- chose that by where they dropped it.
      INSERT INTO materials (subject_code, source_id, uses, sorted_by, set_at)
        SELECT subject_code, source_id, '["gaps"]', 'user', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM gap_files;
      DROP TABLE gap_files;

      -- What became of each thing given to a course that the list of its files cannot show by itself: a zip or folder (how many
      -- of its files were taken, were here already or could not be read, and what was left out with the reasons), and a file given
      -- alone that could not be read. path is where it was on the computer, so the user can have it tried again.
      CREATE TABLE material_intakes (
        id           INTEGER PRIMARY KEY,
        subject_code TEXT NOT NULL,
        name         TEXT NOT NULL,
        what         TEXT NOT NULL CHECK (what IN ('file', 'zip', 'folder')),
        path         TEXT,
        taken        INTEGER NOT NULL DEFAULT 0,
        already      INTEGER NOT NULL DEFAULT 0,
        refused      TEXT NOT NULL DEFAULT '[]',   -- JSON: [{ name, reason }], the files that could not be read
        skipped      TEXT NOT NULL DEFAULT '[]',   -- JSON: [{ path, reason }], the files of a zip or folder the app does not read
        notes        TEXT NOT NULL DEFAULT '[]',   -- JSON: what went wrong while a zip or folder was opened
        sources      TEXT NOT NULL DEFAULT '[]',   -- JSON: the ids of the saved sources taken from it, so the list groups them under it
        at           TEXT NOT NULL
      );
      CREATE INDEX material_intakes_by_subject ON material_intakes (subject_code);

      -- A solution read from a file before the problem it answers was in the bank (an answer key given before its exam). It is
      -- kept, and matched when a later file brings the problem. source_id is the practice_sources row of the file it was read
      -- from. state: 'kept' waits for its problem; 'ask' has a likely problem (bank_key) that the user is asked about, because the
      -- match is not clear; 'matched' was given to its problem; 'dropped' the user said it does not answer that problem.
      CREATE TABLE practice_kept_solutions (
        id           INTEGER PRIMARY KEY,
        subject_code TEXT NOT NULL,
        source_id    INTEGER NOT NULL REFERENCES practice_sources (id),
        label        TEXT NOT NULL DEFAULT '',   -- the solution's own number or name in its file, such as "Question 3(b)"
        about        TEXT NOT NULL DEFAULT '',   -- what the problem it answers seems to ask, in one line
        solution     TEXT NOT NULL,
        state        TEXT NOT NULL DEFAULT 'kept' CHECK (state IN ('kept', 'ask', 'matched', 'dropped')),
        bank_key     TEXT,
        added_at     TEXT NOT NULL
      );
      CREATE INDEX practice_kept_solutions_by_subject ON practice_kept_solutions (subject_code, state);

      -- A long file is read for its problems in parts, one call each. read_parts is how many parts are done and saved, so a read
      -- that stopped carries on from the next part and gives no problem twice.
      ALTER TABLE practice_sources ADD COLUMN read_parts INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 42,
    name: "A course's timetable",
    sql: `
      -- A course's timetable (milestone 5b, step 6): the topics its class teaches, in order, with the day or week of each, and its
      -- exams. It is read from the course's files of course facts (a syllabus, a schedule) in one call, and the user corrects it.
      --   state: 'reading' while the call runs, 'read' after it, 'failed' when it did not work out (failure says why).
      --   files_key: the ids of the files it was read from, in order, joined with commas; other files mean it is read again.
      --   own: the user's word on whether the files' dates are their own class's, for this term. 1 yes, 0 no; NULL while the
      --     user has not said. Dates read from a file are used only after a yes.
      --   week_one: the day week 1 starts, which the user gives when the files number their weeks and give no days.
      CREATE TABLE timetables (
        subject_code TEXT PRIMARY KEY,
        state        TEXT NOT NULL CHECK (state IN ('reading', 'read', 'failed')),
        failure      TEXT,
        files_key    TEXT NOT NULL DEFAULT '',
        own          INTEGER,
        week_one     TEXT,
        read_at      TEXT
      );

      -- One row of a timetable: a topic (what one class meeting, week or unit teaches) or an exam (a sitting that tests).
      --   date, date_end: the first and the last day, YYYY-MM-DD; week: the number of the week, when the file numbers its weeks;
      --     when_words: the file's own words for when ("Week 3", "TBD"). read_date is the date the file gave at the last read,
      --     so a later read can tell that the file changed it.
      --   passage: the lines of the file the row was read from; source_id: that file. Both are empty for a row the user added.
      --   concepts: a topic's concepts in the course's plan, a JSON list of their keys.
      --   covers: what an exam covers, in the file's words; scope: the same as ticks on the course's plan (a goal's scope, JSON),
      --     NULL when the file does not say.
      --   by_user: the user added or changed the row, so a later read leaves it as it is.
      --   goal_id, answer: an exam is offered as a goal. 'goal': it is linked to goal_id; 'none': the user said it is no goal;
      --     NULL: it waits for the user's word.
      --   file_date: for an exam linked to a goal, a date the files give that is not the goal's; it waits for the user's word.
      CREATE TABLE timetable_entries (
        id           INTEGER PRIMARY KEY,
        subject_code TEXT NOT NULL,
        position     INTEGER NOT NULL,
        kind         TEXT NOT NULL CHECK (kind IN ('topic', 'exam')),
        title        TEXT NOT NULL,
        date         TEXT,
        date_end     TEXT,
        week         INTEGER,
        when_words   TEXT NOT NULL DEFAULT '',
        read_date    TEXT,
        passage      TEXT NOT NULL DEFAULT '',
        source_id    TEXT,
        concepts     TEXT NOT NULL DEFAULT '[]',
        covers       TEXT NOT NULL DEFAULT '',
        scope        TEXT,
        by_user      INTEGER NOT NULL DEFAULT 0,
        goal_id      INTEGER,
        answer       TEXT CHECK (answer IN ('goal', 'none')),
        file_date    TEXT
      );
      CREATE INDEX timetable_entries_by_subject ON timetable_entries (subject_code, kind, position);
    `,
  },
  {
    version: 43,
    name: "A class's pace on its timetable",
    sql: `
      -- In a course learned in class, a topic's notes start once the class has covered the topic (milestone 5b, step 6, part two).
      --   shift_days: how many days the class runs behind the timetable's days (ahead, when negative). The user sets it by
      --     saying which topic the class has covered through; 0 follows the dates as they are.
      --   start_now: the user started this topic's notes before its day.
      ALTER TABLE timetables ADD COLUMN shift_days INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE timetable_entries ADD COLUMN start_now INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 44,
    name: "A model setting of its own for four kinds of call",
    sql: `
      -- Four kinds of call ran on another job's model setting: sorting a course's files and reading its timetable (the course
      -- planner's), reading a file's problems (the Practice planner's), and the formula pass (the note writer's). Each now has a
      -- setting of its own (calls/jobs.ts). A choice the user made for the job a call used to share is copied to the call's own
      -- job, so each call runs on the model it ran on before, until the user changes it.
      INSERT OR IGNORE INTO model_settings (job, model, effort, updated_at) SELECT 'file_sorter', model, effort, updated_at FROM model_settings WHERE job = 'course_planner';
      INSERT OR IGNORE INTO model_settings (job, model, effort, updated_at) SELECT 'timetable_reader', model, effort, updated_at FROM model_settings WHERE job = 'course_planner';
      INSERT OR IGNORE INTO model_settings (job, model, effort, updated_at) SELECT 'problem_reader', model, effort, updated_at FROM model_settings WHERE job = 'practice_planner';
      INSERT OR IGNORE INTO model_settings (job, model, effort, updated_at) SELECT 'formula_writer', model, effort, updated_at FROM model_settings WHERE job = 'note_writer';
    `,
  },
  {
    version: 45,
    name: "Where a Practice entry starts on its ladder",
    sql: `
      -- The ladder planner suggests the rung each entry starts on, from About you and the sections studied before, with a reason
      -- (the user, 2026-12-12). The user can choose another rung until the entry has its first result. An entry planned before
      -- this has none of the three, and starts as it did: on rung 1, or on the middle rung when its section was studied before.
      ALTER TABLE practice_entries ADD COLUMN start_planned INTEGER;
      ALTER TABLE practice_entries ADD COLUMN start_reason TEXT;
      ALTER TABLE practice_entries ADD COLUMN start_chosen INTEGER;
    `,
  },
  {
    version: 46,
    name: "Figures of notes: the drawing work that did not end in a drawing",
    sql: `
      -- A note's figures are in files beside the note: the requests, and each drawing once it is made (shared/figures.ts). A figure
      -- with a request and no drawing waits to be drawn. This table keeps only what the files cannot say: how many times a figure
      -- was started, and why it failed (problem), which holds it until the user's Draw again. A drawn figure has no row.
      CREATE TABLE figure_work (
        note_id TEXT NOT NULL,
        figure_id TEXT NOT NULL,
        starts INTEGER NOT NULL DEFAULT 0,
        problem TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (note_id, figure_id)
      );
    `,
  },
  {
    version: 47,
    name: "Figures: drawing one again with the learner's words, and a course's words for all its figures",
    sql: `
      -- A drawn figure the learner asked to have drawn again has a row whose redo holds the learner's words ('' when none
      -- were given). The drawing in view stays until the new one is saved; then the row goes. A row with redo NULL is a
      -- figure that has no drawing yet, as before.
      ALTER TABLE figure_work ADD COLUMN redo TEXT;

      -- What the learner wants of every figure in a course, in their own words; the figure writer reads it with each request.
      CREATE TABLE figure_words (
        subject TEXT PRIMARY KEY,
        words TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 48,
    name: "The call log: each answer of a call with its time and problems, and the tool calls that were told no",
    sql: `
      -- JSON, one entry for each answer the model gave in the call, in order: at (ISO 8601 in UTC), chars (the answer's
      -- length), problems (what the checks found; empty when it was accepted) and, for a refused answer that a rewrite
      -- followed, answer (its text; the call's last answer is in output). NULL in rows saved before this column.
      ALTER TABLE model_calls ADD COLUMN tries TEXT;

      -- JSON, one entry for each call of an app tool whose reply told the model no (the tool refused the input, or
      -- failed): at, tool, input and message. NULL in rows saved before this column.
      ALTER TABLE model_calls ADD COLUMN tool_problems TEXT;
    `,
  },
  {
    version: 49,
    name: "Figures of lessons, Review questions and Practice problems",
    sql: `
      -- A figure belongs to a text. A note's key is its id, and its figures are in files beside it. A lesson, a Review question
      -- and a Practice item are kept in this database, so their figures are kept here too, under the keys 'lesson:12',
      -- 'question:40' and 'item:7' (shared/figures.ts). The drawing work's table names a figure by its text's key.
      ALTER TABLE figure_work RENAME COLUMN note_id TO owner;

      -- The text as the figure writer reads it, kept so that a figure can be drawn, or drawn again, without the lesson's,
      -- the question's or the problem's own code: its course (for the course's words on figures), its name, one line that
      -- says what kind of text it is and which part the learner sees only after answering, and the text itself.
      CREATE TABLE figure_texts (
        owner TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        title TEXT NOT NULL,
        about TEXT NOT NULL,
        text TEXT NOT NULL,
        kept_at TEXT NOT NULL
      );

      -- One figure of such a text. request is JSON: shows, notice, details, hidden and, once the learner has asked for
      -- changes, asks. The drawing's columns are NULL until the figure is drawn: tikz is its source, svg the drawing.
      CREATE TABLE text_figures (
        owner TEXT NOT NULL REFERENCES figure_texts (owner),
        figure_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        request TEXT NOT NULL,
        tikz TEXT,
        svg TEXT,
        drawn_by TEXT,
        drawn_effort TEXT,
        drawn_at TEXT,
        PRIMARY KEY (owner, figure_id)
      );
    `,
  },
  {
    version: 50,
    name: "The app's first choice of how a new course is practised",
    sql: `
      -- One call for a course, before its yes, that ticks the ways to practise and adds the sites it is sure of
      -- (practice/suggest.ts). status is working, done or failed; answer is the call's JSON, kept for the log.
      CREATE TABLE practice_suggestions (
        subject_code TEXT PRIMARY KEY REFERENCES subjects(code),
        status TEXT NOT NULL,
        call_id INTEGER,
        answer TEXT,
        started_at TEXT NOT NULL,
        done_at TEXT
      );
    `,
  },
  {
    version: 51,
    name: "Time spent studying, for the lifetime numbers",
    sql: `
      -- How long the learner studied, by study day and by where: seconds while a page of study is in front, the window has
      -- the focus and the learner has acted lately (lifetime.ts). place is review, learn, practice or reading.
      CREATE TABLE time_studied (
        study_day TEXT NOT NULL,
        place TEXT NOT NULL,
        seconds INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (study_day, place)
      );
    `,
  },
  {
    version: 52,
    name: "The course and depth a lesson was written for",
    sql: `
      -- A lesson is written for one course's view of its note: course is that course's code, depth the depth it asks (Reference,
      -- Recognize, Understand or Apply). When a later course needs the note deeper than its finished lesson taught it, Learn offers
      -- a lesson that goes deeper (teach/lessons.ts). Null for a note no plan holds. A lesson kept before now takes the course that
      -- placed its note earliest, the one it was written for then.
      ALTER TABLE lessons ADD COLUMN course TEXT;
      ALTER TABLE lessons ADD COLUMN depth TEXT;
      UPDATE lessons SET
        course = (SELECT pc.subject_code FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code
                  WHERE pc.note_id = lessons.note_id AND pc.status <> 'dropped' ORDER BY pc.position, s.position LIMIT 1),
        depth = (SELECT pc.depth FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code
                 WHERE pc.note_id = lessons.note_id AND pc.status <> 'dropped' ORDER BY pc.position, s.position LIMIT 1);
    `,
  },
  {
    version: 53,
    name: "Time spent doing something, for Stats",
    sql: `
      -- How long the learner spent doing something, by study day: seconds with a lesson open (lesson), a Review quiz under way
      -- (review) or a Practice problem open (practice), while the window has the focus and the learner has acted lately
      -- (lifetime.ts). It takes the place of time_studied, which counted the page in front and is no longer written or read (the
      -- user, 2026-12-15); its rows stay in the record.
      CREATE TABLE activity_time (
        study_day TEXT NOT NULL,
        activity TEXT NOT NULL CHECK (activity IN ('lesson', 'review', 'practice')),
        seconds INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (study_day, activity)
      );
    `,
  },
  {
    version: 54,
    name: "Lessons a model declined to write",
    sql: `
      -- A concept whose lesson the teacher's model declined to write (call outcome "declined", calls/declined.ts), with the
      -- sentence the page showed. Writing ahead skips it, because the same model would decline again; the user's own ask (opening
      -- the lesson, Write lesson) still tries, and a lesson written for the concept takes its row away (teach/lessons.ts).
      CREATE TABLE lesson_declines (
        note_id TEXT PRIMARY KEY,
        declined_at TEXT NOT NULL,
        message TEXT NOT NULL
      );
    `,
  },
  {
    version: 55,
    name: "Time spent reading a note, for Stats",
    sql: `
      -- Reading a written note counts as study time too (the user, 2026-12-16), as the activity 'reading'. SQLite cannot change a
      -- table's CHECK, so the table is made again with the new list and its rows copied over.
      CREATE TABLE activity_time_new (
        study_day TEXT NOT NULL,
        activity TEXT NOT NULL CHECK (activity IN ('lesson', 'review', 'practice', 'reading')),
        seconds INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (study_day, activity)
      );
      INSERT INTO activity_time_new (study_day, activity, seconds) SELECT study_day, activity, seconds FROM activity_time;
      DROP TABLE activity_time;
      ALTER TABLE activity_time_new RENAME TO activity_time;
    `,
  },
  {
    version: 56,
    name: "A model setting of its own for ladder planning",
    sql: `
      -- Planning a section's Practice ladders ran on the Practice planner's setting; it now has a setting of its own
      -- (practice_ladder_planner, calls/jobs.ts). A choice the user made for the Practice planner is copied to it, so ladders are
      -- planned on the model they were planned on before, until the user changes one of the two.
      INSERT OR IGNORE INTO model_settings (job, model, effort, updated_at) SELECT 'practice_ladder_planner', model, effort, updated_at FROM model_settings WHERE job = 'practice_planner';
    `,
  },
  {
    version: 57,
    name: "A final answer's parts, for the app's own answer boxes",
    sql: `
      -- An item may give its final answer in one of the app's own boxes: a number, a list of values, a matrix or a table (the user,
      -- 2026-12-18; shared/answer-record.ts). Its parts are kept as JSON beside the answer's text, which is made from them; NULL for the
      -- plain box of several lines.
      ALTER TABLE practice_work ADD COLUMN final_record TEXT;
    `,
  },
  {
    version: 58,
    name: "Sets of parts for the drawing pad",
    sql: `
      -- The parts of a subject's drawings (a circuit's symbols, a chess board and its pieces), each with its picture and the named points
      -- a wire is joined to, made once when a problem first names its kind of drawing and used by every later problem that names it (the
      -- user, 2026-12-18; shared/part-sets.ts). name_key is the name in lowercase with single spaces; parts is the list of parts as JSON.
      CREATE TABLE part_sets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        parts TEXT NOT NULL,
        made_by TEXT,
        made_effort TEXT,
        made_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 59,
    name: "How a set of parts was drawn, so it can grow",
    sql: `
      -- A kept set grows when a problem needs parts it lacks (the user, 2026-12-19; core/parts/make.ts, growPartSet). The parts added are
      -- drawn the way the set's own were, so the set's loading lines and each part's TikZ are kept, as JSON. NULL for a set kept before.
      ALTER TABLE part_sets ADD COLUMN source TEXT;
    `,
  },
  {
    version: 60,
    name: "The Library each plan was compared with",
    sql: `
      -- Keep the note ids from the planner's index so confirmation can check notes added during or after the call.
      -- NULL means unknown. Only plans still waiting for confirmation need to compare with the whole Library.
      ALTER TABLE course_plans ADD COLUMN library_ids TEXT;
      ALTER TABLE course_more ADD COLUMN library_ids TEXT;
    `,
  },
  {
    version: 61,
    name: "What a class covered, what a split carried over and which course a lesson continues",
    sql: `
      -- Class coverage belongs to each course, even if another course started the note first. The timetable
      -- fills in the other courses when it checks their pace. Marks already keep their own course and time.
      ALTER TABLE plan_concepts ADD COLUMN class_day TEXT;
      UPDATE plan_concepts SET class_day = (SELECT study_day FROM concept_starts cs WHERE cs.note_id = plan_concepts.note_id AND how = 'class')
        WHERE status IN ('done', 'existing') AND subject_code IN (SELECT code FROM subjects WHERE in_class = 1);

      -- A split inherits the older note's knowledge at the time of the split. A start kept solely by
      -- the learner's work also needs a depth once its last mark or class has gone.
      ALTER TABLE concept_starts ADD COLUMN known_depth TEXT;
      ALTER TABLE concept_starts ADD COLUMN known_course TEXT;
      -- For an existing split use the older note's lesson as of the split, falling back
      -- to its original course's depth when there was no recorded lesson.
      UPDATE concept_starts AS cs SET (known_course, known_depth) = (
        SELECT COALESCE(l.course, old.subject_code), COALESCE(l.depth, old.depth)
        FROM plan_concepts split JOIN plan_concepts old ON old.note_id = json_extract(split.entry, '$.splitFrom')
        LEFT JOIN lessons l ON l.note_id = old.note_id AND l.state = 'finished' AND l.finished_at <= cs.started_at AND l.depth IS NOT NULL
        WHERE split.note_id = cs.note_id AND old.status <> 'dropped'
        ORDER BY l.finished_at DESC, old.position LIMIT 1
      ) WHERE how = 'split';

      -- The course being followed can differ from the course a lesson was written for. NULL keeps the
      -- usual course for a lesson opened without one. Keep the starting depth of an untried Deeper lesson
      -- so a new mark can change what the Teacher builds on.
      ALTER TABLE lessons ADD COLUMN opened_from TEXT;
      ALTER TABLE lessons ADD COLUMN deeper_from TEXT;
      UPDATE lessons AS next SET deeper_from = (
        SELECT depth FROM lessons earlier WHERE earlier.note_id = next.note_id
          AND earlier.state = 'finished' AND earlier.finished_at <= next.written_at
        ORDER BY earlier.finished_at DESC LIMIT 1
      ) WHERE state = 'written';
    `,
  },
  {
    version: 62,
    name: "Practice shared by courses that ask for the same skill",
    sql: `
      -- Keep a course's own concept key for goals and capstones. Only a confirmed match follows another entry's
      -- ladder, attempts and upkeep. Related skills keep their own ladder and may use the other's passes for placement.
      -- Existing entries keep all their work and stay independent until the learner confirms a match.
      ALTER TABLE practice_entries ADD COLUMN same_as INTEGER REFERENCES practice_entries (id);
      ALTER TABLE practice_entries ADD COLUMN related_to INTEGER REFERENCES practice_entries (id);
      ALTER TABLE practice_entries ADD COLUMN performance TEXT;
      CREATE INDEX practice_entries_by_progress ON practice_entries (same_as);

      -- Each item already keeps its actual demand and checks. Keep the revision too so a new ladder gets
      -- its own slots, and the height at the time so replay uses the top the learner was working towards.
      -- Earlier items belong to revision zero. Where known, their writer's input supplies the original height.
      ALTER TABLE practice_entries ADD COLUMN ladder_revision INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE practice_items ADD COLUMN ladder_revision INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE practice_items ADD COLUMN ladder_top INTEGER;
      ALTER TABLE practice_word ADD COLUMN ladder_top INTEGER;
      UPDATE practice_items SET ladder_top = json_extract(input, '$.entry.rungCount') WHERE input IS NOT NULL;
    `,
  },
  {
    version: 63,
    name: "Each course keeps its own section for a shared note",
    sql: `
      -- Keep the section on the course's lens. A split inserts lenses in older courses whose approved plans never named
      -- the general note. Learn, the graph, goals, Studied before and Practice all need its place in each course.
      ALTER TABLE plan_concepts ADD COLUMN section TEXT;

      -- Use both the first plan and later approved material. Recommended additions without a section keep NULL.
      WITH approved AS (
        SELECT subject_code, plan FROM course_plans WHERE status = 'approved'
        UNION ALL
        SELECT subject_code, plan FROM course_more WHERE status = 'approved'
      )
      UPDATE plan_concepts AS lens SET section = json_extract(s.value, '$.title')
      FROM approved AS p, json_each(p.plan, '$.sections') AS s, json_each(s.value, '$.concepts') AS c
      WHERE lens.subject_code = p.subject_code AND lens.key = json_extract(c.value, '$.key');

      -- The writing row records which older note was split. Follow that id into each older course so its lens inherits
      -- the section of its own older note, even when the two courses use different keys or section names.
      UPDATE plan_concepts AS lens SET section = older.section
      FROM plan_concepts AS writer JOIN plan_concepts AS older ON older.note_id = json_extract(writer.entry, '$.splitFrom')
      WHERE lens.note_id = writer.note_id AND lens.subject_code = older.subject_code
        AND lens.subject_code <> writer.subject_code AND lens.status = 'existing' AND lens.section IS NULL;
    `,
  },
  {
    version: 64,
    name: "Confirm a plan after checking it against new Library notes",
    sql: `
      -- A comparison started by the learner's yes confirms the plan when it passes the yes's checks.
      -- A comparison asked for without a yes never confirms a plan by itself.
      ALTER TABLE course_refines ADD COLUMN confirm_on_success INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 65,
    name: "Course names for notes in Library search",
    sql: `
      -- A note can gain or lose a course without a change to its file. Keep every holder's
      -- names on the note's one search row, so a query can also match words in the note itself.
      CREATE VIEW note_course_names AS
        SELECT note_id, group_concat(title, char(10)) AS titles,
               group_concat((SELECT group_concat(value, char(10)) FROM json_each(entry, '$.terms')), char(10)) AS terms
        FROM plan_concepts WHERE status <> 'dropped' GROUP BY note_id;

      CREATE VIRTUAL TABLE note_search_next USING fts5(
        id UNINDEXED, subject UNINDEXED, title, terms, body, course_titles, course_terms,
        tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
      );
      INSERT INTO note_search_next
        SELECT n.id, n.subject, n.title, n.terms, n.body, c.titles, c.terms
        FROM note_search n LEFT JOIN note_course_names c ON c.note_id = n.id;
      DROP TABLE note_search;
      ALTER TABLE note_search_next RENAME TO note_search;

      CREATE TRIGGER note_names_added AFTER INSERT ON plan_concepts BEGIN
        UPDATE note_search SET (course_titles, course_terms) =
          (SELECT titles, terms FROM note_course_names WHERE note_id = NEW.note_id) WHERE id = NEW.note_id;
      END;
      CREATE TRIGGER note_names_changed AFTER UPDATE OF title, entry, status, note_id ON plan_concepts
      WHEN OLD.title <> NEW.title OR OLD.entry <> NEW.entry OR OLD.note_id <> NEW.note_id
        OR (OLD.status = 'dropped') <> (NEW.status = 'dropped') BEGIN
        UPDATE note_search SET (course_titles, course_terms) =
          (SELECT titles, terms FROM note_course_names WHERE note_id = note_search.id) WHERE id IN (OLD.note_id, NEW.note_id);
      END;
      CREATE TRIGGER note_names_removed AFTER DELETE ON plan_concepts BEGIN
        UPDATE note_search SET (course_titles, course_terms) =
          (SELECT titles, terms FROM note_course_names WHERE note_id = OLD.note_id) WHERE id = OLD.note_id;
      END;
    `,
  },
  {
    version: 66,
    name: "The kind of drawing a set of parts serves",
    sql: `
      -- A name such as Graph can cover quite different drawings, so a set is found by its name and the kind of
      -- drawing it serves. An existing set's kind is its name (the user, 2026-12-20): no guessing from its parts.
      ALTER TABLE part_sets ADD COLUMN kind TEXT NOT NULL DEFAULT '';
      UPDATE part_sets SET kind = name_key;
    `,
  },
  {
    version: 67,
    name: "Claims behind lessons and Review questions, and Practice upkeep after a contest",
    sql: `
      -- Record each note's revision and the fingerprints of the claims used (JSON)
      -- so a correction replaces only waiting work that depends on it.
      -- The notes store can fill these for existing waiting work once it has the note files.
      ALTER TABLE lessons ADD COLUMN note_uses TEXT;
      ALTER TABLE review_questions ADD COLUMN note_uses TEXT;

      -- A contest can change the rating or which result counts for upkeep that day.
      -- Keep its rating and prior memory beside the original for the personal fit.
      -- NULL uses the original and {} means no move.
      ALTER TABLE practice_attempts ADD COLUMN replayed_move TEXT;
    `,
  },
  {
    version: 68,
    name: "Library skills, course targets and Library problems",
    sql: `
      -- A skill owns the work. Each course supplies its own placement and the last
      -- rung it needs passed. A null target waits for the first ladder.
      CREATE TABLE practice_holds (
        subject_code TEXT NOT NULL,
        key TEXT NOT NULL,
        entry_id INTEGER NOT NULL REFERENCES practice_entries(id),
        section TEXT,
        position REAL NOT NULL,
        target INTEGER CHECK (target > 0),
        PRIMARY KEY (subject_code, key)
      );
      CREATE INDEX practice_holds_by_skill ON practice_holds(entry_id);
      ALTER TABLE practice_entries RENAME COLUMN performance TO task;
      ALTER TABLE practice_entries ADD COLUMN climb_after INTEGER NOT NULL DEFAULT 0;
      INSERT INTO practice_holds
        SELECT subject_code, key, COALESCE(same_as, id), section, position,
          (SELECT MAX(number) FROM practice_rungs WHERE entry_id = COALESCE(e.same_as, e.id))
        FROM practice_entries e WHERE kind = 'skill' ORDER BY same_as IS NOT NULL, id;

      CREATE VIEW practice_inactive AS
        SELECT code AS subject_code FROM subjects WHERE priority = 'off'
        UNION SELECT subject_code FROM course_plans WHERE status IN ('paused','dropped')
        UNION SELECT subject_code FROM practice_offers_dismissed;
      CREATE VIEW practice_placements AS
        SELECT h.*, h.rowid AS held,
          (h.subject_code NOT IN (SELECT subject_code FROM practice_inactive)
          AND NOT EXISTS (SELECT 1 FROM plan_concepts c WHERE c.subject_code = h.subject_code AND c.key = h.key AND c.status = 'dropped')) AS active
        FROM practice_holds h;
      CREATE VIEW practice_tops AS
        SELECT entry_id, MAX(active) AS active, MAX(CASE WHEN active THEN target END) AS top FROM practice_placements GROUP BY entry_id;

      -- One read per saved file, with a separate tick in each course. Problems
      -- keep their source permissions and the skills and other notes they need.
      CREATE TABLE practice_files (
        subject_code TEXT NOT NULL,
        source_id INTEGER NOT NULL REFERENCES practice_sources(id) ON DELETE CASCADE,
        ticked INTEGER NOT NULL,
        PRIMARY KEY(subject_code, source_id)
      );
      CREATE TABLE practice_problem_sources (
        problem_id INTEGER NOT NULL REFERENCES practice_bank(id),
        source_id INTEGER NOT NULL REFERENCES practice_sources(id) ON DELETE CASCADE,
        PRIMARY KEY(problem_id, source_id)
      );
      CREATE TABLE practice_problem_skills (
        problem_id INTEGER NOT NULL REFERENCES practice_bank(id),
        entry_id INTEGER NOT NULL REFERENCES practice_entries(id),
        PRIMARY KEY(problem_id, entry_id)
      );
      CREATE TABLE practice_problem_notes (
        problem_id INTEGER NOT NULL REFERENCES practice_bank(id),
        note_id TEXT NOT NULL,
        PRIMARY KEY(problem_id, note_id)
      );
      ALTER TABLE practice_sources ADD COLUMN site TEXT;
      CREATE INDEX practice_sources_by_site ON practice_sources(site);
      CREATE VIEW practice_available_problems AS
        SELECT p.problem_id, f.subject_code FROM practice_problem_sources p
          JOIN practice_files f ON f.source_id = p.source_id WHERE f.ticked
        UNION ALL
        SELECT p.problem_id, offered.subject_code FROM practice_problem_sources p
          JOIN practice_sources s ON s.id = p.source_id
          JOIN practice_sources offered ON offered.site = s.site
          WHERE offered.ticked AND offered.broken_reason IS NULL;
      ALTER TABLE practice_bank ADD COLUMN address TEXT;
      ALTER TABLE practice_items ADD COLUMN problem_id INTEGER REFERENCES practice_bank(id);
      CREATE INDEX practice_items_by_problem ON practice_items(problem_id);
    `,
    convert: migratePractice,
  },
  {
    version: 69,
    name: "Separate time for re-teaches and conversations in Stats",
    sql: `
      -- SQLite needs a new table to extend the CHECK. Keep every day's totals under their recorded activities
      -- (the user, 2026-12-20). There is no way to split a recorded total into the parts of a sitting.
      CREATE TABLE activity_time_new (
        study_day TEXT NOT NULL,
        activity TEXT NOT NULL CHECK (activity IN ('lesson', 'review', 'reteach', 'conversation', 'practice', 'reading')),
        seconds INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (study_day, activity)
      );
      INSERT INTO activity_time_new (study_day, activity, seconds) SELECT study_day, activity, seconds FROM activity_time;
      DROP TABLE activity_time;
      ALTER TABLE activity_time_new RENAME TO activity_time;
    `,
  },
  {
    version: 70,
    name: "Review by course and extra questions",
    sql: `
      ALTER TABLE review_sessions ADD COLUMN course_code TEXT;
      ALTER TABLE review_sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'planned' CHECK (kind IN ('planned', 'extra', 'earlier'));
      ALTER TABLE review_sessions ADD COLUMN earlier_answers TEXT;
      ALTER TABLE review_answers ADD COLUMN extra INTEGER NOT NULL DEFAULT 0 CHECK (extra IN (0, 1));
    `,
  },
  {
    version: 71,
    name: "What a Practice problem needs, practises and can be solved with",
    sql: `
      ALTER TABLE practice_bank ADD COLUMN beyond TEXT;
      ALTER TABLE practice_problem_notes ADD COLUMN needed INTEGER NOT NULL DEFAULT 1 CHECK (needed IN (0, 1));
      ALTER TABLE practice_problem_notes ADD COLUMN practised INTEGER NOT NULL DEFAULT 1 CHECK (practised IN (0, 1));
      ALTER TABLE practice_problem_notes ADD COLUMN other_way INTEGER NOT NULL DEFAULT 0 CHECK (other_way IN (0, 1) AND NOT (needed AND other_way));

      -- Plans awaiting approval still hold their bank in JSON. Approved plans can also be refined. json() marks what the inner query gives as
      -- JSON: newer versions of SQLite, the app's own among them, would store it as a text without it.
      UPDATE practice_plans SET plan = json_set(plan, '$.bank', json((
        SELECT json_group_array(json_set(json_remove(p.value, '$.skills'),
          '$.needs', p.value -> 'skills', '$.practises', p.value -> 'skills',
          '$.otherWays', json_array(), '$.beyond', NULL) ORDER BY p.key)
        FROM json_each(plan, '$.bank') p
      ))) WHERE json_array_length(plan, '$.bank') > 0;
    `,
  },
  {
    version: 72,
    name: "Materials: the learner's word on what a whole book is for",
    sql: `
      -- role is the learner's word on one point of a file's uses: it sets what the course covers ('teach'), or it is extra reading
      -- that only fills gaps ('gaps'). The form that makes a course asks it of a whole book given beside other files, and the user's
      -- own choice of uses on Materials sets it to match. Null while the learner has not said. The file's other uses (problems,
      -- solutions and so on) are still the planner's to say, and no sorting changes the role (src/core/materials/sort.ts).
      ALTER TABLE materials ADD COLUMN role TEXT CHECK (role IN ('teach', 'gaps'));
    `,
  },
  {
    version: 73,
    name: "What the user wants from each course",
    sql: `
      -- The user's own words on what they want from the course (the user, 2026-12-22), asked when a course is made. Its planners follow
      -- them before its goals. Empty for a course made before the app asked: its planners then read every goal, as they did.
      ALTER TABLE subjects ADD COLUMN purpose TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 74,
    name: "Goals are practice schedules",
    sql: `
      -- What the user prepares for is a practice schedule (the user, 2026-12-23): the row in goals says what it is for, its day, its level and
      -- what it covers, and its row here holds the plan. A schedule is made in two parts, so a row now starts before there is a plan:
      -- state 'waiting' while a course of it has no confirmed plan, 'reading' while its description is read into ticks, 'look' while the
      -- ticks wait for the user. covers_read is what that read said beside the ticks, as JSON. sheet is the course file that says what
      -- the exam covers, when the user picked one, as JSON (its course and its id).
      ALTER TABLE practice_schedules ADD COLUMN covers_read TEXT;
      ALTER TABLE practice_schedules ADD COLUMN sheet TEXT;
    `,
    convert: goalsToSchedules,
  },
  {
    version: 75,
    name: "Background: three short texts",
    sql: `
      -- What the user says about themselves is a page of three boxes (the user, 2026-12-23). about_me holds what they know already, as it did.
      -- style is how they like things explained, and toward is what they are working toward beyond any one course.
      ALTER TABLE learner ADD COLUMN style TEXT NOT NULL DEFAULT '';
      ALTER TABLE learner ADD COLUMN toward TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 76,
    name: "Written notes: what extra reading adds to them",
    sql: `
      -- What a course's extra reading adds to a note that is written (the user, 2026-12-23): found by the planner that read the files,
      -- written by the note writer with no yes, and taken out or left out when the user says so (src/core/librarian/note-additions.ts).
      CREATE TABLE note_additions (
        id           INTEGER PRIMARY KEY,
        subject_code TEXT NOT NULL REFERENCES subjects(code),
        note_id      TEXT NOT NULL,
        adds         TEXT NOT NULL,            -- what the passages have that the note does not, in a sentence to the user
        passages     TEXT NOT NULL,            -- JSON: the passages of the extra reading
        status       TEXT NOT NULL,            -- waiting, writing, done, nothing (the note says it already), failed or struck (the user took it out)
        change       TEXT,                     -- JSON: what was put into the note, so that it can be taken out and put back; null until it is written
        problem      TEXT,                     -- plain words: why it failed
        attempts     INTEGER NOT NULL DEFAULT 0,
        seen         INTEGER NOT NULL DEFAULT 0, -- 1 once the list has been on the user's screen with it written
        updated_at   TEXT NOT NULL             -- real time, ISO 8601 in UTC
      );
      CREATE INDEX note_additions_by_subject ON note_additions (subject_code);
    `,
  },
  {
    version: 77,
    name: "A concept's depth can change after the yes",
    sql: `
      -- Practice holds a skill for a course only while the course takes the concept to Apply. One that is lowered rests, with its ladder and
      -- everything done on it, as a skill of a course that is switched off does, and is back as it was when the depth is Apply again.
      DROP VIEW practice_tops;
      DROP VIEW practice_placements;
      CREATE VIEW practice_placements AS
        SELECT h.*, h.rowid AS held,
          (h.subject_code NOT IN (SELECT subject_code FROM practice_inactive)
          AND NOT EXISTS (SELECT 1 FROM plan_concepts c WHERE c.subject_code = h.subject_code AND c.key = h.key AND (c.status = 'dropped' OR c.depth <> 'Apply'))) AS active
        FROM practice_holds h;
      CREATE VIEW practice_tops AS
        SELECT entry_id, MAX(active) AS active, MAX(CASE WHEN active THEN target END) AS top FROM practice_placements GROUP BY entry_id;

      -- A course's depths gone over again from what the user wants from it now: one row a course, the latest. Nothing changes until the user
      -- has taken the depths they want.
      CREATE TABLE depth_reviews (
        subject_code TEXT PRIMARY KEY REFERENCES subjects(code),
        status       TEXT NOT NULL,            -- queued, running, ready or failed; the row goes when the user has settled it
        reading      TEXT,                     -- how the planner read the user's words, to the user
        depths       TEXT,                     -- JSON: the depth and the reason it gives each concept, by the concept's key
        note         TEXT,                     -- plain words: why it failed
        call_id      INTEGER,
        requested_at TEXT NOT NULL,            -- real time, ISO 8601 in UTC
        finished_at  TEXT
      );
    `,
  },
  {
    version: 78,
    name: "A Practice plan's problems are a list again",
    sql: `
      -- Version 71 left the bank of a plan as a text that holds the list, in the SQLite the app comes with (see there).
      UPDATE practice_plans SET plan = json_set(plan, '$.bank', json(json_extract(plan, '$.bank')))
      WHERE json_type(plan, '$.bank') = 'text' AND json_valid(json_extract(plan, '$.bank'));
    `,
  },
  {
    version: 79,
    name: "The files are sorted by the newest Opus",
    sql: `
      -- The sorter now goes by its own judgement and reads further into the files, on the newest Opus at extra-high effort (the user,
      -- 2026-12-24; calls/jobs.ts). A choice of Opus 5.5 made for the sorter before gives way to that default. Any other choice stays.
      DELETE FROM model_settings WHERE job = 'file_sorter' AND model = 'claude-opus-5-5';
    `,
  },
  {
    version: 80,
    name: "Lessons asked for together",
    sql: `
      -- "Write all" on a section or a chapter (the user, 2026-12-28; teach/lesson-asks.ts): the lessons still to be written, in the
      -- order of their ids. notes: the notes the press put in the queue for this lesson, as a list of {subject, key}, so that
      -- giving it up can take them out again. problem: why the lesson could not be written; it then waits for the user's press.
      CREATE TABLE lesson_asks (
        id INTEGER PRIMARY KEY,
        note_id TEXT NOT NULL UNIQUE,
        asked_at TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '[]',
        problem TEXT
      );
    `,
  },
];

/**
 * The goals from before: one with a day, an exam or an interview gets a schedule, whose skills wait for the user's look. Any other one only
 * said what the user wants from its courses, so its words go to those courses (after the user's own words there) and it is set aside as done.
 * A course with no words of its own was planned from its goals, so it takes the words of all of them.
 */
function goalsToSchedules(db: DatabaseSync): void {
  const goals = db.prepare("SELECT id, name, description, due_date, kind FROM goals WHERE done_at IS NULL ORDER BY position, id").all() as { id: number; name: string; description: string; due_date: string | null; kind: string }[];
  const colors = ["blue", "purple", "teal", "orange", "pink", "gold"];
  const now = new Date().toISOString();
  // A course whose plan has no yes yet has no skills to look at: its schedule waits for that.
  const waits = db.prepare("SELECT 1 FROM goal_subjects l LEFT JOIN course_plans p ON p.subject_code = l.subject_code WHERE l.goal_id = ? AND COALESCE(p.status, '') <> 'approved' LIMIT 1");
  const wordless = new Set((db.prepare("SELECT code FROM subjects WHERE trim(purpose) = ''").all() as { code: string }[]).map((s) => s.code));
  let made = 0;
  for (const g of goals) {
    const words = g.description.trim() === "" ? g.name.trim() : `${g.name.trim()}: ${g.description.trim()}`;
    const scheduled = g.due_date !== null || g.kind !== "other";
    const courses = db.prepare("SELECT s.code, s.purpose FROM goal_subjects l JOIN subjects s ON s.code = l.subject_code WHERE l.goal_id = ?").all(g.id) as { code: string; purpose: string }[];
    for (const c of courses) {
      if ((scheduled && !wordless.has(c.code)) || c.purpose.includes(words)) continue;
      db.prepare("UPDATE subjects SET purpose = ? WHERE code = ?").run([c.purpose.trim(), words].filter((x) => x !== "").join("\n"), c.code);
    }
    if (scheduled) {
      const added = db.prepare("INSERT OR IGNORE INTO practice_schedules (goal_id, state, shown, made_at, color) VALUES (?, ?, 0, ?, ?)").run(g.id, waits.get(g.id) === undefined ? "look" : "waiting", now, colors[made % colors.length] as string);
      made += Number(added.changes);
      continue;
    }
    db.prepare("UPDATE goals SET done_at = ? WHERE id = ?").run(now, g.id);
  }
}
