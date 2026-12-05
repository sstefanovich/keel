# Keel

**A markdown life organizer for Windows.** Daily logs, tasks, meeting notes, reminders, hours worked
and loose notes, all kept as plain `.md` files in one folder you own (the **Hold**). Keel adds the
views on top: today's agenda, a weekly timesheet, client status reports, sticky-note Flags, and a
quick-capture box you can open from anywhere in Windows.

There's no account, no server and no sync service. Open the same files in VS Code, Obsidian or Notepad
whenever you like; Keel picks up the changes.

![Today's log: tasks with project and due-date chips, the day's work grouped by project, flags, and the morning briefing](docs/screenshots/today.png)

## Highlights

- **A log for every day.** Tasks, the work you did per project, and a running log. Unfinished tasks
  roll over to the next day on their own, and (if you turn it on) so do yesterday's projects and hours.
- **Plain text you can type fast.** `- [ ] Update the ADR @due(2026-11-03) @portal-rebuild` is a task with a
  due date, filed under a project. Tokens show as chips while you're not editing the line.
- **Hours without the busywork.** One line per project per day (`- 4h @portal-rebuild`) with what you
  did underneath. The Timesheet turns that into a week grid you can copy into your time system.
- **Client status reports.** Dispatch builds a weekly update from your logs, meetings and tasks.
- **Quick capture.** Ctrl+Alt+K anywhere in Windows: log hours, add a task, set a reminder, hoist a flag.
- **Waypoints.** Your bookmarks from Edge, Chrome and Brave in one place, tagged, in collections and tied to projects.
- **Work and personal modes.** A separate personal space with its own logs, reminders and scratchpad, plus shopping lists, recipes and books.
- **Claude built in.** A chat sidebar that works in your Hold, and a Timesheet button that has Claude
  fill your timecard or draft a status report.
- **Light and dark themes**, tabs, a command list (Ctrl+Shift+P), full-text search, and file history
  you can restore from.

## A tour

### Today

Each day's log has three sections: **Tasks**, **Work** and **Log**. Under **Work**, every project
you touched gets one line with the day's total and an indented list of what you did. Type `@` anywhere
to pick a project. Press Enter at the end of a project line and the next line starts indented under it.

Unfinished tasks move to the new day by themselves. Turn on **Settings › Timesheet › Start each new
day's log with the previous day's projects and hours** and Work starts with the last working day's
lines too (`- 6h @portal-rebuild`, without what you did), ready to adjust. A day's log that already
exists before its day (from browsing ahead, or a task captured for tomorrow) gets them the first time
you open it on the day, as long as its Work section is still empty.

The strip above the log sums up the day: hours, open and overdue tasks, the next reminder and who you're
waiting on. On the right, the morning **briefing** lists what's due, what carried over and who you've
been waiting on for a while. Below it, **This week** shows hours per day and per project against your
target, with a menu to add a project to today. Dark mode follows Windows or can be set by hand:

