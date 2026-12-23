/**
 * CLAUDE.md written into the Hold root (only if missing; the user owns it after that).
 * Claude Code reads it automatically when it runs in the Hold, so its edits stay in
 * formats Keel understands.
 */
export const CLAUDE_GUIDE = `# Keel hold: guide for Claude

This folder is a **Keel** "Hold": a personal organizer kept as plain markdown files. Keel (a desktop
app) reads these files and re-indexes them a few seconds after they change, so anything you edit here
shows up in the app. The owner is a software architect working across several clients and projects.

**Edit the markdown directly, and keep it in the formats below.** Keel parses them, so invented syntax
won't show up anywhere. Prefer small, targeted edits over rewriting whole files.

## Layout

| Path | What |
|---|---|
| \`logs/YYYY/YYYY-MM-DD.md\` | One log per day (e.g. \`logs/2026/2026-10-21.md\`). Sections: \`## Tasks\`, \`## Work\` (older logs: \`## Hours\`), \`## Log\` |
| \`meetings/YYYY-MM-DD Title.md\` | Meeting notes; frontmatter has \`date\` and \`client\` |
| \`notes/…\` | Free-form notes, organised in subfolders (\`notes/Clients/Hogan/…\`). \`archived: <date>\` in frontmatter files a note in the Archive |
| \`clients/<key>.md\` | One per client; file name is the client key (e.g. \`clients/hogan-lovells.md\`); frontmatter \`name\` |
| \`projects/<Name>.md\` | One per project; frontmatter \`client: <client-key>\` and \`status: active / paused / done\` |
| \`flags/…md\` | Sticky notes ("Flags"); frontmatter \`color\`, \`created\`, and \`lowered: <date>\` once done |
| \`bookmarks/<Collection>.md\` | Waypoints (bookmarks), a collection per file: \`# Collection\`, then one link per line: \`- [Title](https://…) #tag @project-key — note @added(YYYY-MM-DD)\`. \`@project-key\` lists it on that project's Chart |
| \`reminders.md\` | Recurring reminders |
| \`scratchpad.txt\` | Plain-text scratchpad for transient jottings (no markdown); moved items are removed from it |
| \`scratch/<Name>.txt\` | More scratchpad tabs, plain text like \`scratchpad.txt\`. A tab shows only once it's listed in \`scratch/tabs.json\` (\`{"tabs": [{"name": "<Name>"}]}\`, in tab order) |
| \`templates/\` | Templates for new files: don't change unless asked |
| \`personal/\` | The owner's personal space (see "Personal space" below): its own logs, notes, flags, lists, recipes and bookmarks |

Dates are always \`YYYY-MM-DD\`. Every file may start with YAML frontmatter between \`---\` lines: keep it valid.

## Keys
- A **client key** is its file name without \`.md\`: \`clients/hogan-lovells.md\` → \`hogan-lovells\`.
- A **project key** is its file name slugified: lowercase, spaces → \`-\`, punctuation dropped.
  \`projects/FLIS Retain PA.md\` → \`flis-retain-pa\`.
- Never rename client or project files or change their keys: hours already logged reference them.

## Daily work and hours (the important one)
Under \`## Work\` in a day's log: **one line per project with that day's total hours**, and the work done
listed underneath, indented two spaces. Hours are per project per day, never per item.

\`\`\`markdown
## Work
- 6h @flis-retain-pa
  - Reviewed retention policy draft
  - Call with records team
- 1.5h @vbs-2026-2027-pa
  - Updated the timeline
\`\`\`

- The tag is \`@project-key\`, \`@client-key\` (general client work), or \`@client-key/project-key\`.
- Durations: \`6h\`, \`0.25h\`, \`1.5h\`, \`6h 30m\`, \`90 min\`. When writing, use the \`6h\` / \`0.25h\` form.
- To add hours for a project that already has a line that day, **update its total**; don't add a second line.
- A line with no hours yet is just \`- @project-key\`.
- No rates, money or billing: hours only.
- Timesheet weeks run **Saturday to Friday**.

## Tasks
- \`- [ ] text\` open · \`- [x] text @done(YYYY-MM-DD)\` done · \`- [>] text\` carried to a later day · \`- [-] text\` cancelled
- When ticking a task, add \`@done(<today>)\`.
- Due date: \`@due(YYYY-MM-DD)\`. Reminder: \`@remind(14:00)\`, \`@remind(2026-12-24 18:00)\`, \`@remind(weekdays 09:00)\`.
- Waiting on someone: \`- [ ] firewall rules @waiting(Jordan Lee)\` (keep any \`@since(…)\` tag). A capitalised
  \`@Name\` at the end of a task means the same (\`- [ ] send the SOW @Jordan\`); meeting action items use this
  form. Mid-sentence (\`- [ ] call @Jordan about pricing\`) it's only a mention and the task stays the owner's.
- Tag tasks with a client or project with \`#client-key\` or \`#project-key\`. A ticked task tagged to a
  project also counts as that day's work on the timesheet.
- Each morning Keel moves open top-level tasks from the previous log into today's and marks the old ones \`[>]\`.

## Links and tags
- \`[[Note name]]\` links to another note by file name or title; \`[[Note|label]]\` sets the shown text.
- \`#tag\` anywhere is a tag. Text inside \`backticks\` is ignored by Keel (examples, not data).

## Charts (client and project reference pages)
In \`clients/\` and \`projects/\` files, every bullet under a \`##\` heading is a reference row:
\`- Label: value\`, \`- [Label](https://…)\`, or \`- value\`. Fenced code blocks there are copyable snippets
(the line just above becomes the title). \`- Tenant: …\` and \`- Subscription: Name (<guid>)\` enable
Azure portal links for \`- Resource group: rg-…\` rows. Never store passwords or secrets in these files.

## Meetings and notes
Meeting files have frontmatter \`title\`, \`date\`, \`client\`, \`attendees\`. A note or meeting can set
\`project: <project-key>\` to belong to a project (its client follows from the project), or \`client: <key>\`
to belong to a client only. Either form works with or without \`@\` (\`project: @flis-retain-pa\`), and
\`project: @client-key/project-key\` names both. Notes tied to a project are listed on its Chart, and ticked tasks inside them
count as that day's work on the project. When creating a note about a project, set \`project:\`.
Diagrams: \`\`\`mermaid code blocks render in Keel.

## When asked to…
- **"Log N hours on X today"** → today's log, \`## Work\`: add or update \`- Nh @key\` and list the work under it.
  Create today's log from \`templates/log.md\` if it doesn't exist (fill \`{{date}}\` and \`{{dateLong}}\`).
- **"What did I do on X this week?"** → read the \`## Work\` blocks for that key in the week's logs (Sat to Fri),
  plus ticked tasks tagged to it.
- **Summaries or reports** → answer in the chat unless asked to save one; saved reports go in \`notes/\`.
- **"Bookmark / save this link"** → add a line to \`bookmarks/Inbox.md\` (or the collection named; \`personal/bookmarks/\` for personal links) in the format above, with today's \`@added(…)\`, unless the address is already in one. When tagging links, change only their tags.

## Personal space
Everything under \`personal/\` is personal; everything else is work. Keel shows one or the other (Work / Personal mode).
Never put work in \`personal/\` or personal things at the top level, and never log hours in a personal log.

| Path | What |
|---|---|
| \`personal/logs/YYYY/YYYY-MM-DD.md\` | Personal day log: \`## Tasks\` and \`## Log\` (no \`## Work\`) |
| \`personal/notes/…\` | Personal notes |
| \`personal/flags/…md\` | Personal flags (same format as \`flags/\`) |
| \`personal/bookmarks/<Collection>.md\` | Personal waypoints (same format as \`bookmarks/\`) |
| \`personal/reminders.md\` | Personal recurring reminders (same format as \`reminders.md\`) |
| \`personal/scratchpad.txt\` | The personal scratchpad (same as \`scratchpad.txt\`, which is work's) |
| \`personal/scratch/<Name>.txt\` | The personal scratchpad's other tabs, listed in \`personal/scratch/tabs.json\` |
| \`personal/lists/<Name>.md\` | Checklists: \`# Name\` then \`- [ ] item\` lines (\`Shopping.md\` is the shopping list). Ticked items are \`- [x] item\` with no \`@done\` |
| \`personal/lists/Meal plan.md\` | The week's dinners: \`- [ ] Mon 7 Dec: [[Recipe title]]\` lines. Ticking a night in Keel marks its recipe made |
| \`personal/notes/Meal preferences.md\` | Who's eating, allergies and dislikes, which nights to plan, the weeknight time limit, staples |
| \`personal/recipes/<Title>.md\` | Recipes: frontmatter \`title\`, \`source\` (link), \`servings\`, \`time\`, \`image\` (hold path or link, also shown as \`![](…)\` under the title), \`rating\` (1–5), \`collections\` (a list such as \`[Desserts, Thanksgiving 2026]\`), \`cooked\` (the days it was made, a list of dates such as \`[2026-11-02, 2026-11-20]\`); sections \`## Ingredients\` (bullets), \`## Method\` (numbered), \`## Notes\` (dated lines: \`- YYYY-MM-DD: …\`) |
| \`personal/books/<Title>.md\` | Books: frontmatter \`title\`, \`author\`, \`year\`, \`pages\`, \`isbn\`, \`cover\` (hold path or link, also \`![](…)\` under the title), \`link\`, \`status\` (\`to-read\` / \`reading\` / \`read\`), \`started\` and \`finished\` (dates), \`rating\` (1–5), \`copy\` (\`bought\` / \`library\` / \`borrowed\` / \`gift\`), \`collections\` (shelves, a list), \`added\`; a \`## Notes\` section (dated lines) |
| \`personal/cellar/<Name>.md\` | The Cellar, things tasted: frontmatter \`title\`, \`category\` (\`coffee\` / \`wine\` / \`tea\` / \`beer\` / \`spirits\` / \`other\`), \`maker\` (roaster, producer, brewery…), the category's own fields (coffee: \`origin\`, \`process\`, \`roast\`, \`variety\`, \`brew\`; wine: \`style\`, \`grape\`, \`region\`, \`vintage\`; tea: \`type\`, \`origin\`; beer: \`style\`, \`abv\`; spirits: \`type\`, \`age\`, \`region\`), \`rating\` (1–5), \`again\` (buy again: \`yes\` / \`maybe\` / \`no\`), \`where\`, \`price\`, \`image\`, \`barcode\` (quoted), \`link\` (the shop's page), \`added\`, \`tried\` (last tasted); a \`## Notes\` section of dated tasting notes, then \`## From the seller\` (the shop's description) when it came from a link |
| \`personal/stores/<Section>.md\` | The Stores (\`Spices.md\`, …): \`- Name · low · Vendor\` lines, where the middle is \`low\` or \`out\` (left out when stocked), the vendor is optional and the name may be a \`[Name](reorder link)\`; \`## Other headings\` group items; a \`## Vendors\` section lists \`- [Shop](https://…)\` |

- **"Add X to the shopping list"** → \`personal/lists/Shopping.md\`: append \`- [ ] X\` unless it's already there unticked.
- **Personal tasks or reminders** → today's \`personal/logs/…\` log, \`## Tasks\`.
- **Recurring personal reminders** → \`personal/reminders.md\` (start it like \`reminders.md\` if it's missing), never the work \`reminders.md\`.
- **"I finished / started / want to read X"** → its \`personal/books/\` file: set \`status\` and \`finished\` / \`started\` (today), or make one in the same format.
- **"We made X" / "I cooked X tonight"** → its \`personal/recipes/\` file: add today's date (or the day they say) to \`cooked\`, keeping the list in date order.
- **Suggesting meals or planning the week** → read each recipe's \`cooked\` and \`rating\`: leave out what was made in the last two weeks unless asked for it, and favour well-rated recipes that haven't been made lately.
- **"Plan the week's dinners" / "plan our meals"** → follow the \`meal-plan\` skill (\`.claude/skills/meal-plan/SKILL.md\`): \`Meal preferences.md\` first, the plan into \`Meal plan.md\`, the ingredients onto the shopping list.
- **"We liked / didn't like this coffee (wine…)"** → its \`personal/cellar/\` file (or a new one in the same format): set \`rating\` and \`again\`, add a dated note and set \`tried\` to that day.
- **"What should we buy again?"** → Cellar entries with \`again: yes\`, best rated first.
- **"We're out of / low on X"** → its line in \`personal/stores/\`: set \`out\` or \`low\` (add the line to the right section if it's missing). **"What do I need to order?"** → every \`low\` / \`out\` line, grouped by vendor with the vendor's link.
`;

