# Otto's Library

A Windows desktop study app for one person: you name a subject and say what you want from it, and it plans the course, writes the notes and lessons with Claude, and schedules your reviews and practice from a model of memory.

You give it a subject, such as "System design", and any course material you already have: HTML, Markdown, text, PDF, Word (.docx), Excel (.xlsx) or PowerPoint (.pptx) files, or a zip or folder of them. The app plans the course as a list of concepts and shows the plan for your yes. It then writes a note for each concept, with numbered sources, and a lesson with questions. From your answers it works out each day which concepts to review and which problems to practise. You spend your study time recalling and solving, instead of making flashcards and choosing problems yourself.

Windows 11 (x64) · needs Git and a claude.ai plan that includes Claude Code · one person, one computer · v0.53.0, experimental

[Install](#install) · [Build it from source](#build-it-from-source) · [Your data](#your-data) · [Limits](#limits) · [Report a problem](#report-a-problem)

**The Library: your courses, beside a graph of their notes shaded by course section.** The notes shown are made-up examples.

![The Library page: three courses, Coding, System design and Data science, each with the number of its written notes in brackets, beside a graph of the notes of all three](docs/images/library-graph.png)

**A lesson in Learn: an outline on the left, the lesson in the middle, and its progress on the right.**

![A lesson on binary search, with a figure of a sorted array, a definition box, a key idea box and source numbers after the sentences](docs/images/lesson.png)

## What it does
- **Library:** your courses beside a graph of their notes. A course opens to its contents, drawn as a table of contents (chapters, their sections, each section's notes), and to what waits for your yes. A course's **Materials** page lists the files you gave it, with what the app uses each one for (to teach from, as extra reading, for its problems or their solutions, or for facts about the course); you can change a file's uses there. It also lists what your extra reading added to notes that were already written; you can take any of it out again. Under **What you want from it** in a course's menu you can change what you want from the course at any time, and **Save and go over the depths again** then lists the concepts that should go deeper or less deep, for your yes. A course's **Timetable** page lists the topics your class teaches and its exams, read from the syllabus or schedule you gave; you can correct any row, and each exam is offered, one after the other, as a practice schedule with its date and what it covers. In a course learned in class, a topic's notes start once your class has covered the topic: **Covered through here** says where the class really is, and **Start now** starts a topic sooner. A file dropped anywhere on the window is given to a course. Every note is a point in the graph, linked to the notes it needs and leads to. A course you pick shows its own notes alone in the graph, with **All courses** one click away, and a note that several courses hold carries a small mark and is shaded in the colours of its courses. A note pressed in the list is marked in the graph, and a note pressed in the graph is marked in the list. A note opens across the page or in a window of its own, and keyword search shows where a note sits. On a note's page, **Previous Note** and **Next Note** step through its course in order, an outline lists the note's parts, and **Studied before?** marks its concept as already known. A number after a sentence names the source that backs it. A sentence with no number is the note writer's own words. A note may hold figures: the note writer says where one helps, a second model draws it as TikZ code, and the app compiles that code in a sealed Docker container. A lesson, a Review question and a Practice problem may hold figures the same way.
- **Notifications:** what waits for you (a plan to confirm, a schedule to look over) and what went wrong (a file that could not be read), each with the button that opens it and, where the app can, the button that tries it again. The bell in the side bar carries their number.
- **Learn:** lessons that follow the course plan, two written ahead, with questions inside the lesson. **Write all** has every remaining lesson of a section or a chapter written, with the notes they need. A course learned in class has none written ahead: your class teaches it, and you press Write lesson on a concept when you want one. A section you mark as studied before gets no lessons: its concepts go straight to Review and Practice.
- **Review:** short quizzes on the concepts that are due, in pick-an-answer formats (one answer, select all, match, order). Review opens on a page about the day: the questions left, about how long they take, and a card for each course, so you start one mixed quiz of every course or one course's questions. After the quiz you mark what was unclear, and a conversation or a short re-teach follows. A course's quiz ends on a page with how many answers were right and the questions left. Due days come from FSRS, a model of how fast you forget each concept.
- **Practice:** problems for each skill, from easy to hard, one step at a time. A skill's problems start once you finish its lesson, or, in a course learned in class, once its note is written (with your class's timetable: once the class has covered the skill's topic). A problem that needs an idea you have not learned yet waits or is replaced by one that does without it. You answer in the app, or on an outside site such as LeetCode and then report back. A box under the problem, **How to answer**, says what to hand in and in what form. In the app, code goes in a code box, and a written answer can be typed, written and drawn on the app's pad (with a pen or the mouse, and with typed words, boxes, ovals, lines, arrows and axes; an arrow drawn from one box to another stays joined to both when either moves), or uploaded as photos, screenshots or files (PDF, Excel, PowerPoint, CSV or text) of work done elsewhere; the judge reads a workbook's formulas as well as its numbers. Under the text box, **Symbols** finds a symbol by its name or LaTeX command, **Formula** (also Alt+=) builds a formula as it is drawn, with an on-screen maths keyboard and a menu of matrices, sums, integrals and accents, and puts it in as LaTeX between `$` signs, **Table** makes a table of cells (cells copied from Excel paste straight in, and copy back out to Excel or Word), and **Preview** shows your work with its formulas and tables drawn. A judge reads your answer and decides whether you move up. A skill that several courses practise, such as tracing a search by hand, has one set of steps and one upkeep schedule, and each course needs it up to its own step; a problem done in one course is not given again in another. A problem with one final answer takes it in its own box: the judge counts it right when it is the key's answer written another way (50% for 0.5) or, where the problem says it has several right answers, another of them, and counts it wrong when it is not sure. For an exam, an interview or another day you name, a practice schedule sets out which skills to practise on which days, and up to which step. You describe what you prepare for, look over the skills the app ticks from your words, and the order is planned after that; until its day, Review aims for you to remember more of what the schedule holds. Each schedule has a card in the Practice page's title row, with a bar for today's practice; the arrows beside the cards pick the schedule shown on the lists, and its next skill glows in the schedule's colour.
- **Background:** three boxes about you: what you already know, how you like things explained, and what you are working toward. Every course plan, note, lesson, question and problem is written with the first two in mind; the third only picks the setting of some examples and problems.
- **Stats:** numbers about all your studying since your library began. A calendar shows your study time day by day, for all activity, for Learn, Review, Practice or the Library alone, or for conversations or re-teaches, each day shaded against your average study day, beside your streaks, that average and six times: in lessons, answering Review questions, working on Practice problems, reading notes, in conversations and in re-teaches. Each counts only while its own thing is on screen. Review shows how often you recall a note on later days, beside what the memory model expected. Two pie charts sort your notes by how Review stands with them and by depth. There are counts of lessons, Review answers, Practice problems, notes and their words, and the model calls made, with their tokens, by model and by job. Study time is counted from version 0.26.0, time reading notes from version 0.30.0, and conversations and re-teaches on their own from version 0.46.0; the other numbers are worked out from the study record, so they include what came before.
- **Find on a page:** Ctrl+F works on every page, in settings windows and in a note's own window. It marks every match, opens collapsed sections while you search, and finds `ax=b` in a formula as well as in a sentence.
- **Theme:** light or dark (**Same as Windows** follows the Windows setting), at one of three sizes that scale the whole app.

## Install
1. Open the [latest release](https://github.com/Cleo8731/ottos-library/releases/latest) and download `OttosLibrary-Setup-0.53.0.exe` from its **Assets**.
2. Open the downloaded file. Windows SmartScreen shows **Windows protected your PC**, because the installer is not code-signed. Select **More info**, then **Run anyway**.
3. The installer asks no questions. When it finishes, the app opens on its first run (below).

The installer installs the app for your Windows user only, with no administrator prompt. It adds a Start menu shortcut and a desktop shortcut.

The app looks for a newer version when it opens and every 15 minutes while it is open; a look downloads nothing. With **Update automatically** on (**Settings > Installation**, on at first), it takes a backup and installs a newer version when it opens; it never installs one while you study. A newer version found while the app is open shows an **Update** button at the top right of the window, whose **Update now** downloads, backs up and installs it. Versions before 0.1.8 cannot update themselves, so install 0.1.8 by hand.

## Build it from source
You need Windows 11 (x64), Node.js 24 or newer, and Git.

```powershell
git clone https://github.com/Cleo8731/ottos-library.git
```

```powershell
cd ottos-library
```

```powershell
npm install
```

```powershell
npm run dist
```

`npm run dist` writes the installer to `dist\OttosLibrary-Setup-0.53.0.exe` and an unpacked copy of the app to `dist\win-unpacked`. It publishes nothing.

## The first run
1. The app checks for Git. If Git is missing, it shows **Install Git**, which installs Git for Windows through `winget`, Windows' own package manager.
2. You write a few lines about yourself (what you already know, how you like things explained, what you are working toward; all optional), how many minutes a day you can give Review if you want to set that now, and your first course.
3. For each course you choose how it is made:
   - **Taught:** the app plans and teaches it, from the web and any files you give it.
   - **Taught from your material:** the course is made from pages you gathered, such as a book, and the app teaches it with lessons.
   - **Learned in class:** the course is made from your class's pages, such as lecture slides, and your class teaches it. There are no lessons unless you ask, and each idea goes to Review and Practice as soon as its note is written.

   Then you say what you want from the course, which its plan follows first, and can add the exams or interviews to prepare for. Each becomes a practice schedule once the course is planned.

   When you give a course made from your pages a whole textbook (250,000 characters or more) beside other files, you choose what the book is for: **Teach from it** (it sets what the course covers) or **Extra reading** (it only adds to what your other files teach, also to notes that are already written).
4. If the course has files, the app first sorts them by what each is used for and shows you the list. You can change the use of any file before you press **Plan this course**. The app then plans the course and shows the plan for your yes. The plan's **Practice** tab sets how the course is practised, or switches Practice off. Notes and lessons are written after the yes, and the Practice plan comes back for a yes of its own.

The first run also asks for your default provider: **Claude**, **ChatGPT** or **Gemini**. Every job starts on that provider's models, and **Models by job** lets you choose the model of one job.

If Claude is not signed in, the first run and the Notifications page show **Sign in to Claude**. It opens claude.ai in your browser.

## Your data
- **Study folder:** `%USERPROFILE%\Otto's Library`. It holds your notes as Markdown files in a Git repository, your sources, and a SQLite database of your answers and schedule.
- **Backups:** `%USERPROFILE%\Otto's Library Backups`. The app keeps every backup from the last 2 days, then one a day for 30 days, then one a month.
- **Settings for this computer:** `%APPDATA%\ottos-library`. A Deepgram key is stored encrypted by Windows.
- **Moving your record:** **Settings > Study record** saves the whole study record as one zip, and opens such a zip on another computer. The zip carries your stats with it.
- **Uninstalling** keeps the study folder, the backups and the settings.

What leaves your computer:
- **Anthropic (Claude):** your notes, material and answers, sent through Claude Code on your own claude.ai sign-in, so that Claude can write and judge. Claude may search the web.
- **OpenAI (Codex):** the same kind of content, only for jobs set to a ChatGPT model under **Settings > LLM**, sent through the Codex command-line tool on your ChatGPT sign-in.
- **Google (Antigravity):** the same kind of content, only for jobs set to a Gemini model, sent through the Antigravity command-line tool (`agy`) on your Google sign-in.
- **Deepgram:** your voice, only while you use the microphone.
- **Docker Hub and Debian's package servers:** a download of a checking container, or of the drawing tools for your notes' figures, each only after you say yes to it. Nothing of yours is sent.
- **GitHub:** a look at this repository's latest release, when the app opens and every 15 minutes, and the download of a newer installer. Nothing of yours is sent.

## Limits
- Tested on Windows 11 (x64) only. There is no macOS or Linux build.
- The installer is not code-signed, so Windows SmartScreen warns before it runs. Signing needs a paid certificate.
- The model work counts against the usage limits of your Claude, ChatGPT or Google plan. The app starts no work of its own on a plan past 90% of its 5-hour window or 97% of a weekly window. What you press still runs, and **Resume now** lets the held work go on until the window resets.
- A job set to a ChatGPT model needs the Codex command-line tool, signed in with `codex login`. A job set to a Gemini model needs the Antigravity command-line tool, signed in with `agy login`. The app installs neither.
- Running code in Practice needs Docker Desktop. **Settings > Checking code** can install it through `winget`, and the app starts it when it is needed. Without it, **Run** and **Submit** in the code box are off.
- Figures need Docker Desktop and the drawing tools, a download of 200 MB that takes 971 MB in Docker's store. The Library asks for your yes before it downloads them. Until they are there, a note shows **This figure is not drawn yet.** where a figure goes, and lessons, Review questions and Practice problems are written without figures of their own.
- The microphone needs your own Deepgram key, entered under **Settings > Microphone**.
- Explore, shown in the side bar, is not built yet.
- Each computer keeps its own study record. Nothing syncs between computers.

## Report a problem
Open an issue at https://github.com/Cleo8731/ottos-library/issues. Leave your notes out of a report: they may hold your own material.

To test a change, run the type check and the tests. No CI runs them.

```powershell
npm run typecheck
```

```powershell
npm test
```

## License
This repository has no license yet. Until one is added, the usual copyright rules apply: you may read the code, but not copy or reuse it.