![Today's log in dark mode](docs/screenshots/today-dark.png)

### Agenda

Everything that's overdue, due today or coming up in the next two weeks, across every file in the
Hold, next to today's reminders and the Flags you've hoisted.

![The Agenda: today's tasks with project chips, reminders, upcoming items and Flags](docs/screenshots/agenda.png)

### Timesheet

Your week as projects × days. Click a number to copy it, or copy a row or the whole grid. Below it,
each project gets a day-by-day list of what you did, ready to paste into a time-tracking system's
notes field. Ticked tasks that belong to a project count as that day's work too. A bar above the grid
says whether the week is ready to submit, or lists the days with missing or short hours.

The **Claude** menu hands the week to Claude: **Fill timecard** opens your timecard site in a browser and
enters the hours, then stops for you to review and submit. **Draft status report** writes the week's
report from your logs for you to edit.

![The weekly timesheet: hours per project per day, with daily task reports below](docs/screenshots/timesheet.png)

### Charts

Every client and project has a **Chart**: a reference page built from the bullets in its file. Links get
an open button, values and code blocks get a copy button, and Azure resource groups get a link to the
portal. Notes and meetings tied to the project are listed at the top.

![A project Chart: notes, links, environments and copyable snippets](docs/screenshots/chart.png)

### Notes and meetings

Notes are markdown with live preview: headings, checkboxes, `[[wiki links]]` and Mermaid diagrams render
in place, and turn back into plain text when the cursor is on them. Meeting notes start from a template
with agenda, notes and action items, and can be created from a calendar event.

![A note with a rendered Mermaid diagram](docs/screenshots/note.png)

### Dispatch

A client status update for any week: hours by project, what you completed, meetings held, work in
progress, what you're waiting on and what's due next. Copy it for an email, or save it as a note.

![Dispatch: a generated weekly status report for one client](docs/screenshots/dispatch.png)

### Quick capture

Press **Ctrl+Alt+K** anywhere in Windows (or Ctrl+K inside Keel). Keel shows where the line will go
before you press Enter.

![Quick capture showing a work entry being added to today's log](docs/screenshots/capture.png)

| Type | What happens |
|---|---|
| `6h @portal-rebuild` | Sets today's hours for that project |
| `@portal-rebuild fixed the login bug` | Adds an item under that project in today's Work |
| `todo buy printer ink` | Adds a task to today's log |
| `remind me 3pm call the bank` | Adds a reminder (also `tomorrow 9am …`) |
| `wait Jordan: firewall rules` | Adds an item to **Waiting on** |
| `flag renew the TLS cert` | Hoists a Flag |
| `bm https://… #azure @portal-rebuild a note` | Keeps the link in **Waypoints** (Inbox) |
| anything else | A timestamped line in today's log |

### Waiting on

Anything you're waiting on someone for, grouped by person, with how long it's been. Write
`@waiting(Jordan)` on a task, or end it with the person's name: `- [ ] Load test results @Sam`.

![Waiting on: items grouped by person with their age](docs/screenshots/waiting.png)

### Waypoints

Bookmarks from every browser in one place, in both work and personal mode. **Import from browsers** reads
the bookmarks of every Edge, Chrome and Brave profile on the computer. Pick the profiles for this space,
and each top folder becomes a collection, the folders inside it become tags, and addresses you already keep
are skipped, so you can run it again to pick up new ones. Keel only reads the browsers' bookmarks and never
changes them.

Paste a link to add it (Keel looks up the page's title), or capture one from anywhere with
`bm https://…`. Filter by collection, tag or text, edit a link's title, tags and note, and tie it to a
project with `@project`: the project's Chart then lists it. With Claude on, **Tag with Claude** suggests tags
for links that have none. Each collection is a plain markdown file, one link per line:

```markdown
- [Container Apps pricing](https://azure.microsoft.com/…) #azure #pricing @portal-rebuild — compare with AKS @added(2026-01-05)
```

### Personal mode

Switch to **Personal** at the top of the sidebar for a separate space with its own logs, tasks and Flags,
plus **Lists** (shopping and anything else), **Recipes** and **Books**. Paste a recipe link to import it, and send
its ingredients to your shopping list in one click. Keel keeps the photo, lays the recipe out for cooking
with ingredients to tick off beside the method, and lets you rate recipes and gather them into collections
(say "Desserts" or "Thanksgiving 2026", where one recipe can be in several) to plan a meal and remember what you made.
Halve or double a recipe (the amounts and the shopping list follow), add dated notes, and ask Claude what to
use instead of an ingredient you're missing. Mark a recipe **Made it today** (or another day) to keep a history of
when you cooked it, and sort by **Not made lately**. **Plan the week** asks Claude to pick the week's dinners from
your recipes. It follows your **Meal preferences** (who's eating, which nights, how long a weeknight dinner can take,
staples) and leaves out what you just had. It writes the plan to the **Meal plan** list and adds what you need to
Shopping. Ticking a night off the plan marks that recipe as made. Search recipes by what you have ("chicken, lemon"), with filters
for rating and cooking time; recipes and lists are also in the main Search.

**Books** keeps what you're reading, what's next and what you've read. Type a title, author or ISBN and
pick the match: Keel fills in the author, year, pages and cover from [Open Library](https://openlibrary.org).
Rate books, note when you finished them and whether you bought or borrowed them from the library, add dated
notes, and put them on shelves ("Book club", "Sci-fi"); a book can sit on several.

| Lists | Recipes |
|---|---|
| ![Shopping and gift lists](docs/screenshots/lists.png) | ![A recipe with ingredients and method](docs/screenshots/recipe.png) |

### Also included

- **Calendars:** subscribe to Outlook or Google calendars by their ICS link to see meetings in a
  month or week view, and start meeting notes from them.
- **Reminders:** Windows notifications, one-off or recurring (`daily`, `weekdays`, `mon,thu 9am`, `monthly 1`).
- **Scratchpad:** tabs for jottings, with buttons to move a line somewhere permanent. Each tab shows as plain
  text, markdown (live preview) or JSON (colours, folding, errors underlined), with spaces, tabs and line ends
  made visible on request, line numbers, multiple cursors and find and replace. Two tabs can sit side by side
  and be compared. Converters for JWTs, JSON ↔ YAML, timestamps, CSV → tables, Base64, URLs, case and more;
  ask Claude about a selection; closed tabs can be reopened; drop a text file to open it as a tab.
- **File history:** automatic local snapshots (kept in a git repository inside the Hold, nothing is pushed),
  with a diff view and one-click restore.
- **Claude:** a chat sidebar (Ctrl+\`) that runs [Claude Code](https://claude.com/claude-code) in your
  Hold folder. It asks before changing files, and links to the files it touches. Ctrl+Shift+\` opens it
  in a terminal instead, for `/login`, `/mcp` and other terminal-only commands. No Claude Code? Keel hides
  its Claude features when it isn't installed, or turn them off in Settings → Claude.
- **Tabs:** Ctrl+click or middle-click opens a new tab. Drag to reorder, and right-click a tab to close
  others or those to its right, duplicate it, or reopen a closed one (Ctrl+Shift+T).
- **Tray icon:** closing the window keeps Keel running for reminders and quick capture.

## How the files look

Keel's syntax is ordinary markdown with a few tokens. A day's log:

```markdown
---
date: 2026-10-30
---
# 2026-10-30

## Tasks
- [ ] Update the auth ADR @due(2026-10-30) @portal-rebuild
- [ ] Book the design review @remind(15:00)
- [ ] Load test results @waiting(Sam)

## Work
- 4h @portal-rebuild
  - Picked the caching approach
  - [x] Reviewed the gateway PR
- 1.5h @data-migration
  - Timeline review with Sam

## Log
- 09:05 Standup: caching agreed
```

Line syntax:

- Task: `- [ ] text`. `[x]` is done, `[>]` moved to a later day, `[-]` cancelled. Ticking a task stamps `@done(date)`.
- Due date: `@due(2026-10-21)`.
- Reminder: `@remind(14:00)`, `@remind(2026-12-24 18:00)`, `@remind(daily 08:00)`, `weekdays`, `weekends`, `mon,thu 9am`, `monthly 1 09:00`.
- Project or client: `@portal-rebuild`, `@contoso`, or `@contoso/portal-rebuild` (also `#portal-rebuild`). The key is the file name in lowercase with dashes.
- Hours: `- 2.5h @portal-rebuild`, `- 45m @contoso`, `- 1h30m @contoso …`, `- Worked 2h on @portal-rebuild`. Indent what you did under it.
- Waiting on: `@waiting(Jordan)`, or a person's capitalised `@Name` at the end of a task.
- Links: `[[Note name]]`.
- Chart item (in a client or project file): `- Label: value`, `- [Label](url)` or `- value`, grouped by `##` heading. Values in `` ` `` are copied without the backticks.

### Folder layout

```
logs/2026/2026-10-19.md        daily log (Tasks / Work / Log)
meetings/2026-10-19 Kickoff.md meeting notes
notes/…                        anything else, in any folders you like
clients/contoso.md             a client: frontmatter name; bullets = Chart items
projects/Portal Rebuild.md     a project: frontmatter client: contoso, status; bullets = Chart items
flags/….md                     Flags (sticky notes): frontmatter color, created, lowered
bookmarks/<Collection>.md      Waypoints: one link per line, with #tags, @project and a note
reminders.md                   recurring reminders
templates/{log,meeting,note,client}.md   how new files start; edit them freely
personal/…                     the personal space: logs, flags, lists/, recipes/, books/, bookmarks/, reminders.md, scratchpad.txt, scratch/
scratchpad.txt                 the (work) Scratchpad's first tab
scratch/                       its other tabs (<Name>.txt) and their order (tabs.json)
```

A new Hold includes a **Welcome to Keel** note with the full guide, and a `CLAUDE.md` that explains the
format to Claude Code.

## Install

Keel is a Windows desktop app built with [Tauri 2](https://tauri.app). Build the installer from source
(below); it lands in `src-tauri/target/<target>/release/bundle/nsis/`. The default Hold is
`C:\Users\<you>\Keel`, and you can pick another folder in Settings.

## Develop

Prerequisites: Node 20+, Rust (rustup), Visual Studio Build Tools with the C++ workload (plus the
ARM64 tools component on ARM machines).

```sh
npm install
npm run tauri dev       # run the app
npm test                # core logic tests (parser, schedule, hold)
npm run build:x64       # x64 installer
npm run build:arm64     # ARM64 installer
npm run build:all       # both
```

`npm run dev` runs the UI alone in a browser. There, the Hold lives in localStorage, which is handy
for UI work (no calendars, notifications or file history in that mode).

| Path | What |
|---|---|
| `src/core/` | Framework-free logic: markdown parsing, reminders, the Hold index, quick capture, reports. Unit tested. |
| `src/ui/` | React views and the CodeMirror 6 editor. |
| `src/lib/platform.ts` | Tauri calls (files, notifications, dialogs, autostart), with browser fallbacks. |
| `src-tauri/` | Rust shell: sandboxed file commands, file history, calendar fetching, tray icon, global Ctrl+Alt+K, single instance. |

Screenshots in this README use made-up sample data.