/** The guide before Cellar entries could come from a shop's link (and coffee had a variety). */
const BEFORE_CELLAR_LINKS = CLAUDE_GUIDE.replace("`roast`, `variety`, `brew`;", "`roast`, `brew`;").replace(
  "`barcode` (quoted), `link` (the shop's page), `added`, `tried` (last tasted); a `## Notes` section of dated tasting notes, then `## From the seller` (the shop's description) when it came from a link |",
  "`barcode` (quoted), `added`, `tried` (last tasted); a `## Notes` section of dated tasting notes |",
);

/** The guide before the Cellar and the Stores. */
const BEFORE_CELLAR = CLAUDE_GUIDE.replace(/\| `personal\/cellar\/<Name>\.md` \|.*\n/, "")
  .replace(/\| `personal\/stores\/<Section>\.md` \|.*\n/, "")
  .replace(/- \*\*"We liked \/ didn't like this coffee.*\n/, "")
  .replace(/- \*\*"What should we buy again\?"\*\*.*\n/, "")
  .replace(/- \*\*"We're out of \/ low on X"\*\*.*\n/, "");

/** The guide before Waypoints (bookmarks). */
const BEFORE_WAYPOINTS = BEFORE_CELLAR.replace(/\| `bookmarks\/<Collection>\.md` \|.*\n/, "")
  .replace(/\| `personal\/bookmarks\/<Collection>\.md` \|.*\n/, "")
  .replace(/- \*\*"Bookmark \/ save this link"\*\*.*\n/, "")
  .replace("lists, recipes and bookmarks |", "lists and recipes |");

/** The guide before meal planning. */
const BEFORE_MEALS = BEFORE_WAYPOINTS.replace(/\| `personal\/lists\/Meal plan\.md` \|.*\n/, "")
  .replace(/\| `personal\/notes\/Meal preferences\.md` \|.*\n/, "")
  .replace(/- \*\*"Plan the week's dinners".*\n/, "");

/** The guide before recipes kept the days they were made. */
const BEFORE_COOKED = BEFORE_MEALS.replace(/, `cooked` \(the days it was made, [^)]*\);/, ";")
  .replace(/- \*\*"We made X" .*\n/, "")
  .replace(/- \*\*Suggesting meals or planning the week\*\*.*\n/, "");

