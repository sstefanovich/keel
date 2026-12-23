import {
  StockItem,
  StockLine,
  VENDORS_HEADING,
  Vendor,
  Verdict,
  cellarCategory,
  formatStockLine,
  insertStockLine,
  newStoresFile,
  parseStores,
  stockKey,
  verdictOf,
} from "./cellar";
import { CLAUDE_GUIDE, PREVIOUS_GUIDES } from "./claudeGuide";
import { MEAL_PLAN_SKILL, STATUS_REPORT_SKILL, TIMECARD_SKILL } from "./claudeSkills";
import { cookedDates, withCooked, withoutCooked } from "./cooked";
import { linkTargets, MEAL_PLAN_LIST, MEAL_PREFERENCES, MEAL_PREFERENCES_PATH } from "./meals";
import { collectionName, formatWaypoint, ImportPlan, INBOX, parseWaypointLine, urlKey, Waypoint, WaypointFields } from "./waypoints";
import { ISODate, addDays, hhmm, toISO, today as todayISO } from "./dates";
import { HoldFs } from "./fs";
import { recipeIngredientLines } from "./recipeLayout";
import {
  ChartItem,
  FileKind,
  HOURS_RE,
  HoursEntry,
  PERSONAL,
  Space,
  spaceOf,
  ParsedFile,
  Reminder,
  Task,
  TaskStatus,
  appendToSection,
  basename,
  parseFile,
  replaceBody,
  splitFrontmatter,
  setFrontmatterField,
  setTaskChar,
  yamlScalar,
} from "./parse";
import { occursOn } from "./schedule";
import { DEFAULT_REMINDERS, DEFAULT_TEMPLATES, OLD_TEMPLATES, WELCOME_NOTE, fillTemplate, safeFileName, slugify } from "./templates";

/** The section of a Cellar note that keeps what the shop says about it. */
export const SELLER_HEADING = "From the seller";

export const FLAG_COLORS = ["yellow", "orange", "pink", "blue", "green", "purple"] as const;

/** Where a book stands: on the to-read list, being read, or finished. */
export type BookStatus = "to-read" | "reading" | "read";
export type FlagColor = (typeof FLAG_COLORS)[number];

export interface Client {
  key: string;
  name: string;
  path?: string;
}

export interface Agenda {
  overdue: Task[];
  today: Task[];
  reminders: Reminder[];
  upcoming: Task[];
  open: Task[];
}

export interface ClientTotal {
  client: Client;
  hours: number;
  /** Hours per project key ("" = not tied to a project) */
  byProject: { key: string; name: string; hours: number }[];
}

/** An hours line with its @key resolved to client (+ project). */
export interface TimesheetEntry extends HoursEntry {
  project?: string;
}

export interface Timesheet {
  entries: TimesheetEntry[];
  byClient: ClientTotal[];
  byDay: Map<ISODate, number>;
  totalHours: number;
}

/** Narrowing a search: file types, one client or project, and a date range (inclusive). */
export interface SearchFilter {
  kinds?: FileKind[];
  /** Only this space (both when unset) */
  space?: Space;
  client?: string;
  project?: string;
  from?: ISODate;
  to?: ISODate;
}

export interface SearchHit {
  path: string;
  title: string;
  line: number;
  snippet: string;
}

/**
 * The Hold: a folder of markdown files plus an in-memory index of them.
 * Files on disk are the only source of truth; the index is rebuilt from them.
 */
/** Seeded files that are replaced when still identical to an earlier default */
const UPGRADES: Record<string, string[]> = { ...OLD_TEMPLATES, "CLAUDE.md": PREVIOUS_GUIDES };

export class Hold {
  files = new Map<string, ParsedFile>();

  constructor(public fs: HoldFs) {}

  /** Create the folder skeleton on first use. */
  /** Index the hold; with `seed`, first write the default templates and guide files that are missing. */
  async init(seedFiles = true): Promise<void> {
    if (!seedFiles) {
      await this.reindex();
      await this.loadPins();
      return;
    }
    const seed: Record<string, string> = {
      ...DEFAULT_TEMPLATES,
      "reminders.md": DEFAULT_REMINDERS,
      "CLAUDE.md": CLAUDE_GUIDE,
      // Claude fills these in with the owner on first use, so they're never replaced
      ".claude/skills/timecard/SKILL.md": TIMECARD_SKILL,
      ".claude/skills/status-report/SKILL.md": STATUS_REPORT_SKILL,
      ".claude/skills/meal-plan/SKILL.md": MEAL_PLAN_SKILL,
      "notes/Welcome to Keel.md": WELCOME_NOTE,
    };
    const listing = await this.fs.list();
    const fresh = listing.length === 0;
    for (const [path, content] of Object.entries(seed)) {
      if (path.startsWith("notes/") && !fresh) continue;
      if (!(await this.fs.exists(path))) await this.fs.write(path, content);
      else if (UPGRADES[path]) {
        // an untouched copy of an older default gets the new one; edited copies are left alone
        const cur = (await this.fs.read(path)).replace(/\r\n/g, "\n");
        if (UPGRADES[path].includes(cur)) await this.fs.write(path, content);
      }
    }
    await this.reindex();
    await this.loadPins();
  }

  /** Re-read files whose mtime changed; drop deleted ones. Returns true if anything changed. */
  async reindex(): Promise<boolean> {
    // Keel's own saves must never look like outside edits: a reindex that overlaps one could
    // read a file just before the save writes it and put older text back in the index, which
    // makes an open editor "reload" under the cursor. So stage everything, and throw it away
    // if any save started or finished while this ran (the next poll picks up real changes).
    if (this.writing > 0) return false;
    const gen = this.writeGen;
    const listing = await this.fs.list();
    const updates = new Map<string, ParsedFile>();
    const seen = new Set<string>();
    for (const { path, mtime } of listing) {
      seen.add(path);
      const cur = this.files.get(path);
      if (cur && cur.mtime === mtime) continue;
      updates.set(path, parseFile(path, await this.fs.read(path), mtime));
      if (this.writeGen !== gen) return false;
    }
    if (this.writing > 0 || this.writeGen !== gen) return false;
    const removed = [...this.files.keys()].filter((p) => !seen.has(p));
    for (const [p, f] of updates) this.files.set(p, f);
    for (const p of removed) this.files.delete(p);
    return updates.size > 0 || removed.length > 0;
  }

  get(path: string): ParsedFile | undefined {
    return this.files.get(path);
  }

  all(): ParsedFile[] {
    return [...this.files.values()];
  }

  /** Write a file and update its index entry. */
  async save(path: string, content: string): Promise<void> {
    this.writing++;
    this.writeGen++;
    try {
      await this.fs.write(path, content);
      await this.refresh(path);
    } finally {
      this.writing--;
      this.writeGen++;
    }
  }

  /** Saves in progress; reindex waits for them. */
  private writing = 0;
  /** Bumped when any save starts or ends, so a reindex can tell it overlapped one. */
  private writeGen = 0;

  async refresh(path: string): Promise<void> {
    const entry = (await this.fs.list()).find((f) => f.path === path);
    if (entry) this.files.set(path, parseFile(path, await this.fs.read(path), entry.mtime));
    else this.files.delete(path);
  }

  async remove(path: string): Promise<void> {
    await this.fs.remove(path);
    this.files.delete(path);
  }

  // ---------- paths & creation ----------

  /** Where a space's new notes go. */
  notesFolder(space: Space = "work"): string {
    return space === "personal" ? `${PERSONAL}notes` : "notes";
  }

  /** Each space keeps its recurring reminders in its own file. */
  remindersPath(space: Space = "work"): string {
    return space === "personal" ? `${PERSONAL}reminders.md` : "reminders.md";
  }

  /** The space's reminders file, created from the default the first time it's opened. */
  async ensureReminders(space: Space = "work"): Promise<string> {
    const path = this.remindersPath(space);
    if (!(await this.fs.exists(path))) await this.save(path, DEFAULT_REMINDERS.replace("- Plan tomorrow @remind(weekdays 17:00)\n", ""));
    return path;
  }

  logPath(date: ISODate, space: Space = "work"): string {
    return `${space === "personal" ? PERSONAL : ""}logs/${date.slice(0, 4)}/${date}.md`;
  }

  private async template(name: string): Promise<string> {
    const path = `templates/${name}.md`;
    return (await this.fs.exists(path)) ? this.fs.read(path) : DEFAULT_TEMPLATES[path] ?? "";
  }

  /** Path that doesn't exist yet: "x.md", "x 2.md", "x 3.md", … */
  private async freePath(dir: string, name: string): Promise<string> {
    const base = safeFileName(name) || "Untitled";
    for (let n = 1; ; n++) {
      const p = `${dir}/${n === 1 ? base : `${base} ${n}`}.md`;
      if (!(await this.fs.exists(p))) return p;
    }
  }