/** The guide before the scratchpad had tabs. */
const BEFORE_SCRATCH_TABS = BEFORE_COOKED.replace(/\| `scratch\/<Name>\.txt` \|.*\n/, "").replace(/\| `personal\/scratch\/<Name>\.txt` \|.*\n/, "");

/** The guide before the personal space existed (everything up to that section). */
const BEFORE_PERSONAL = BEFORE_SCRATCH_TABS.replace(/\| `personal\/` \|.*\n/, "").replace(/\n## Personal space\n[\s\S]*$/, "");

/** The guide before books. */
const BEFORE_BOOKS = BEFORE_SCRATCH_TABS.replace(/\| `personal\/books\/<Title>\.md` \|.*\n/, "").replace(/- \*\*"I finished \/ started \/ want to read X"\*\*.*\n/, "");

/** The guide before personal reminders and the personal scratchpad had their own files. */
const BEFORE_PERSONAL_REMINDERS = BEFORE_BOOKS.replace(/\| `personal\/reminders\.md` \|.*\n/, "")
  .replace(/\| `personal\/scratchpad\.txt` \|.*\n/, "")
  .replace(/- \*\*Recurring personal reminders\*\*.*\n/, "");

/** Earlier versions of the guide: a CLAUDE.md still exactly like one of these is replaced with the current one. */
export const PREVIOUS_GUIDES: string[] = [
  // before Cellar entries from a link
  BEFORE_CELLAR_LINKS,
  // before the Cellar and the Stores
  BEFORE_CELLAR,
  // before Waypoints (bookmarks)
  BEFORE_WAYPOINTS,
  // before meal planning
  BEFORE_MEALS,
  // before recipes kept the days they were made
  BEFORE_COOKED,
  // before scratchpad tabs
  BEFORE_SCRATCH_TABS,
  // before books
  BEFORE_BOOKS,
  // before personal reminders and the personal scratchpad had their own files
  BEFORE_PERSONAL_REMINDERS,
  // before recipe photos, ratings and collections
  BEFORE_PERSONAL_REMINDERS.replace(
    /\| `personal\/recipes\/<Title>\.md` \|.*\n/,
    "| `personal/recipes/<Title>.md` | Recipes: frontmatter `title`, `source` (link), `servings`, `time`; sections `## Ingredients` (bullets), `## Method` (numbered), `## Notes` |\n",
  ),
  // before capitalised @Name meant "waiting on"
  BEFORE_PERSONAL.replace(/ tag\)\. A capitalised\n.*\n.*\n/, " tag).\n"),
  // before only a trailing @Name counted
  BEFORE_PERSONAL.replace(
    /`@Name` at the end of a task means the same \(`- \[ \] send the SOW @Jordan`\); meeting action items use this\n {2}form\. Mid-sentence .*\n/,
    "`@Name` on a task means the same (`- [ ] send the SOW @Jordan`); meeting action items use this form.\n",
  ),
  // before the personal space
  BEFORE_PERSONAL,
];