  /**
   * Open (creating if needed) the log for a date. Creating today's log carries
   * over top-level open tasks from the most recent earlier log and marks them [>].
   */
  async ensureLog(date: ISODate, today: ISODate = todayISO(), space: Space = "work"): Promise<string> {
    // concurrent calls for the same day share one creation (no double migration)
    const key = `${space}:${date}`;
    const pending = this.creatingLog.get(key);
    if (pending) return pending;
    const p = this.createLog(date, today, space).finally(() => this.creatingLog.delete(key));
    this.creatingLog.set(key, p);
    return p;
  }

  private creatingLog = new Map<string, Promise<string>>();

  /** Whether a new work log starts with the projects from the last day's Work section (a setting, read when a log is created). */
  carryWorkProjects: () => boolean = () => false;

  /**
   * The last day whose log was given the carried-over work, so it happens once per day: clearing
   * Work on purpose isn't undone by reopening. The app persists it; the default only lasts a session.
   */
  workCarriedOn: { get: () => string | null; set: (d: ISODate) => void } = (() => {
    let d: string | null = null;
    return { get: () => d, set: (v: ISODate) => void (d = v) };
  })();

  /** The last working day's projects and hours as Work lines ("- 6h @project"), or "" if there are none. */
  private carriedWorkLines(date: ISODate): string {
    return this.lastWorkProjects(date)
      .map(([k, h]) => (h ? `- ${round2(h)}h @${k}` : `- @${k}`))
      .join("\n");
  }

  private async createLog(date: ISODate, today: ISODate, space: Space): Promise<string> {
    const path = this.logPath(date, space);
    const carryWork = space === "work" && this.carryWorkProjects();
    if (!(await this.fs.exists(path))) {
      let content = fillTemplate(await this.template(space === "personal" ? "personal-log" : "log"), { date });
      // a day ahead (browsing forward, a task captured for tomorrow) gets its work on the day itself, below,
      // so it starts from the real last working day rather than a half-finished one
      if (carryWork && date <= today) {
        const lines = this.carriedWorkLines(date);
        if (lines) content = appendToSection(content, workHeading(content), lines);
        if (date === today) this.workCarriedOn.set(date);
      }
      await this.save(path, content);
    } else if (carryWork && date === today && (this.workCarriedOn.get() ?? "") < date) {
      // made early, before its day: the first open on the day fills Work, if nothing's been put there yet
      this.workCarriedOn.set(date);
      if (!this.get(path)?.hours.length) {
        const lines = this.carriedWorkLines(date);
        if (lines) await this.appendTo(path, workHeading(await this.fs.read(path)), lines);
      }
    }
    // Runs on every open of today's log, not just creation, so a log made early
    // (by browsing ahead) still receives the carry-over. Repeating it is harmless:
    // carried tasks are marked [>] in the old log.
    if (date === today) await this.carryOver(path, date, space);
    return path;
  }

  /**
   * The @keys of the work blocks in the most recent earlier work log that has any, in order, once each,
   * with each one's hours for that day (blocks for the same key added up).
   * Skips empty logs in between (a weekend day opened by accident shouldn't lose Friday's projects).
   */
  private lastWorkProjects(date: ISODate): [string, number][] {
    const prev = this.all()
      .filter((f) => f.kind === "log" && f.date && f.date < date && spaceOf(f.path) === "work" && f.hours.length)
      .sort((a, b) => (a.date! < b.date! ? 1 : -1))[0];
    const totals = new Map<string, number>();
    for (const h of prev?.hours ?? []) totals.set(h.client, (totals.get(h.client) ?? 0) + h.hours);
    return [...totals];
  }

  /** Move open top-level tasks from the most recent earlier log (in the same space) into this one. */
  private async carryOver(path: string, date: ISODate, space: Space): Promise<void> {
    const prev = this.all()
      .filter((f) => f.kind === "log" && f.date && f.date < date && spaceOf(f.path) === space)
      .sort((a, b) => (a.date! < b.date! ? 1 : -1))[0];
    const carry = prev?.tasks.filter((t) => t.status === "open" && t.indent === 0) ?? [];
    if (!prev || !carry.length) return;
    const prevLines = (await this.fs.read(prev.path)).split(/\r?\n/);
    const moved: string[] = [];
    for (const t of carry) {
      if (prevLines[t.line] !== t.raw) continue;
      // waiting items keep their original date so "days waiting" doesn't reset each morning
      const keepDate = t.waiting !== undefined && !/@since\(/.test(t.raw) && t.since;
      moved.push(keepDate ? `${t.raw} @since(${t.since})` : t.raw);
      prevLines[t.line] = setTaskChar(t.raw, "migrated");
    }
    if (!moved.length) return;
    // write the new copies first: if anything fails, tasks are duplicated rather than lost
    await this.appendTo(path, "Tasks", moved.join("\n"));
    await this.save(prev.path, prevLines.join(prev.content.includes("\r\n") ? "\r\n" : "\n"));
  }

  /** A new meeting note; `extra` fills in what a calendar event knows (start time, attendees, project). */
  async createMeeting(
    title: string,
    date: ISODate = todayISO(),
    client?: string,
    extra: { time?: Date; attendees?: string[]; project?: string } = {},
  ): Promise<string> {
    const path = await this.freePath("meetings", `${date} ${title}`);
    let content = fillTemplate(await this.template("meeting"), { date, title, client, now: extra.time });
    if (extra.project) content = setFrontmatterField(content, "project", extra.project);
    else if (client) content = setFrontmatterField(content, "client", client);
    if (extra.attendees?.length) content = setFrontmatterField(content, "attendees", JSON.stringify(extra.attendees));
    await this.save(path, content);
    return path;
  }

  /** The meeting note for a date with this title, if one exists. */
  meetingNote(date: ISODate, title: string): ParsedFile | undefined {
    const want = title.trim().toLowerCase();
    return this.all().find(
      (f) => f.kind === "meeting" && f.date === date && f.title.replace(/^\d{4}-\d{2}-\d{2}\s+/, "").trim().toLowerCase() === want,
    );
  }

  /** The project (else client) a piece of text names, by name or key: "Hogan / FLIS sync" → that project. */
  guessOwner(text: string): { client?: string; project?: string } {
    const hay = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
    const has = (name: string) => {
      const n = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      return n.length >= 3 && hay.includes(` ${n} `) ? n.length : 0;
    };
    let best: { score: number; client?: string; project?: string } = { score: 0 };
    for (const p of this.all()) {
      if (p.kind !== "project" || String(p.frontmatter.status ?? "active") === "done") continue;
      const key = slugify(basename(p.path));
      const score = Math.max(has(p.title), has(key));
      if (score > best.score) best = { score, project: key, client: this.fileClient(p) };
    }
    if (best.project) return { client: best.client, project: best.project };
    for (const c of this.clients().values()) {
      const score = Math.max(has(c.name), has(c.key));
      if (score > best.score) best = { score, client: c.key };
    }
    return { client: best.client };
  }

  /** A new note; with a project it's tied to that project (and so to its client). */
  async createNote(title: string, folder = "notes", client?: string, project?: string): Promise<string> {
    const path = await this.freePath(folder, title);
    let content = fillTemplate(await this.template("note"), { date: todayISO(), title, client });
    if (project) content = setFrontmatterField(content, "project", project);
    else if (client) content = setFrontmatterField(content, "client", client);
    await this.save(path, content);
    return path;
  }

  async createClient(name: string): Promise<string> {
    const path = `clients/${slugify(name)}.md`;
    if (!(await this.fs.exists(path))) {
      await this.save(path, fillTemplate(await this.template("client"), { date: todayISO(), title: name }));
    }
    return path;
  }

  async createProject(name: string, client: string): Promise<string> {
    const path = await this.freePath("projects", name);
    await this.save(path, fillTemplate(await this.template("project"), { date: todayISO(), title: name, client }));
    return path;
  }

  // ---------- daily work blocks ("- 6h @project" with done items indented under it) ----------

  /** Log hours and/or a done item against a project for a day; adds to the day's block if there is one. */
  async logWork(date: ISODate, key: string, add: { hours?: number; item?: string }): Promise<void> {
    const path = await this.ensureLog(date);
    const k = key.replace(/^@/, "").toLowerCase();
    const block = this.get(path)?.hours.find((h) => h.client === k);
    if (block) {
      if (add.hours) await this.setWorkHours(block, block.hours + add.hours);
      if (add.item) await this.addWorkItem(this.get(path)!.hours.find((h) => h.client === k)!, add.item);
      return;
    }
    const head = add.hours ? `- ${round2(add.hours)}h @${k}` : `- @${k}`;
    const content = await this.fs.read(path);
    await this.appendTo(path, workHeading(content), add.item ? `${head}\n  - ${add.item}` : head);
  }

  // ---------- personal: lists and recipes ----------

  /** Checklists (Shopping, Gift ideas, …), most recently changed first. */
  lists(): ParsedFile[] {
    return this.all()
      .filter((f) => f.kind === "list")
      .sort((a, b) => b.mtime - a.mtime);
  }

  listPath(name: string): string {
    return `${PERSONAL}lists/${safeFileName(name) || "List"}.md`;
  }

  async createList(name: string): Promise<string> {
    const path = this.listPath(name);
    if (!(await this.fs.exists(path))) await this.save(path, `# ${name.trim()}\n\n`);
    return path;
  }

  /**
   * Add items to a list (created if needed), skipping any already on it and not ticked off.
   * Returns how many were added.
   */
  async addToList(name: string, items: string[]): Promise<number> {
    return this.addToListFile(await this.createList(name), items);
  }

  /** Add items to the list in this file (see addToList). */
  async addToListFile(path: string, items: string[]): Promise<number> {
    const have = new Set((this.get(path)?.tasks ?? []).filter((t) => t.status === "open").map((t) => t.text.toLowerCase()));
    const fresh: string[] = [];
    for (const raw of items) {
      const item = raw.replace(/^\s*(?:[-*+]\s+)?(?:\[[ xX]\]\s+)?/, "").trim();
      if (item && !have.has(item.toLowerCase())) {
        have.add(item.toLowerCase());
        fresh.push(`- [ ] ${item}`);
      }
    }
    if (!fresh.length) return 0;
    const content = (await this.fs.read(path)).replace(/\s+$/, "");
    await this.save(path, `${content}\n${fresh.join("\n")}\n`);
    return fresh.length;
  }

  /**
   * Tick or untick a list item (no @done stamp: it's a shopping list, not a task log). On the
   * meal plan, ticking a night marks the recipes it links as made today, and unticking takes
   * today back off. Returns the titles of the recipes changed.
   */
  async toggleListItem(item: Task, today: ISODate = todayISO()): Promise<string[]> {
    await this.editLines(item.file, (lines) => {
      if (lines[item.line] !== item.raw) throw new Error("That list changed; try again.");
      lines[item.line] = setTaskChar(item.raw, item.status === "done" ? "open" : "done");
    });
    if (item.file !== this.listPath(MEAL_PLAN_LIST)) return [];
    const recipes = this.linkedRecipes(item.text);
    for (const r of recipes) {
      if (item.status === "done") await this.unmarkCooked(r.path, today);
      else await this.markCooked(r.path, today);
    }
    return recipes.map((r) => r.title);
  }

  /** The recipes a line of text links to with [[Title]]. */
  linkedRecipes(text: string): ParsedFile[] {
    const paths = new Set(linkTargets(text).map((t) => this.resolveLink(t, "personal")));
    return [...paths].map((p) => (p ? this.get(p) : undefined)).filter((f): f is ParsedFile => f?.kind === "recipe");
  }

  /** The meal preferences note, made from the template when it's missing. */
  async ensureMealPreferences(): Promise<string> {
    if (!(await this.fs.exists(MEAL_PREFERENCES_PATH))) await this.save(MEAL_PREFERENCES_PATH, MEAL_PREFERENCES);
    return MEAL_PREFERENCES_PATH;
  }

  /** Remove ticked-off items from a list. Returns how many went. */
  async clearDone(path: string): Promise<number> {
    let n = 0;
    await this.editLines(path, (lines) => {
      const keep = lines.filter((l) => {
        const done = /^\s*[-*+] \[[xX]\]/.test(l);
        if (done) n++;
        return !done;
      });
      lines.splice(0, lines.length, ...keep);
    });
    return n;
  }

  recipes(): ParsedFile[] {
    return this.all()
      .filter((f) => f.kind === "recipe")
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  /**
   * A recipe note from what a recipe page says (or just its title and link). `image` is a
   * hold-relative path (downloaded) or a web URL; either way it's shown under the title.
   */
  async createRecipe(r: {
    title: string;
    source?: string;
    ingredients?: string[];
    steps?: string[];
    servings?: string;
    time?: string;
    image?: string;
    collections?: string[];
  }): Promise<string> {
    const path = await this.freePath(`${PERSONAL}recipes`, r.title);
    const fm = ["---", `title: ${yamlScalar(r.title)}`];
    if (r.source) fm.push(`source: ${yamlScalar(r.source)}`);
    if (r.servings) fm.push(`servings: ${yamlScalar(r.servings)}`);
    if (r.time) fm.push(`time: ${yamlScalar(r.time)}`);
    if (r.image) fm.push(`image: ${yamlScalar(r.image)}`);
    const cols = cleanCollections(r.collections ?? []);
    if (cols.length) fm.push(`collections: ${yamlList(cols)}`);
    fm.push(`created: ${todayISO()}`, "---");
    // the editor shows ![](…) as the picture; a path with spaces needs <…>
    const img = r.image ? [`![](${/\s/.test(r.image) ? `<${r.image}>` : r.image})`, ""] : [];
    const body = [
      `# ${r.title}`,
      "",
      ...img,
      "## Ingredients",
      ...(r.ingredients?.length ? r.ingredients.map((i) => `- ${i}`) : ["- "]),
      "",
      "## Method",
      ...(r.steps?.length ? r.steps.map((s, i) => `${i + 1}. ${s}`) : ["1. "]),
      "",
      "## Notes",
      "",
    ];
    await this.save(path, [...fm, ...body].join("\n"));
    return path;
  }

  // ---------- personal: books ----------

  /** Books, most recently finished (or added) first. */
  books(): ParsedFile[] {
    const when = (f: ParsedFile) => String(f.frontmatter.finished ?? f.frontmatter.started ?? f.frontmatter.added ?? "");
    return this.all()
      .filter((f) => f.kind === "book")
      .sort((a, b) => when(b).localeCompare(when(a)) || a.title.localeCompare(b.title));
  }

  /** Where a book is: "to-read" (the default), "reading" or "read". */
  bookStatus(f: ParsedFile): BookStatus {
    const s = String(f.frontmatter.status ?? "").toLowerCase();
    return s === "read" || s === "reading" ? s : "to-read";
  }

  /** A book already on the list with this title (and author, when both say one). */
  findBook(title: string, author?: string): ParsedFile | undefined {
    const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    return this.books().find(
      (f) => norm(f.title) === norm(title) && (!author || !f.frontmatter.author || norm(f.frontmatter.author) === norm(author)),
    );
  }

  /**
   * A book note: frontmatter for what the catalogue knows (author, year, pages, ISBN, cover, link)
   * and where it stands, then the cover under the title and a Notes section.
   */
  async createBook(b: {
    title: string;
    author?: string;
    year?: number;
    pages?: number;
    isbn?: string;
    cover?: string;
    link?: string;
    status?: BookStatus;
    collections?: string[];
    date?: ISODate;
  }): Promise<string> {
    const path = await this.freePath(`${PERSONAL}books`, b.title);
    const status = b.status ?? "to-read";
    const day = b.date ?? todayISO();
    const fm = ["---", `title: ${yamlScalar(b.title)}`];
    if (b.author) fm.push(`author: ${yamlScalar(b.author)}`);
    if (b.year) fm.push(`year: ${b.year}`);
    if (b.pages) fm.push(`pages: ${b.pages}`);
    if (b.isbn) fm.push(`isbn: ${JSON.stringify(b.isbn)}`);
    if (b.cover) fm.push(`cover: ${yamlScalar(b.cover)}`);
    if (b.link) fm.push(`link: ${yamlScalar(b.link)}`);
    fm.push(`status: ${status}`);
    if (status !== "to-read") fm.push(`started: ${day}`);
    if (status === "read") fm.push(`finished: ${day}`);
    const cols = cleanCollections(b.collections ?? []);
    if (cols.length) fm.push(`collections: ${yamlList(cols)}`);
    fm.push(`added: ${day}`, "---");
    const img = b.cover ? [`![](${/\s/.test(b.cover) ? `<${b.cover}>` : b.cover})`, ""] : [];
    const body = [`# ${b.title}`, "", ...img, "## Notes", ""];
    await this.save(path, [...fm, ...body].join("\n"));
    return path;
  }

  /**
   * Move a book along: starting it stamps `started`, finishing it stamps `finished` (both today
   * unless given, and kept if already set); back to "to read" clears both.
   */
  async setBookStatus(path: string, status: BookStatus, date: ISODate = todayISO()): Promise<void> {
    const f = this.get(path);
    if (!f) return;
    const has = (k: string) => typeof f.frontmatter[k] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(String(f.frontmatter[k]));
    await this.updateFrontmatter(path, {
      status,
      started: status === "to-read" ? undefined : has("started") ? String(f.frontmatter.started) : date,
      finished: status === "read" ? (has("finished") ? String(f.frontmatter.finished) : date) : undefined,
    });
  }

  // ---------- personal: the Cellar (coffee, wine, … you've tried) ----------

  /** Everything in the Cellar, most recently tried (or added) first. */
  cellar(): ParsedFile[] {
    const when = (f: ParsedFile) => String(f.frontmatter.tried ?? f.frontmatter.added ?? "");
    return this.all()
      .filter((f) => f.kind === "cellar")
      .sort((a, b) => when(b).localeCompare(when(a)) || a.title.localeCompare(b.title));
  }

  /** An entry already in the Cellar with this name (and maker, when both say one). */
  findCellar(title: string, maker?: string): ParsedFile | undefined {
    const m = maker ? stockKey(maker) : "";
    return this.cellar().find((f) => stockKey(f.title) === stockKey(title) && (!m || !f.frontmatter.maker || stockKey(String(f.frontmatter.maker)) === m));
  }

  /**
   * A Cellar entry: what it is (`category`), who made it, the category's own fields, then a
   * `## Notes` section for dated tasting notes.
   */
  async createCellar(c: {
    title: string;
    category: string;
    maker?: string;
    fields?: Record<string, string>;
    rating?: number;
    again?: Verdict;
    /** Hold path or web link of a picture */
    image?: string;
    /** The product barcode (kept as text: leading zeros matter) */
    barcode?: string;
    /** The shop's page for it */
    link?: string;
    /** What the seller says about it (kept under "## From the seller") */
    about?: string;
    date?: ISODate;
  }): Promise<string> {
    const path = await this.freePath(`${PERSONAL}cellar`, c.maker ? `${c.title} (${c.maker})` : c.title);
    const cat = cellarCategory(c.category);
    const fm = ["---", `title: ${yamlScalar(c.title.trim())}`, `category: ${cat.key}`];
    if (c.maker?.trim()) fm.push(`maker: ${yamlScalar(c.maker.trim())}`);
    for (const [k, v] of Object.entries(c.fields ?? {})) if (v?.trim()) fm.push(`${k}: ${yamlScalar(v.trim())}`);
    if (c.rating) fm.push(`rating: ${Math.max(1, Math.min(5, Math.round(c.rating)))}`);
    if (c.again) fm.push(`again: ${c.again}`);
    if (c.image) fm.push(`image: ${yamlScalar(c.image)}`);
    if (c.barcode) fm.push(`barcode: ${JSON.stringify(c.barcode)}`);
    if (c.link) fm.push(`link: ${yamlScalar(c.link)}`);
    fm.push(`added: ${c.date ?? todayISO()}`, "---");
    const about = c.about?.trim() ? [`## ${SELLER_HEADING}`, c.about.trim(), ""] : [];
    await this.save(path, [...fm, `# ${c.title.trim()}`, "", "## Notes", "", ...about].join("\n"));
    return path;
  }

  /**
   * Fill in an entry from its shop page: only fields that are still empty, and the seller's
   * description if the note doesn't have one yet. Returns the names of what was filled.
   */
  async fillCellar(path: string, from: { link?: string; maker?: string; image?: string; price?: string; where?: string; about?: string; fields?: Record<string, string> }): Promise<string[]> {
    const f = this.get(path);
    if (!f) return [];
    const empty = (k: string) => f.frontmatter[k] === undefined || f.frontmatter[k] === null || String(f.frontmatter[k]).trim() === "";
    const wanted: Record<string, string | undefined> = { link: from.link, maker: from.maker, image: from.image, price: from.price, where: from.where, ...from.fields };
    const set: Record<string, string> = {};
    for (const [k, v] of Object.entries(wanted)) if (v?.trim() && empty(k)) set[k] = v.trim();
    if (Object.keys(set).length) await this.updateFrontmatter(path, set);
    const filled = Object.keys(set);
    const hasAbout = new RegExp(`^#{1,6}\\s+${SELLER_HEADING}\\s*$`, "im").test(f.content);
    if (from.about?.trim() && !hasAbout) {
      await this.appendTo(path, SELLER_HEADING, from.about.trim());
      filled.push("description");
    }
    return filled;
  }

  /** The Cellar entry with this barcode, if you've had it before. */
  cellarByBarcode(code: string): ParsedFile | undefined {
    const want = code.replace(/\D/g, "").replace(/^0+/, "");
    return want ? this.cellar().find((f) => String(f.frontmatter.barcode ?? "").replace(/\D/g, "").replace(/^0+/, "") === want) : undefined;
  }

  /** Would you buy it again (frontmatter `again:`)? */
  verdict(f: ParsedFile): Verdict | undefined {
    return verdictOf(f.frontmatter.again);
  }

  /** Add a dated tasting note and stamp `tried` with that day. */
  async addTasting(path: string, text: string, date: ISODate = todayISO()): Promise<void> {
    await this.addDatedNote(path, text, date);
    const f = this.get(path);
    if (f && String(f.frontmatter.tried ?? "") < date) await this.updateFrontmatter(path, { tried: date });
  }

  // ---------- personal: the Stores (spices and other things to keep in stock) ----------

  /** Stores files: Spices first, then the rest (Baking, Oils, …) by name. */
  stores(): ParsedFile[] {
    const spices = (f: ParsedFile) => (f.title.toLowerCase() === "spices" ? 0 : 1);
    return this.all()
      .filter((f) => f.kind === "stores")
      .sort((a, b) => spices(a) - spices(b) || a.title.localeCompare(b.title));
  }

  storesPath(name: string): string {
    return `${PERSONAL}stores/${safeFileName(name) || "Stores"}.md`;
  }

  async createStores(name: string): Promise<string> {
    const path = this.storesPath(name);
    if (!(await this.fs.exists(path))) await this.save(path, newStoresFile(name));
    return path;
  }

  /** What's in one stores file. */
  stockOf(f: ParsedFile): StockLine[] {
    return parseStores(f.content).items;
  }

  /** Every vendor named under "## Vendors" in any stores file, by name (lower case). */
  vendors(): Map<string, Vendor> {
    const out = new Map<string, Vendor>();
    for (const f of this.stores()) {
      for (const v of parseStores(f.content).vendors) {
        const had = out.get(v.name.toLowerCase());
        if (!had || (!had.url && v.url)) out.set(v.name.toLowerCase(), v);
      }
    }
    return out;
  }

  /** Add something to a stores file (made if needed). Returns false when it's already there. */
  async addStock(name: string, item: StockItem, group?: string): Promise<boolean> {
    const path = await this.createStores(name);
    const content = await this.fs.read(path);
    if (parseStores(content).items.some((x) => stockKey(x.name) === stockKey(item.name))) return false;
    await this.save(path, insertStockLine(content, item, group));
    return true;
  }

  /** Change one item (its status, vendor, name or link). */
  async updateStock(path: string, item: StockLine, change: Partial<StockItem>): Promise<void> {
    await this.editLines(path, (lines) => {
      if (lines[item.line] !== item.raw) throw new Error("That list changed; try again.");
      const { name, link, status, vendor } = { ...item, ...change };
      lines[item.line] = formatStockLine({ name, link: link || undefined, status, vendor: vendor || undefined });
    });
  }

  async removeStock(path: string, item: StockLine): Promise<void> {
    await this.editLines(path, (lines) => {
      if (lines[item.line] !== item.raw) throw new Error("That list changed; try again.");
      lines.splice(item.line, 1);
    });
  }

  /** What's low or out, in every stores file. */
  restock(): { file: ParsedFile; item: StockLine }[] {
    return this.stores().flatMap((file) => this.stockOf(file).filter((i) => i.status !== "stocked").map((item) => ({ file, item })));
  }

  /** Mark these items stocked again (the order came). Returns how many changed. */
  async markStocked(items: { file: ParsedFile; item: StockLine }[]): Promise<number> {
    let n = 0;
    const byFile = new Map<string, StockLine[]>();
    for (const { file, item } of items) byFile.set(file.path, [...(byFile.get(file.path) ?? []), item]);
    for (const [path, list] of byFile) {
      await this.editLines(path, (lines) => {
        for (const item of list) {
          if (lines[item.line] !== item.raw) continue;
          lines[item.line] = formatStockLine({ ...item, status: "stocked" });
          n++;
        }
      });
    }
    return n;
  }

  /** Add or update a vendor (and its reorder link) under "## Vendors" in a stores file. */
  async setVendor(path: string, name: string, url?: string): Promise<void> {
    const n = name.replace(/\s+/g, " ").trim();
    if (!n) return;
    const line = url?.trim() ? `- [${n}](${url.trim()})` : `- ${n}`;
    const content = await this.fs.read(path);
    const lines = content.split(/\r?\n/);
    const start = lines.findIndex((l) => new RegExp(`^#{2,6}\\s+${VENDORS_HEADING}\\s*$`, "i").test(l));
    if (start !== -1) {
      for (let i = start + 1; i < lines.length && !/^#{1,6}\s/.test(lines[i]); i++) {
        const v = parseStores(`## ${VENDORS_HEADING}\n${lines[i]}`).vendors[0];
        if (v && v.name.toLowerCase() === n.toLowerCase()) {
          lines[i] = line;
          await this.save(path, lines.join(content.includes("\r\n") ? "\r\n" : "\n"));
          return;
        }
      }
    }
    await this.appendTo(path, VENDORS_HEADING, line);
  }

  // ---------- waypoints (bookmarks), in either space ----------

  waypointsFolder(space: Space): string {
    return space === "personal" ? `${PERSONAL}bookmarks` : "bookmarks";
  }

  waypointPath(space: Space, collection: string): string {
    return `${this.waypointsFolder(space)}/${safeFileName(collectionName(collection)) || INBOX}.md`;
  }

  /** A space's collections (their files), by name. */
  waypointFiles(space: Space): ParsedFile[] {
    return this.all()
      .filter((f) => f.kind === "waypoints" && spaceOf(f.path) === space)
      .sort((a, b) => basename(a.path).localeCompare(basename(b.path)));
  }

  /** The links in one collection file, in file order. */
  waypointsIn(f: ParsedFile): Waypoint[] {
    const collection = basename(f.path);
    const out: Waypoint[] = [];
    f.content.split(/\r?\n/).forEach((raw, line) => {
      const w = parseWaypointLine(raw);
      if (w) out.push({ ...w, file: f.path, collection, line, raw });
    });
    return out;
  }

  /** Every link kept in a space (or both). */
  waypoints(space?: Space): Waypoint[] {
    const files = space ? this.waypointFiles(space) : [...this.waypointFiles("work"), ...this.waypointFiles("personal")];
    return files.flatMap((f) => this.waypointsIn(f));
  }

  /** The work links tied with @key to any of these projects or clients (@project, @client, @client/project). */
  waypointsFor(keys: string[]): Waypoint[] {
    const ks = new Set(keys.map((k) => k.toLowerCase()));
    return this.waypoints("work").filter((w) => w.mentions.some((m) => ks.has(m) || m.split("/").some((part) => ks.has(part))));
  }

  /** The link already kept at this address in a space, if any. */
  findWaypoint(space: Space, url: string): Waypoint | undefined {
    const key = urlKey(url);
    return this.waypoints(space).find((w) => urlKey(w.url) === key);
  }

  /** Make a collection's file if it's missing; returns its path. */
  async ensureWaypointCollection(space: Space, collection: string): Promise<string> {
    const path = this.waypointPath(space, collection);
    if (!(await this.fs.exists(path))) await this.save(path, `# ${basename(path)}\n\n`);
    return path;
  }

  /** Add links to a collection, in one write. */
  private async appendWaypoints(space: Space, collection: string, items: WaypointFields[]): Promise<void> {
    if (!items.length) return;
    const path = await this.ensureWaypointCollection(space, collection);
    const content = (await this.fs.read(path)).replace(/\s+$/, "");
    // a blank line under the heading of a new collection
    const gap = /^# [^\n]*$/.test(content) ? "\n\n" : "\n";
    await this.save(path, `${content}${gap}${items.map(formatWaypoint).join("\n")}\n`);
  }

  /** Keep a link (today's date as when it was added). False when the address is already kept in the space. */
  async addWaypoint(space: Space, collection: string, w: Omit<WaypointFields, "added"> & { added?: ISODate }): Promise<boolean> {
    if (this.findWaypoint(space, w.url)) return false;
    await this.appendWaypoints(space, collection, [{ ...w, added: w.added ?? todayISO() }]);
    return true;
  }

  /** Change a link in place, or move it to another collection. */
  async updateWaypoint(w: Waypoint, next: WaypointFields, collection = w.collection): Promise<void> {
    if (collection !== w.collection) {
      await this.removeWaypoint(w);
      await this.appendWaypoints(spaceOf(w.file), collection, [next]);
      return;
    }
    await this.editLines(w.file, (lines) => {
      if (lines[w.line] !== w.raw) throw new Error("That collection changed; try again.");
      lines[w.line] = formatWaypoint(next);
    });
  }

  async removeWaypoint(w: Waypoint): Promise<void> {
    await this.editLines(w.file, (lines) => {
      if (lines[w.line] !== w.raw) throw new Error("That collection changed; try again.");
      lines.splice(w.line, 1);
    });
  }

  /** Add an import plan's new links; returns how many. */
  async importWaypoints(space: Space, plan: ImportPlan): Promise<number> {
    for (const [collection, items] of plan.add) await this.appendWaypoints(space, collection, items);
    return plan.count;
  }

  /** Every tag in use in a space, with how many links have it, most used first. */
  waypointTags(space: Space): { tag: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const w of this.waypoints(space)) for (const t of w.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  // ---------- shared by recipes and books: dated notes, ratings, collections ----------

  /** Add a dated line under a file's "## Notes" (made if missing): "- 2026-11-18: used less clove". */
  async addDatedNote(path: string, text: string, date: ISODate = todayISO()): Promise<void> {
    const note = text.replace(/\s+/g, " ").trim();
    if (!note) return;
    await this.appendTo(path, "Notes", `- ${date}: ${note}`);
  }

  /** A file's `rating:`, 1–5 (0 when it has none). */
  rating(f: ParsedFile): number {
    const n = Math.round(Number(f.frontmatter.rating));
    return Number.isFinite(n) ? Math.max(0, Math.min(5, n)) : 0;
  }

  /** Rate 1–5; 0 clears the rating. */
  async setRating(path: string, stars: number): Promise<void> {
    const n = Math.max(0, Math.min(5, Math.round(stars)));
    await this.updateFrontmatter(path, { rating: n || undefined });
  }

  /** The collections ("Desserts", "Thanksgiving 2026", "Book club"…) a file is in. */
  collectionsOf(f: ParsedFile): string[] {
    const v = f.frontmatter.collections;
    return cleanCollections(Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(",") : []);
  }

  /** Every collection in use among files of one kind, with how many are in it, by name. */
  collectionCounts(kind: FileKind): { name: string; count: number }[] {
    const counts = new Map<string, { name: string; count: number }>();
    for (const f of this.all().filter((x) => x.kind === kind)) {
      for (const c of this.collectionsOf(f)) {
        const e = counts.get(c.toLowerCase()) ?? { name: c, count: 0 };
        e.count++;
        counts.set(c.toLowerCase(), e);
      }
    }
    return [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  /** Replace a file's collections. */
  async setCollections(path: string, names: string[]): Promise<void> {
    const cols = cleanCollections(names);
    let content = await this.fs.read(path);
    content = setFrontmatterField(content, "collections", cols.length ? yamlList(cols) : undefined);
    await this.save(path, content);
  }

  /** Put a file in a collection, or take it out. */
  async toggleCollection(path: string, name: string): Promise<void> {
    const f = this.get(path);
    if (!f) return;
    const cols = this.collectionsOf(f);
    const has = cols.some((c) => c.toLowerCase() === name.trim().toLowerCase());
    await this.setCollections(path, has ? cols.filter((c) => c.toLowerCase() !== name.trim().toLowerCase()) : [...cols, name]);
  }

  /** Rename a collection on every file of a kind in it (or remove it everywhere when `to` is empty). Returns how many changed. */
  async renameCollection(kind: FileKind, from: string, to: string): Promise<number> {
    let n = 0;
    for (const f of this.all().filter((x) => x.kind === kind)) {
      const cols = this.collectionsOf(f);
      if (!cols.some((c) => c.toLowerCase() === from.toLowerCase())) continue;
      await this.setCollections(
        f.path,
        cols.flatMap((c) => (c.toLowerCase() === from.toLowerCase() ? (to.trim() ? [to] : []) : [c])),
      );
      n++;
    }
    return n;
  }

  // the recipe names the Recipes page uses
  addRecipeNote(path: string, text: string, date?: ISODate) {
    return this.addDatedNote(path, text, date);
  }
  recipeRating(f: ParsedFile) {
    return this.rating(f);
  }
  /** The dates a recipe was made (its `cooked:` list), oldest first. */
  cookedDates(f: ParsedFile): ISODate[] {
    return cookedDates(f.frontmatter.cooked);
  }
  /** Note that a recipe was made on a day (today unless given); a day already there is kept once. */
  async markCooked(path: string, date: ISODate = todayISO()): Promise<void> {
    await this.setCooked(path, (dates) => withCooked(dates, date));
  }
  /** Take a day off a recipe's history (a mistake); the field goes when it's empty. */
  async unmarkCooked(path: string, date: ISODate): Promise<void> {
    await this.setCooked(path, (dates) => withoutCooked(dates, date));
  }
  private async setCooked(path: string, change: (dates: ISODate[]) => ISODate[]): Promise<void> {
    let content = await this.fs.read(path);
    const dates = change(cookedDates(splitFrontmatter(content).data.cooked));
    content = setFrontmatterField(content, "cooked", dates.length ? yamlList(dates) : undefined);
    await this.save(path, content);
  }
  rateRecipe(path: string, stars: number) {
    return this.setRating(path, stars);
  }
  recipeCollections(f: ParsedFile) {
    return this.collectionsOf(f);
  }
  recipeCollectionCounts() {
    return this.collectionCounts("recipe");
  }
  setRecipeCollections(path: string, names: string[]) {
    return this.setCollections(path, names);
  }
  toggleRecipeCollection(path: string, name: string) {
    return this.toggleCollection(path, name);
  }
  renameRecipeCollection(from: string, to: string) {
    return this.renameCollection("recipe", from, to);
  }

  /**
   * The lines under a recipe's "## Ingredients" heading: bullets, numbers or one per paragraph,
   * "### For the crust" groups included. The same reading as the recipe view's.
   */
  recipeIngredients(f: ParsedFile): string[] {
    return recipeIngredientLines(f.body);
  }

  /** Log meetings under a project: optionally add their hours, and list each title as a done item. */
  async logMeetings(date: ISODate, key: string, titles: string[], hours?: number): Promise<void> {
    if (!titles.length) return;
    await this.logWork(date, key, { hours, item: titles[0] });
    for (const t of titles.slice(1)) await this.logWork(date, key, { item: t });
  }

  /** Rewrite a block's hours (0 leaves "- @key" to fill in later). */
  async setWorkHours(entry: HoursEntry, hours: number): Promise<void> {
    await this.editLines(entry.file, (lines) => {
      const m = lines[entry.line]?.match(HOURS_RE);
      if (!m) throw new Error("That hours line changed on disk; reopen the log and try again.");
      const dur = hours > 0 ? `${round2(hours)}h ` : "";
      lines[entry.line] = `${m[1]}- ${dur}@${m[4]}${m[5] ? ` ${m[5]}` : ""}`;
    });
  }

  /** Add a done item under a block (after its last child). */
  async addWorkItem(entry: HoursEntry, text: string): Promise<void> {
    await this.editLines(entry.file, (lines) => {
      const m = lines[entry.line]?.match(HOURS_RE);
      if (!m) throw new Error("That hours line changed on disk; reopen the log and try again.");
      lines.splice(entry.end + 1, 0, `${m[1]}  - ${text.trim()}`);
    });
  }

  private async editLines(path: string, edit: (lines: string[]) => void): Promise<void> {
    const content = await this.fs.read(path);
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);
    edit(lines);
    await this.save(path, lines.join(eol));
  }

  /** The client and (if any) project a task's work counts toward. */
  taskProject(t: Task): { client: string; project?: string } | undefined {
    const f = this.files.get(t.file);
    // in a project file, or a note/meeting with `project:` in its frontmatter
    const fileProj = f && this.fileProject(f);
    if (f && fileProj) {
      const client = this.fileClient(f);
      return client ? { client, project: fileProj } : undefined;
    }
    const clients = this.clients();
    for (const tag of t.tags) {
      if (tag.includes("/") || this.projectByKey(tag)) return this.resolveHours(tag);
      if (clients.has(tag)) return { client: tag };
    }
    // "@portal" works like "#portal", but only for known keys (@Jordan is a person)
    for (const key of t.mentions) {
      const [c, p] = key.split("/");
      if (this.projectByKey(p ?? c)) return this.resolveHours(key);
      if (!p && clients.has(c)) return { client: c };
    }
    const c = this.taskClient(t);
    return c ? { client: c } : undefined;
  }

  /** Set or clear several frontmatter fields of one file. */
  async updateFrontmatter(path: string, fields: Record<string, string | number | undefined>): Promise<void> {
    let content = await this.fs.read(path);
    for (const [k, v] of Object.entries(fields)) {
      content = setFrontmatterField(content, k, v === undefined || v === "" ? undefined : yamlScalar(v));
    }
    await this.save(path, content);
  }

  /** Projects whose frontmatter names this client key. */
  projectsOf(clientKey: string): ParsedFile[] {
    return this.all()
      .filter((f) => f.kind === "project" && this.fileClient(f) === clientKey)
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  /** Every Chart item across clients and projects matching a query (label, value, section or file title). */
  chartSearch(query: string, client?: string, limit = 200): { item: ChartItem; file: ParsedFile }[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const out: { item: ChartItem; file: ParsedFile }[] = [];
    for (const file of this.all()) {
      if (client && this.fileClient(file) !== client) continue;
      for (const item of file.chart) {
        const hay = `${item.label ?? ""} ${item.value} ${item.section} ${file.title}`.toLowerCase();
        if (words.every((w) => hay.includes(w))) out.push({ item, file });
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  // ---------- flags ----------

  /** Flags still flying (not lowered), oldest first. With a client: that client's flags plus unassigned ones. */
  flags(client?: string, space?: Space): ParsedFile[] {
    return this.all()
      .filter((f) => f.kind === "flag" && !f.frontmatter.lowered && (!space || spaceOf(f.path) === space))
      .filter((f) => !client || !this.fileClient(f) || this.fileClient(f) === client)
      .sort((a, b) => String(a.frontmatter.created ?? "").localeCompare(String(b.frontmatter.created ?? "")) || a.mtime - b.mtime);
  }

  loweredFlags(space?: Space): ParsedFile[] {
    return this.all()
      .filter((f) => f.kind === "flag" && !!f.frontmatter.lowered && (!space || spaceOf(f.path) === space))
      .sort((a, b) => String(b.frontmatter.lowered).localeCompare(String(a.frontmatter.lowered)));
  }

  async hoistFlag(text: string, color: FlagColor = "yellow", client?: string, space: Space = "work"): Promise<string> {
    const words = text.split(/\s+/).slice(0, 6).join(" ");
    const path = await this.freePath(space === "personal" ? `${PERSONAL}flags` : "flags", `${todayISO()} ${words}`);
    const created = `${todayISO()} ${hhmm(new Date())}`;
    const clientLine = client ? `client: ${client}\n` : "";
    await this.save(path, `---\ncolor: ${color}\ncreated: ${created}\n${clientLine}---\n${text.trim()}\n`);
    return path;
  }

  async updateFlag(path: string, change: { body?: string; color?: FlagColor; lowered?: boolean }): Promise<void> {
    let content = await this.fs.read(path);
    if (change.body !== undefined) content = replaceBody(content, change.body);
    if (change.color) content = setFrontmatterField(content, "color", change.color);
    if (change.lowered !== undefined) content = setFrontmatterField(content, "lowered", change.lowered ? todayISO() : undefined);
    await this.save(path, content);
  }

  /**
   * Add a line to the end of a note, found by name or title like a [[link]] (the space's own notes
   * first); creates the note in that space if needed.
   */
  async appendToNote(name: string, line: string, space: Space = "work"): Promise<string> {
    const path = this.resolveLink(name, space) ?? (await this.createNote(name, this.notesFolder(space)));
    const content = await this.fs.read(path);
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    await this.save(path, `${content.replace(/\s+$/, "")}${eol}${line}${eol}`);
    return path;
  }

  /** Append lines to a section of a file (creating today's log if that's the target). */
  async appendTo(path: string, heading: string, text: string): Promise<void> {
    const content = await this.fs.read(path);
    await this.save(path, appendToSection(content, heading, text));
  }

  async setTaskStatus(task: Task, status: TaskStatus): Promise<void> {
    const content = await this.fs.read(task.file);
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);
    let i = lines[task.line] === task.raw ? task.line : lines.indexOf(task.raw);
    if (i === -1) throw new Error("That task changed on disk; reopen the file and try again.");
    let line = setTaskChar(lines[i], status).replace(/\s*@done\(\d{4}-\d{2}-\d{2}\)/, "");
    if (status === "done") line += ` @done(${todayISO()})`;
    lines[i] = line;
    await this.save(task.file, lines.join(eol));
  }

  // ---------- client attribution ----------

  /** A project by its key: the slug of its file name ("Portal rebuild.md" → "portal-rebuild"). */
  projectByKey(key: string): ParsedFile | undefined {
    return this.all().find((f) => f.kind === "project" && slugify(basename(f.path)) === key);
  }

  /** Which client a file belongs to: the client file itself, or a `client:` in frontmatter. */
  fileClient(f: ParsedFile): string | undefined {
    if (f.kind === "client") return basename(f.path).toLowerCase();
    const c = keyValue(f.frontmatter.client).split("/")[0];
    if (c) return c;
    // a note or meeting tied to a project belongs to that project's client
    // ("project: @client/project" names it directly)
    const raw = f.kind !== "project" ? keyValue(f.frontmatter.project) : "";
    if (raw.includes("/")) return raw.split("/")[0];
    const proj = raw ? this.projectByKey(raw) : undefined;
    return proj ? this.fileClient(proj) : undefined;
  }

  /** The project a file belongs to: the project file itself, or a `project:` key in frontmatter. */
  fileProject(f: ParsedFile): string | undefined {
    if (f.kind === "project") return slugify(basename(f.path));
    const p = keyValue(f.frontmatter.project);
    return (p.includes("/") ? p.split("/")[1] : p) || undefined;
  }

  /** Notes and meetings tied to a project with `project:` in their frontmatter, newest first. */
  notesOf(projectKey: string): ParsedFile[] {
    return this.all()
      .filter((f) => (f.kind === "note" || f.kind === "meeting") && this.fileProject(f) === projectKey)
      .sort((a, b) => (b.date ?? String(b.frontmatter.created ?? "")).localeCompare(a.date ?? String(a.frontmatter.created ?? "")) || b.mtime - a.mtime);
  }

  /** A task's client: from its file, else a #tag naming a client or project. */
  taskClient(t: Task): string | undefined {
    const f = this.files.get(t.file);
    const fromFile = f && this.fileClient(f);
    if (fromFile) return fromFile;
    const clients = this.clients();
    for (const tag of [...t.tags, ...t.mentions]) {
      const root = tag.split("/")[0];
      if (clients.has(root)) return root;
      const p = this.projectByKey(root);
      if (p) return this.fileClient(p);
    }
    return undefined;
  }

  /** "@contoso/portal", "@portal" (a project key) or "@contoso" → client and optional project key. */
  resolveHours(key: string): { client: string; project?: string } {
    const [c, p] = key.split("/");
    if (p) return { client: c, project: p };
    const proj = this.projectByKey(c);
    if (proj) return { client: this.fileClient(proj) ?? c, project: c };
    return { client: c };
  }

  projectName(key: string): string {
    return this.projectByKey(key)?.title ?? key;
  }

  /** The display name for "@client/project", "@project" or "@client", or undefined if it names neither. */
  keyName(key: string): string | undefined {
    const [c, p] = key.toLowerCase().split("/");
    const proj = this.projectByKey(p ?? c);
    if (proj) return proj.title;
    return this.clients().get(c)?.name;
  }

  /** Open tasks marked @waiting, oldest first. */
  waitingOn(client?: string, space?: Space): Task[] {
    return this.tasks(space)
      .filter((t) => t.status === "open" && t.waiting !== undefined && (!client || this.taskClient(t) === client))
      .sort((a, b) => (a.since ?? "").localeCompare(b.since ?? ""));
  }

  // ---------- organizing: pins, folders, move/rename, archive ----------

  /** Pinned file paths, kept in .keel/pins.json inside the hold so they travel with it. */
  pins: string[] = [];
  private renameListeners = new Set<(from: string, to: string) => void>();

  /** Called with each file's old and new path when files are renamed or moved. */
  onRename(cb: (from: string, to: string) => void): () => void {
    this.renameListeners.add(cb);
    return () => this.renameListeners.delete(cb);
  }

  private moved(pairs: [string, string][]) {
    if (!pairs.length) return;
    const map = new Map(pairs);
    this.pins = this.pins.map((p) => map.get(p) ?? p);
    for (const [from, to] of pairs) this.renameListeners.forEach((l) => l(from, to));
  }

  async loadPins(): Promise<void> {
    try {
      const raw = JSON.parse(await this.fs.read(PINS_PATH));
      this.pins = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : [];
    } catch {
      this.pins = [];
    }
  }

  private async savePins() {
    await this.fs.write(PINS_PATH, JSON.stringify(this.pins, null, 2) + "\n");
  }

  isPinned(path: string): boolean {
    return this.pins.includes(path);
  }

  async setPinned(path: string, on: boolean): Promise<void> {
    this.pins = on ? [...this.pins.filter((p) => p !== path), path] : this.pins.filter((p) => p !== path);
    await this.savePins();
  }

  /** Every folder under notes/ (e.g. "notes/Clients/Hogan"), including empty ones. */
  async noteFolders(): Promise<string[]> {
    return (await this.fs.dirs()).filter((d) => d.startsWith("notes/")).sort((a, b) => a.localeCompare(b));
  }

  async createFolder(parent: string, name: string): Promise<string> {
    const clean = safeFileName(name);
    if (!clean) throw new Error("A folder needs a name.");
    const path = `${parent}/${clean}`;
    if (await this.fs.exists(path)) throw new Error(`“${clean}” already exists here.`);
    await this.fs.mkdir(path);
    return path;
  }

  async renameFolder(path: string, name: string): Promise<string> {
    const clean = safeFileName(name);
    if (!clean) throw new Error("A folder needs a name.");
    const to = `${path.split("/").slice(0, -1).join("/")}/${clean}`;
    if (to === path) return path;
    if (await this.fs.exists(to)) throw new Error(`“${clean}” already exists here.`);
    const inside = this.all().filter((f) => f.path.startsWith(`${path}/`)).map((f) => f.path);
    await this.fs.rename(path, to);
    await this.reindex();
    this.moved(inside.map((p) => [p, `${to}${p.slice(path.length)}`]));
    await this.savePins();
    return to;
  }

  /** Removes an empty folder (Keel never deletes notes this way). */
  async deleteFolder(path: string): Promise<void> {
    await this.fs.rmdir(path);
  }

  /** Move a file into a folder, keeping its name (links keep working: they match by name). */
  async moveFile(path: string, folder: string): Promise<string> {
    const from = path.split("/").slice(0, -1).join("/");
    if (from === folder) return path;
    const to = await this.freePath(folder, basename(path));
    await this.fs.rename(path, to);
    await this.refresh(path);
    await this.refresh(to);
    this.moved([[path, to]]);
    if (this.pins.includes(to)) await this.savePins();
    return to;
  }

  /**
   * Rename a note or meeting: the file, its # title (or frontmatter title) when it matched,
   * and every [[link]] to it elsewhere. Clients and projects can't be renamed: their file name
   * is their @tag, and logged hours point at it.
   */
  async renameFile(path: string, title: string): Promise<string> {
    const f = this.files.get(path);
    if (!f) throw new Error("That file no longer exists.");
    if (f.kind === "client" || f.kind === "project" || f.kind === "log") throw new Error(`A ${f.kind} can't be renamed.`);
    const newTitle = title.trim();
    if (!newTitle) throw new Error("A name can't be empty.");
    const dir = path.split("/").slice(0, -1).join("/");
    const oldBase = basename(path);
    // meetings keep their date prefix
    const datePrefix = f.kind === "meeting" ? oldBase.match(/^\d{4}-\d{2}-\d{2} /)?.[0] ?? "" : "";
    // Cellar files are named "Title (Maker)", so two wines called "Reserve" don't collide
    const maker = f.kind === "cellar" && typeof f.frontmatter.maker === "string" ? f.frontmatter.maker.trim() : "";
    const newBase = safeFileName(datePrefix && !newTitle.startsWith(datePrefix.trim()) ? `${datePrefix}${newTitle}` : maker ? `${newTitle} (${maker})` : newTitle);
    const sameName = newBase === oldBase;
    const to = sameName ? path : await this.freePath(dir, newBase);
    const displayOld = f.title;
    const displayNew = newTitle.replace(/^\d{4}-\d{2}-\d{2}\s+/, "");

    // the file's own title
    let content = await this.fs.read(path);
    if (typeof f.frontmatter.title === "string" && f.frontmatter.title === displayOld) {
      content = setFrontmatterField(content, "title", yamlScalar(displayNew));
    }
    content = content.replace(/^#\s+(.+)$/m, (line, h: string) => (h.trim() === displayOld ? `# ${displayNew}` : line));
    await this.save(path, content);
    if (!sameName) {
      await this.fs.rename(path, to);
      await this.refresh(path);
      await this.refresh(to);
    }

    // links elsewhere: [[Old name]], [[Old title|label]], [[Old#heading]]
    const linkName = basename(to);
    const names = [...new Set([oldBase, displayOld])].filter((n) => n && n !== linkName);
    if (names.length) {
      const re = new RegExp(String.raw`\[\[\s*(?:${names.map(escapeRe).join("|")})\s*((?:#[^\]|]*)?)((?:\|[^\]]*)?)\]\]`, "gi");
      for (const other of this.all()) {
        if (other.kind === "template" || !other.content.includes("[[")) continue;
        const next = other.content.replace(re, (_m, hash: string, label: string) => `[[${linkName}${hash}${label}]]`);
        if (next !== other.content) await this.save(other.path, next);
      }
    }
    if (!sameName) {
      this.moved([[path, to]]);
      if (this.pins.includes(to)) await this.savePins();
    }
    return to;
  }

  /** Archive a note or meeting (archived: date in frontmatter), or mark a project done. */
  async setArchived(path: string, on: boolean): Promise<void> {
    const f = this.files.get(path);
    if (!f) return;
    if (f.kind === "project") return this.updateFrontmatter(path, { status: on ? "done" : "active" });
    await this.updateFrontmatter(path, { archived: on ? todayISO() : undefined });
  }

  isArchived(f: ParsedFile): boolean {
    return f.kind === "project" ? f.frontmatter.status === "done" : !!f.frontmatter.archived;
  }

  // ---------- links ----------

  /** Resolve a [[link]] target to a file path (by basename or title, case-insensitive). */
  /** The file a [[link]] or note name means; with `prefer`, that space's files win a tie of names. */
  resolveLink(target: string, prefer?: Space): string | undefined {
    const t = target.trim().toLowerCase().replace(/\.md$/, "");
    const all = this.all().filter((f) => f.kind !== "template");
    const files = prefer ? [...all.filter((f) => spaceOf(f.path) === prefer), ...all.filter((f) => spaceOf(f.path) !== prefer)] : all;
    return (
      files.find((f) => f.path.toLowerCase().replace(/\.md$/, "") === t)?.path ??
      files.find((f) => basename(f.path).toLowerCase() === t)?.path ??
      files.find((f) => f.title.toLowerCase() === t)?.path
    );
  }

  backlinks(path: string): ParsedFile[] {
    const target = this.files.get(path);
    if (!target) return [];
    return this.all().filter((f) => f.path !== path && f.links.some((l) => this.resolveLink(l) === path));
  }

  // ---------- queries ----------

  /** Tasks (in one space, or both). List items and recipe and book lines are checklists, not tasks. */
  tasks(space?: Space): Task[] {
    return this.all()
      .filter((f) => f.kind !== "template" && f.kind !== "list" && f.kind !== "recipe" && f.kind !== "book" && f.kind !== "cellar" && f.kind !== "stores" && f.kind !== "waypoints" && (!space || spaceOf(f.path) === space))
      .flatMap((f) => f.tasks);
  }

  clients(): Map<string, Client> {
    const out = new Map<string, Client>();
    for (const f of this.all()) {
      if (f.kind !== "client") continue;
      const key = basename(f.path).toLowerCase();
      const fm = f.frontmatter;
      out.set(key, {
        key,
        name: typeof fm.name === "string" && fm.name ? fm.name : f.title,
        path: f.path,
      });
    }
    return out;
  }

  /** Waiting items live on their own list, so the agenda leaves them out unless they have a due date. */
  agenda(today: ISODate = todayISO(), horizonDays = 14, client?: string, space: Space = "work"): Agenda {
    const open = this.tasks(space).filter(
      (t) => t.status === "open" && (t.waiting === undefined || t.due) && (!client || this.taskClient(t) === client),
    );
    const todayLog = this.logPath(today, space);
    const horizon = addDays(today, horizonDays);
    const byDue = (a: Task, b: Task) => (a.due! < b.due! ? -1 : a.due! > b.due! ? 1 : 0);
    const isToday = (t: Task) => t.due === today || (!t.due && t.file === todayLog);
    return {
      overdue: open.filter((t) => t.due && t.due < today).sort(byDue),
      today: open.filter(isToday),
      reminders: this.remindersOn(today).filter((r) => spaceOf(r.file) === space),
      upcoming: open.filter((t) => t.due && t.due > today && t.due <= horizon).sort(byDue),
      open: open.filter((t) => !t.due && !isToday(t)),
    };
  }

  /** Reminders that fire on a date, sorted by time, excluding finished tasks. */
  remindersOn(date: ISODate): Reminder[] {
    return this.all()
      .filter((f) => f.kind !== "template")
      .flatMap((f) => f.reminders)
      .filter((r) => (r.taskStatus === undefined || r.taskStatus === "open") && occursOn(r.rule, date))
      .sort((a, b) => (a.rule.time < b.rule.time ? -1 : a.rule.time > b.rule.time ? 1 : 0));
  }

  timesheet(from: ISODate, to: ISODate, onlyClient?: string): Timesheet {
    const clients = this.clients();
    const entries: TimesheetEntry[] = this.all()
      // hours are work: a personal log never reaches the timesheet
      .filter((f) => spaceOf(f.path) === "work")
      .flatMap((f) => f.hours)
      .filter((h) => h.date >= from && h.date <= to)
      .map((h) => {
        const r = this.resolveHours(h.client);
        return { ...h, client: r.client, project: r.project };
      })
      .filter((e) => !onlyClient || e.client === onlyClient)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.line - b.line));
    const totals = new Map<string, ClientTotal>();
    const byDay = new Map<ISODate, number>();
    for (const e of entries) {
      const client = clients.get(e.client) ?? { key: e.client, name: e.client };
      const t = totals.get(e.client) ?? { client, hours: 0, byProject: [] };
      t.hours += e.hours;
      const pk = e.project ?? "";
      let p = t.byProject.find((x) => x.key === pk);
      if (!p) {
        p = { key: pk, name: pk ? this.projectName(pk) : "", hours: 0 };
        t.byProject.push(p);
      }
      p.hours += e.hours;
      totals.set(e.client, t);
      byDay.set(e.date, (byDay.get(e.date) ?? 0) + e.hours);
    }
    for (const t of totals.values()) t.byProject.sort((a, b) => b.hours - a.hours);
    return {
      entries,
      byClient: [...totals.values()].sort((a, b) => b.hours - a.hours),
      byDay,
      totalHours: entries.reduce((s, e) => s + e.hours, 0),
    };
  }

  timesheetCsv(ts: Timesheet): string {
    const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const rows = [["date", "client", "project", "hours", "work done", "file"].join(",")];
    for (const e of ts.entries) {
      rows.push([e.date, q(e.client), q(e.project ? this.projectName(e.project) : ""), round2(e.hours), q(e.items.join("; ")), q(e.file)].join(","));
    }
    return rows.join("\r\n") + "\r\n";
  }

  /** Plain text search; a query like "#tag" matches tagged files. */
  /** The date a file is "from" for search: its own date, else when it was created, else last saved. */
  fileDate(f: ParsedFile): ISODate {
    const created = String(f.frontmatter.created ?? "");
    return f.date ?? (/^\d{4}-\d{2}-\d{2}$/.test(created) ? created : toISO(new Date(f.mtime)));
  }

  search(query: string, limit = 200, filter: SearchFilter = {}): SearchHit[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const hits: SearchHit[] = [];
    const { kinds, client, project, from, to, space } = filter;
    // logs belong to no one, so there a line counts when it names the client or project
    const keys = project ? [project] : client ? [client, ...this.projectsOf(client).map((p) => slugify(basename(p.path)))] : [];
    const mentions = keys.length ? new RegExp(`[#@](?:${keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w-])`, "i") : null;
    const owned = (f: ParsedFile) => (project ? this.fileProject(f) === project : client ? this.fileClient(f) === client : true);
    const files = this.all()
      .filter((f) => f.kind !== "template")
      .filter((f) => (!kinds?.length || kinds.includes(f.kind)) && (!space || spaceOf(f.path) === space))
      .filter((f) => (!from && !to) || ((!from || this.fileDate(f) >= from) && (!to || this.fileDate(f) <= to)))
      .filter((f) => !mentions || owned(f) || f.kind === "log")
      .sort((a, b) => b.mtime - a.mtime);
    // ...or sits in that project's (or client's) Work block
    const inBlock = (f: ParsedFile, i: number) =>
      f.hours.some((h) => {
        if (i < h.line || i > h.end) return false;
        const r = this.resolveHours(h.client);
        return project ? r.project === project : r.client === client;
      });
    const lineOk = (f: ParsedFile, line: string, i: number) => !mentions || owned(f) || mentions.test(line) || inBlock(f, i);
    if (/^#[\w/-]+$/.test(q)) {
      const tag = q.slice(1);
      for (const f of files) if (f.tags.includes(tag) && (owned(f) || !mentions || mentions.test(f.content))) hits.push({ path: f.path, title: f.title, line: 0, snippet: "" });
      return hits.slice(0, limit);
    }
    for (const f of files) {
      const lines = f.content.split(/\r?\n/);
      const titleHit = f.title.toLowerCase().includes(q) && owned(f);
      let found = false;
      lines.forEach((l, i) => {
        if (hits.length < limit && l.toLowerCase().includes(q) && lineOk(f, l, i)) {
          hits.push({ path: f.path, title: f.title, line: i, snippet: l.trim().slice(0, 200) });
          found = true;
        }
      });
      if (titleHit && !found) hits.push({ path: f.path, title: f.title, line: 0, snippet: "" });
      if (hits.length >= limit) break;
    }
    return hits;
  }
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Section that holds a log's work blocks: "Work" in new logs, "Hours" in older ones. */
export function workHeading(content: string): string {
  if (/^#{1,6}\s+work\s*$/im.test(content)) return "Work";
  if (/^#{1,6}\s+hours\s*$/im.test(content)) return "Hours";
  return "Work";
}

/** A client/project key from frontmatter: "@Hogan-Lovells" → "hogan-lovells". */
function keyValue(v: unknown): string {
  return typeof v === "string" ? v.trim().replace(/^@/, "").toLowerCase() : "";
}

/** Where pins are stored, inside the hold (dot-folders aren't listed as notes). */
export const PINS_PATH = ".keel/pins.json";

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Collection names trimmed, blanks and repeats (any case) dropped, first spelling kept. */
export function cleanCollections(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const n = raw.replace(/\s+/g, " ").trim();
    if (n && !seen.has(n.toLowerCase())) {
      seen.add(n.toLowerCase());
      out.push(n);
    }
  }
  return out;
}

/** A YAML flow list: [Desserts, "Thanksgiving 2026"] (items quoted when they'd be misread). */
function yamlList(items: string[]): string {
  return `[${items.map((s) => (/[,[\]{}]/.test(s) ? JSON.stringify(s) : yamlScalar(s))).join(", ")}]`;
}
