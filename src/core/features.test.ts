import { describe, expect, it } from "vitest";
import { PREVIOUS_GUIDES, CLAUDE_GUIDE } from "./claudeGuide";
import { diffLines, diffStats } from "./diff";
import { MemoryFs } from "./fs";
import { Hold } from "./hold";
import { groupMeetings, quarterHours, workMeetings } from "./meetingHours";
import { HoursEntry, parseFile } from "./parse";
import { scratchPath } from "./scratch";
import { DEFAULT_TEMPLATES, OLD_TEMPLATES } from "./templates";
import { buildWeek, checkWeek } from "./week";

async function makeHold(files: Record<string, string> = {}) {
  const hold = new Hold(new MemoryFs({ "notes/seed.md": "# Seed\n", ...files }));
  await hold.init();
  return hold;
}

describe("action items", () => {
  it("a capitalised @Name on a task means waiting on that person", () => {
    const f = parseFile(
      "meetings/2026-10-23 Sync.md",
      [
        "---",
        "date: 2026-10-23",
        "---",
        "## Action items",
        "- [ ] Send the SOW @Jordan",
        "- [ ] Review firewall rules @Sam, by Friday",
        "- [ ] Update the plan @flis-retain-pa",
        "- [ ] Email jordan@acme.com",
        "- [ ] Explicit wins @waiting(Pat) @Jordan",
        "- [ ] ",
      ].join("\n"),
      0,
    );
    // "@Sam, by Friday" isn't at the end, so that one stays a plain mention
    expect(f.tasks.map((t) => t.waiting)).toEqual(["Jordan", undefined, undefined, undefined, "Pat"]);
    // only a trailing @Name hands the task to someone; mid-sentence it's just a mention
    const g = parseFile(
      "notes/x.md",
      ["- [ ] Call @Jordan about pricing", "- [ ] Cost model @Sam #flis @due(2026-10-30)", "- [ ] Review with @Sam, then ship"].join("\n"),
      0,
    );
    expect(g.tasks.map((t) => t.waiting)).toEqual([undefined, "Sam", undefined]);
  });

  it("new meetings start with an action-item checkbox; untouched old templates are upgraded", async () => {
    expect(DEFAULT_TEMPLATES["templates/meeting.md"]).toContain("## Action items\n- [ ] \n");
    const old = OLD_TEMPLATES["templates/meeting.md"][0];
    const hold = await makeHold({ "templates/meeting.md": old.replace(/\n/g, "\r\n"), "CLAUDE.md": PREVIOUS_GUIDES[0] });
    expect(await hold.fs.read("templates/meeting.md")).toBe(DEFAULT_TEMPLATES["templates/meeting.md"]);
    expect(await hold.fs.read("CLAUDE.md")).toBe(CLAUDE_GUIDE);
    const edited = await makeHold({ "templates/meeting.md": old + "## Decisions\n", "CLAUDE.md": "# my own guide\n" });
    expect(await edited.fs.read("templates/meeting.md")).toContain("## Decisions");
    expect(await edited.fs.read("CLAUDE.md")).toBe("# my own guide\n");
  });

  it("the previous guide differs from the current one only by the @Name note", () => {
    expect(PREVIOUS_GUIDES[0]).not.toBe(CLAUDE_GUIDE);
    expect(PREVIOUS_GUIDES[0]).not.toContain("capitalised");
    expect(PREVIOUS_GUIDES[0]).toContain("(keep any `@since(…)` tag).\n- Tag tasks");
  });
});

describe("meetings → hours", () => {
  const at = (h: number, m = 0) => new Date(2026, 9, 23, h, m).getTime();
  const mtg = (id: string, title: string, start: number, end: number, extra: Partial<{ allDay: boolean; free: boolean }> = {}) => ({
    id,
    title,
    start,
    end,
    allDay: false,
    free: false,
    ...extra,
  });
  const block = (client: string, items: string[]): HoursEntry => ({ file: "x", line: 0, end: 0, date: "2026-10-23", hours: 1, client, description: "", items });

  it("rounds to quarter hours", () => {
    expect(quarterHours(50 * 60_000)).toBe(0.75);
    expect(quarterHours(5 * 60_000)).toBe(0.25);
    expect(quarterHours(90 * 60_000)).toBe(1.5);
  });

  it("groups by owner, skips logged, dismissed, free, all-day and future meetings", () => {
    const events = [
      mtg("a", "FLIS weekly sync", at(9), at(9, 30)),
      mtg("b", "FLIS design review", at(11), at(12)),
      mtg("c", "Lunch", at(12), at(13), { free: true }),
      mtg("d", "Offsite", at(0), at(23, 59), { allDay: true }),
      mtg("e", "VBS kickoff", at(14), at(15)),
      mtg("f", "Dentist", at(15), at(16)),
      mtg("g", "Already logged", at(8), at(8, 30)),
      mtg("h", "Later today", at(17), at(18)),
      mtg("i", "Hidden", at(7), at(7, 30)),
    ];
    const ready = workMeetings(events, at(16, 30));
    expect(ready.map((m) => m.id)).toEqual(["a", "b", "e", "f", "g", "i"]);
    const owner = (t: string) => (t.startsWith("FLIS") ? "flis-retain-pa" : t.startsWith("VBS") || t === "Already logged" ? "vbs" : undefined);
    const { groups, unassigned } = groupMeetings(ready, owner, [block("vbs", ["already logged"])], new Set(["i"]));
    expect(groups).toEqual([
      { key: "flis-retain-pa", meetings: [ready[0], ready[1]], hours: 1.5 },
      { key: "vbs", meetings: [ready[2]], hours: 1 },
    ]);
    expect(unassigned.map((m) => m.id)).toEqual(["f"]);
  });

  it("logs meetings as hours plus one item each", async () => {
    const hold = await makeHold();
    await hold.logMeetings("2026-10-23", "flis-retain-pa", ["Weekly sync", "Design review"], 1.5);
    await hold.logMeetings("2026-10-23", "flis-retain-pa", ["Ad-hoc call"]);
    const [b] = hold.get("logs/2026/2026-10-23.md")!.hours;
    expect(b.hours).toBe(1.5);
    expect(b.items).toEqual(["Weekly sync", "Design review", "Ad-hoc call"]);
  });
});

describe("week check", () => {
  const LOG = (work: string) => `# Log\n\n## Tasks\n\n## Work\n${work}\n\n## Log\n`;

  it("flags short working days, hours without items and items without hours", async () => {
    // Sat 2026-10-17 … Fri 2026-10-23
    const hold = await makeHold({
      "projects/FLIS.md": "---\nclient: hogan\n---\n# FLIS\n",
      "logs/2026/2026-10-19.md": LOG("- 8h @flis\n  - Design"), // Mon: fine
      "logs/2026/2026-10-20.md": LOG("- 6h @flis\n  - Review"), // Tue: short
      "logs/2026/2026-10-21.md": LOG("- 8h @flis"), // Wed: nothing listed
      "logs/2026/2026-10-22.md": LOG("- @flis\n  - Call"), // Thu: no hours (and short)
    });
    const week = buildWeek(hold, "2026-10-17");
    const target = { hours: 8, workdays: [1, 2, 3, 4, 5] };
    const mid = checkWeek(week, target, "2026-10-23");
    expect(mid.ready).toBe(false);
    expect(mid.issues.map((x) => `${x.kind}@${week.days[x.day]}`)).toEqual([
      "short@2026-10-20",
      "no-items@2026-10-21",
      "short@2026-10-22",
      "no-hours@2026-10-22",
    ]);
    // today (Friday, nothing logged yet) is in progress, not a problem
    expect(mid.today).toEqual({ hours: 0, target: 8 });
    expect(mid.daysLeft).toBe(1);
    // seen on Thursday, Thursday's own gaps wait until the day is done
    const thu = checkWeek(week, target, "2026-10-22");
    expect(thu.issues.map((x) => `${x.kind}@${week.days[x.day]}`)).toEqual(["short@2026-10-20", "no-items@2026-10-21"]);
    expect(thu.daysLeft).toBe(2);
    // weekends aren't expected; a target of 0 turns the hours check off
    expect(checkWeek(week, { ...target, hours: 0 }, "2026-10-22").issues.every((x) => x.kind !== "short")).toBe(true);
  });

  it("is ready when every working day is complete and none are left", async () => {
    const full = Object.fromEntries(
      ["19", "20", "21", "22", "23"].map((d) => [`logs/2026/2026-10-${d}.md`, LOG("- 8h @flis\n  - Work")]),
    );
    const hold = await makeHold({ "projects/FLIS.md": "---\nclient: hogan\n---\n# FLIS\n", ...full });
    const week = buildWeek(hold, "2026-10-17");
    expect(checkWeek(week, { hours: 8, workdays: [1, 2, 3, 4, 5] }, "2026-10-23")).toEqual({ issues: [], daysLeft: 0, ready: true });
    expect(checkWeek(week, { hours: 8, workdays: [1, 2, 3, 4, 5] }, "2026-10-22").ready).toBe(false); // Friday still ahead
  });
});

describe("diff", () => {
  it("finds added and removed lines", () => {
    const d = diffLines("a\nb\nc\nd", "a\nc\nd\ne");
    expect(d).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "same", text: "c" },
      { kind: "same", text: "d" },
      { kind: "add", text: "e" },
    ]);
    expect(diffStats(d)).toEqual({ added: 1, removed: 1 });
    expect(diffStats(diffLines("x\r\ny", "x\ny"))).toEqual({ added: 0, removed: 0 });
  });
});

describe("calendar day layout", () => {
  const h = (n: number) => n * 3_600_000;
  it("puts overlapping events side by side and lone ones full width", async () => {
    const { layoutDay } = await import("./calendarLayout");
    const a = { id: "a", start: h(9), end: h(10) };
    const b = { id: "b", start: h(9.5), end: h(11) };
    const c = { id: "c", start: h(10), end: h(10.5) }; // reuses a's column
    const d = { id: "d", start: h(12), end: h(13) };
    const placed = Object.fromEntries(layoutDay([d, c, b, a]).map((p) => [p.item.id, [p.col, p.cols]]));
    expect(placed).toEqual({ a: [0, 2], b: [1, 2], c: [0, 2], d: [0, 1] });
  });
});

describe("search filters", () => {
  it("narrows by type, client/project (logs by mention) and date", async () => {
    const hold = await makeHold({
      "clients/hogan.md": "---\nname: Hogan\n---\n# Hogan\n",
      "projects/FLIS.md": "---\nclient: hogan\n---\n# FLIS\nfirewall plan\n",
      "notes/Firewall.md": "---\nproject: flis\ncreated: 2026-10-01\n---\n# Firewall\nfirewall rules\n",
      "notes/Other.md": "---\ncreated: 2026-01-05\n---\n# Other\nfirewall at home\n",
      "logs/2026/2026-10-20.md": "# Log\n## Work\n- 2h @flis\n  - firewall review\n## Log\n- firewall chat with Sam\n",
      "meetings/2026-10-21 Sync.md": "---\ndate: 2026-10-21\nclient: hogan\n---\n# Sync\nfirewall owners\n",
    });
    const paths = (f: Parameters<typeof hold.search>[2]) => [...new Set(hold.search("firewall", 200, f).map((h) => h.path))].sort();
    expect(paths({ kinds: ["note"] })).toEqual(["notes/Firewall.md", "notes/Other.md"]);
    expect(paths({ project: "flis" })).toEqual(["logs/2026/2026-10-20.md", "notes/Firewall.md", "projects/FLIS.md"]);
    // the log only for the line that names the project
    // in a log, only the lines in the project's Work block (or naming it) count
    expect(hold.search("firewall", 200, { project: "flis" }).filter((h) => h.path.startsWith("logs")).map((h) => h.snippet)).toEqual(["- firewall review"]);
    expect(paths({ client: "hogan" })).toContain("meetings/2026-10-21 Sync.md");
    expect(paths({ client: "hogan" })).not.toContain("notes/Other.md");
    expect(paths({ from: "2026-10-01", kinds: ["note", "meeting", "log"] })).toEqual(["logs/2026/2026-10-20.md", "meetings/2026-10-21 Sync.md", "notes/Firewall.md"]);
  });
});

describe("pasted links", () => {
  it("names well-known links", async () => {
    const { knownLinkTitle, singleUrl, linkText } = await import("./links");
    expect(singleUrl(" https://x.com/a ")).toBe("https://x.com/a");
    expect(singleUrl("see https://x.com")).toBeNull();
    expect(knownLinkTitle("https://dev.azure.com/hogan/FLIS/_workitems/edit/4411")).toBe("FLIS #4411");
    expect(knownLinkTitle("https://hogan.visualstudio.com/FLIS/_workitems/edit/12/")).toBe("FLIS #12");
    expect(knownLinkTitle("https://dev.azure.com/hogan/FLIS/_git/retain-api/pullrequest/381")).toBe("PR 381 · retain-api");
    expect(knownLinkTitle("https://dev.azure.com/hogan/FLIS/_git/retain-api?path=/src/Policy.cs")).toBe("retain-api: Policy.cs");
    expect(knownLinkTitle("https://dev.azure.com/hogan/FLIS/_wiki/wikis/FLIS.wiki/123/Retention-Design")).toBe("Retention Design (wiki)");
    expect(knownLinkTitle("https://dev.azure.com/hogan/FLIS/_build/results?buildId=998")).toBe("Build 998 · FLIS");
    expect(
      knownLinkTitle(
        "https://portal.azure.com/#@hogan.onmicrosoft.com/resource/subscriptions/0000/resourceGroups/rg-flis-prod/providers/Microsoft.Web/sites/app-flis-prod/overview",
      ),
    ).toBe("app-flis-prod (rg-flis-prod)");
    expect(knownLinkTitle("https://portal.azure.com/#@x/resource/subscriptions/0/resourceGroups/rg-flis/overview")).toBe("rg-flis (resource group)");
    expect(knownLinkTitle("https://github.com/tauri-apps/tauri/pull/123")).toBe("tauri#123");
    expect(knownLinkTitle("https://github.com/tauri-apps/tauri")).toBe("tauri-apps/tauri");
    expect(knownLinkTitle("https://hogan.sharepoint.com/sites/FLIS/Shared%20Documents/Design/Retention%20Plan.docx?web=1")).toBe("Retention Plan.docx");
    expect(knownLinkTitle("https://example.com/whatever")).toBeNull();
    expect(linkText("A [b] c")).toBe("A (b) c");
  });
});

describe("outline and attachments", () => {
  it("lists headings with levels and lines, skipping frontmatter and code", async () => {
    const { outlineOf } = await import("./parse");
    const doc = ["---", "title: x", "---", "# Design", "## Context", "```", "# not a heading", "```", "### Options", "text"].join("\n");
    expect(outlineOf(doc)).toEqual([
      { level: 1, text: "Design", line: 3 },
      { level: 2, text: "Context", line: 4 },
      { level: 3, text: "Options", line: 8 },
    ]);
  });

  it("names attachments by time", async () => {
    const { attachmentName } = await import("../ui/editor/pasteAndImages");
    const d = new Date(2026, 9, 23, 14, 5, 9);
    expect(attachmentName(d, "png")).toBe("attachments/2026-10-23-140509.png");
    expect(attachmentName(d, "jpg", 2)).toBe("attachments/2026-10-23-140509-2.jpg");
  });
});

describe("display text", () => {
  it("task labels drop tags and the person waited on", async () => {
    const { taskLabel, readableLine } = await import("./parse");
    const task = (text: string, waiting?: string) => ({ text, waiting }) as Parameters<typeof taskLabel>[0];
    expect(taskLabel(task("Update the ADR #flis-retain-pa"))).toBe("Update the ADR");
    expect(taskLabel(task("Cost model for cool tier @Sam", "Sam"))).toBe("Cost model for cool tier");
    expect(taskLabel(task("Jordan: firewall rules", "Jordan"))).toBe("firewall rules");
    expect(taskLabel(task("#only-tags"))).toBe("#only-tags");
    expect(readableLine("- [ ] Update the ADR @due(2026-10-27) @since(2026-10-20)", () => "Oct 27")).toBe("☐ Update the ADR · due Oct 27");
    expect(readableLine("  - [x] Shipped @done(2026-10-22)")).toBe("☑ Shipped");
    expect(readableLine("## Decision")).toBe("Decision");
  });

  it("splits frontmatter lists", async () => {
    const { flowItems } = await import("./parse");
    expect(flowItems('["Lee, Jordan", "Sam Patel"]')).toEqual(["Lee, Jordan", "Sam Patel"]);
    expect(flowItems("[a, b]")).toEqual(["a", "b"]);
  });
});

describe("guide upgrades", () => {
  it("knows both earlier guides", async () => {
    const { CLAUDE_GUIDE, PREVIOUS_GUIDES } = await import("./claudeGuide");
    expect(PREVIOUS_GUIDES).toHaveLength(3);
    expect(PREVIOUS_GUIDES[2]).not.toContain("personal/");
    for (const p of PREVIOUS_GUIDES) expect(p).not.toBe(CLAUDE_GUIDE);
    expect(PREVIOUS_GUIDES[0]).not.toContain("capitalised");
    expect(PREVIOUS_GUIDES[1]).toContain("`@Name` on a task means the same (`- [ ] send the SOW @Jordan`); meeting action items use this form.\n");
  });
});

describe("work and personal spaces", () => {
  it("files belong to a space by folder", async () => {
    const { spaceOf, kindOf } = await import("./parse");
    expect(spaceOf("logs/2026/2026-10-23.md")).toBe("work");
    expect(spaceOf("personal/logs/2026/2026-10-23.md")).toBe("personal");
    expect(kindOf("personal/logs/2026/2026-10-23.md")).toBe("log");
    expect(kindOf("personal/lists/Shopping.md")).toBe("list");
    expect(kindOf("personal/recipes/Chilli.md")).toBe("recipe");
    expect(kindOf("personal/flags/x.md")).toBe("flag");
    expect(kindOf("personal/notes/Holiday.md")).toBe("note");
    expect(kindOf("personal/clients/x.md")).toBe("note"); // no clients in the personal space
  });

  it("each space has its own logs, carry-over, agenda and flags; hours stay work", async () => {
    const hold = await makeHold({
      "logs/2026/2026-10-22.md": "# Thu\n## Tasks\n- [ ] work thing\n## Work\n- 2h @acme\n  - stuff\n",
      "personal/logs/2026/2026-10-22.md": "# Thu\n## Tasks\n- [ ] dentist\n## Log\n- 3h @gardening\n",
    });
    const w = await hold.ensureLog("2026-10-23", "2026-10-23", "work");
    const p = await hold.ensureLog("2026-10-23", "2026-10-23", "personal");
    expect(p).toBe("personal/logs/2026/2026-10-23.md");
    expect(hold.get(w)!.tasks.map((t) => t.text)).toEqual(["work thing"]);
    expect(hold.get(p)!.tasks.map((t) => t.text)).toEqual(["dentist"]);
    expect(hold.get(p)!.content).not.toContain("## Work");
    expect(hold.agenda("2026-10-23", 14, undefined, "personal").today.map((t) => t.text)).toEqual(["dentist"]);
    expect(hold.agenda("2026-10-23", 14, undefined, "work").today.map((t) => t.text)).toEqual(["work thing"]);
    await hold.hoistFlag("passport renewal", "blue", undefined, "personal");
    expect(hold.flags(undefined, "personal").map((f) => f.title)).toEqual(["passport renewal"]);
    expect(hold.flags(undefined, "work")).toEqual([]);
    expect(hold.timesheet("2026-10-22", "2026-10-22").totalHours).toBe(2);
  });

  it("lists add without duplicates, tick without stamps, and clear; they aren't tasks", async () => {
    const hold = await makeHold();
    expect(await hold.addToList("Shopping", ["milk", "- [ ] eggs", "Milk", " "])).toBe(2);
    expect(await hold.addToList("Shopping", ["eggs", "bread"])).toBe(1);
    const path = "personal/lists/Shopping.md";
    expect(hold.get(path)!.tasks.map((t) => t.text)).toEqual(["milk", "eggs", "bread"]);
    await hold.toggleListItem(hold.get(path)!.tasks[0]);
    expect(hold.get(path)!.tasks[0].raw).toBe("- [x] milk");
    expect(await hold.clearDone(path)).toBe(1);
    expect(hold.get(path)!.tasks.map((t) => t.text)).toEqual(["eggs", "bread"]);
    expect(hold.tasks().length).toBe(0);
    expect(hold.lists().map((f) => f.path)).toEqual([path]);
  });

  it("recipes keep their ingredients for the shopping list", async () => {
    const hold = await makeHold();
    const path = await hold.createRecipe({ title: "Chilli: the good one", source: "https://example.com/chilli", ingredients: ["2 onions", "1 tin beans"], steps: ["Fry", "Simmer"], servings: "4" });
    const f = hold.get(path)!;
    expect(f.kind).toBe("recipe");
    expect(f.frontmatter.source).toBe("https://example.com/chilli");
    expect(hold.recipeIngredients(f)).toEqual(["2 onions", "1 tin beans"]);
    expect(f.content).toContain("1. Fry\n2. Simmer");
    expect(hold.tasks().length).toBe(0);
  });

  it("recipes keep a photo, a rating and collections", async () => {
    const hold = await makeHold();
    const path = await hold.createRecipe({ title: "Pumpkin pie", image: "attachments/recipes/pumpkin-pie.jpg", collections: ["Desserts", "Thanksgiving 2026", "desserts"] });
    let f = hold.get(path)!;
    expect(f.content).toContain("# Pumpkin pie\n\n![](attachments/recipes/pumpkin-pie.jpg)\n");
    expect(hold.recipeCollections(f)).toEqual(["Desserts", "Thanksgiving 2026"]);
    expect(hold.recipeRating(f)).toBe(0);

    await hold.rateRecipe(path, 4);
    expect(hold.recipeRating(hold.get(path)!)).toBe(4);
    await hold.rateRecipe(path, 0);
    expect(hold.get(path)!.frontmatter.rating).toBeUndefined();

    const stuffing = await hold.createRecipe({ title: "Stuffing", collections: ["Thanksgiving 2025"] });
    await hold.toggleRecipeCollection(stuffing, "Thanksgiving 2026");
    await hold.toggleRecipeCollection(path, "desserts");
    expect(hold.recipeCollections(hold.get(path)!)).toEqual(["Thanksgiving 2026"]);
    expect(hold.recipeCollectionCounts()).toEqual([
      { name: "Thanksgiving 2025", count: 1 },
      { name: "Thanksgiving 2026", count: 2 },
    ]);
    expect(await hold.renameRecipeCollection("thanksgiving 2026", "Thanksgiving, 2026")).toBe(2);
    f = hold.get(stuffing)!;
    expect(hold.recipeCollections(f)).toEqual(["Thanksgiving 2025", "Thanksgiving, 2026"]);
    expect(f.content).toContain(`collections: [Thanksgiving 2025, "Thanksgiving, 2026"]`);
  });

  it("recipe notes are dated lines under ## Notes", async () => {
    const hold = await makeHold();
    const path = await hold.createRecipe({ title: "Pie", ingredients: ["flour"], steps: ["Bake"] });
    await hold.addRecipeNote(path, "  made for   Thanksgiving ", "2026-11-26");
    await hold.addRecipeNote(path, "less clove", "2026-11-27");
    await hold.addRecipeNote(path, "   ");
    expect(hold.get(path)!.content).toMatch(/## Notes\n- 2026-11-26: made for Thanksgiving\n- 2026-11-27: less clove\n$/);
    expect(hold.recipeIngredients(hold.get(path)!)).toEqual(["flour"]);
  });

  it("waypoints: add, skip a kept address, edit, move, remove, import and find by project", async () => {
    const hold = await makeHold();
    expect(await hold.addWaypoint("work", "Azure", { title: "Portal", url: "https://portal.azure.com/", tags: ["azure"], mentions: ["portal-rebuild"], note: "" })).toBe(true);
    expect(await hold.addWaypoint("work", "Inbox", { title: "Again", url: "https://www.portal.azure.com", tags: [], mentions: [], note: "" })).toBe(false);
    // the same address may be kept in the other space
    expect(await hold.addWaypoint("personal", "Inbox", { title: "Portal", url: "https://portal.azure.com", tags: [], mentions: [], note: "" })).toBe(true);
    expect(hold.get("bookmarks/Azure.md")!.kind).toBe("waypoints");
    expect(hold.get("personal/bookmarks/Inbox.md")!.kind).toBe("waypoints");
    let [w] = hold.waypoints("work");
    expect(w).toMatchObject({ title: "Portal", collection: "Azure", tags: ["azure"], mentions: ["portal-rebuild"] });
    expect(w.added).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(hold.waypointsFor(["portal-rebuild"]).map((x) => x.title)).toEqual(["Portal"]);
    expect(hold.waypointsFor(["other"])).toEqual([]);
    expect(hold.tasks("work").some((t) => t.file.startsWith("bookmarks/"))).toBe(false);

    await hold.updateWaypoint(w, { ...w, title: "Azure portal", note: "prod subscription" });
    [w] = hold.waypoints("work");
    expect(w).toMatchObject({ title: "Azure portal", note: "prod subscription" });
    await hold.updateWaypoint(w, { ...w, tags: ["azure", "ops"] }, "Ops");
    expect(hold.waypoints("work").map((x) => [x.collection, x.tags.join(",")])).toEqual([["Ops", "azure,ops"]]);
    expect(hold.waypointTags("work")).toEqual([
      { tag: "azure", count: 1 },
      { tag: "ops", count: 1 },
    ]);

    const n = await hold.importWaypoints("work", {
      count: 2,
      duplicates: 0,
      add: new Map([["Ops", [{ title: "Boards", url: "https://dev.azure.com/b", tags: ["devops"], mentions: [], note: "" }]], ["Inbox", [{ title: "HN", url: "https://news.ycombinator.com", tags: [], mentions: [], note: "" }]]]),
    });
    expect(n).toBe(2);
    expect(hold.waypoints("work").map((x) => `${x.collection}:${x.title}`)).toEqual(["Inbox:HN", "Ops:Azure portal", "Ops:Boards"]);
    await hold.removeWaypoint(hold.waypoints("work")[0]);
    expect(hold.waypoints("work")).toHaveLength(2);
  });

  it("ticking a night on the meal plan marks its recipe made today; unticking takes it back", async () => {
    const hold = await makeHold();
    const tacos = await hold.createRecipe({ title: "Chicken Tacos" });
    await hold.addToList("Meal plan", ["Mon 7 Dec: [[Chicken Tacos]]", "Fri 11 Dec: takeaway"]);
    await hold.addToList("Shopping", ["[[Chicken Tacos]]"]);
    const items = () => hold.get(hold.listPath("Meal plan"))!.tasks;
    expect(await hold.toggleListItem(items()[0], "2026-12-07")).toEqual(["Chicken Tacos"]);
    expect(hold.cookedDates(hold.get(tacos)!)).toEqual(["2026-12-07"]);
    expect(await hold.toggleListItem(items()[1], "2026-12-11")).toEqual([]);
    expect(await hold.toggleListItem(items()[0], "2026-12-07")).toEqual(["Chicken Tacos"]);
    expect(hold.cookedDates(hold.get(tacos)!)).toEqual([]);
    // other lists don't touch recipes
    expect(await hold.toggleListItem(hold.get(hold.listPath("Shopping"))!.tasks[0], "2026-12-07")).toEqual([]);
    expect(hold.cookedDates(hold.get(tacos)!)).toEqual([]);
  });

  it("meal preferences are made once from the template, and the meal-plan skill is seeded", async () => {
    const hold = await makeHold();
    const path = await hold.ensureMealPreferences();
    expect(path).toBe("personal/notes/Meal preferences.md");
    expect(hold.get(path)!.content).toContain("Weeknight dinners take at most");
    await hold.fs.write(path, "# Meal preferences\n\n- Cooking for: 4\n");
    await hold.ensureMealPreferences();
    expect(await hold.fs.read(path)).toContain("Cooking for: 4");
    expect(await hold.fs.read(".claude/skills/meal-plan/SKILL.md")).toContain("name: meal-plan");
  });

  it("a recipe remembers each day it was made, in its frontmatter", async () => {
    const hold = await makeHold();
    const path = await hold.createRecipe({ title: "Tacos", ingredients: ["tortillas"] });
    expect(hold.cookedDates(hold.get(path)!)).toEqual([]);
    await hold.markCooked(path, "2026-11-20");
    await hold.markCooked(path, "2026-11-02");
    await hold.markCooked(path, "2026-11-20");
    expect(hold.get(path)!.content).toContain("cooked: [2026-11-02, 2026-11-20]");
    expect(hold.cookedDates(hold.get(path)!)).toEqual(["2026-11-02", "2026-11-20"]);
    await hold.unmarkCooked(path, "2026-11-02");
    expect(hold.cookedDates(hold.get(path)!)).toEqual(["2026-11-20"]);
    await hold.unmarkCooked(path, "2026-11-20");
    expect(hold.get(path)!.frontmatter.cooked).toBeUndefined();
    expect(hold.recipeIngredients(hold.get(path)!)).toEqual(["tortillas"]);
  });

  it("recipe ingredients can be one per paragraph or in ### groups, as the recipe view reads them", async () => {
    const hold = await makeHold();
    const path = await hold.createRecipe({ title: "Potatoes" });
    const f = hold.get(path)!;
    const paras = { ...f, body: "# Potatoes\n## Ingredients\nKosher salt\n\n1/2 teaspoon baking soda\n\n## Method\nBoil." };
    expect(hold.recipeIngredients(paras)).toEqual(["Kosher salt", "1/2 teaspoon baking soda"]);
    const groups = { ...f, body: "## Ingredients\n### Crust\n- flour\n### Filling\n- pumpkin\n## Method\n1. Bake" };
    expect(hold.recipeIngredients(groups)).toEqual(["flour", "pumpkin"]);
  });
});

describe("books", () => {
  it("a book note keeps what the catalogue knows and where it stands", async () => {
    const hold = await makeHold();
    const path = await hold.createBook({
      title: "Project Hail Mary",
      author: "Andy Weir",
      year: 2021,
      pages: 496,
      isbn: "9780593135204",
      cover: "attachments/books/project-hail-mary.jpg",
      link: "https://openlibrary.org/works/OL1W",
      collections: ["Sci-fi", "Book club"],
      date: "2026-11-01",
    });
    const f = hold.get(path)!;
    expect(path).toBe("personal/books/Project Hail Mary.md");
    expect(f.kind).toBe("book");
    expect(hold.bookStatus(f)).toBe("to-read");
    expect(f.frontmatter.isbn).toBe("9780593135204");
    expect(f.frontmatter.started).toBeUndefined();
    expect(f.content).toContain("# Project Hail Mary\n\n![](attachments/books/project-hail-mary.jpg)\n\n## Notes\n");
    expect(hold.collectionsOf(f)).toEqual(["Sci-fi", "Book club"]);
    expect(hold.findBook("project hail mary!", "Andy Weir")?.path).toBe(path);
    expect(hold.findBook("Project Hail Mary", "Someone Else")).toBeUndefined();
  });

  it("moving a book along stamps the dates, and back to To read clears them", async () => {
    const hold = await makeHold();
    const path = await hold.createBook({ title: "Piranesi", date: "2026-10-01" });
    await hold.setBookStatus(path, "reading", "2026-10-05");
    expect(hold.get(path)!.frontmatter).toMatchObject({ status: "reading", started: "2026-10-05" });
    await hold.setBookStatus(path, "read", "2026-10-20");
    expect(hold.get(path)!.frontmatter).toMatchObject({ status: "read", started: "2026-10-05", finished: "2026-10-20" });
    await hold.setBookStatus(path, "read", "2026-11-01"); // already finished: date kept
    expect(hold.get(path)!.frontmatter.finished).toBe("2026-10-20");
    await hold.setRating(path, 5);
    await hold.addDatedNote(path, "- [ ] lend to Sam", "2026-10-21");
    expect(hold.rating(hold.get(path)!)).toBe(5);
    expect(hold.tasks().length).toBe(0); // book notes aren't tasks
    await hold.setBookStatus(path, "to-read");
    expect(hold.get(path)!.frontmatter.started).toBeUndefined();
    expect(hold.get(path)!.frontmatter.finished).toBeUndefined();
  });

  it("a book added as read is finished that day; shelves are counted per kind", async () => {
    const hold = await makeHold();
    const p = await hold.createBook({ title: "Dune", status: "read", collections: ["Sci-fi"], date: "2026-06-30" });
    await hold.createRecipe({ title: "Pie", collections: ["Sci-fi"] });
    expect(hold.get(p)!.frontmatter).toMatchObject({ status: "read", started: "2026-06-30", finished: "2026-06-30" });
    expect(hold.collectionCounts("book")).toEqual([{ name: "Sci-fi", count: 1 }]);
    expect(await hold.renameCollection("book", "Sci-fi", "SF")).toBe(1);
    expect(hold.recipeCollectionCounts()).toEqual([{ name: "Sci-fi", count: 1 }]);
  });
});

describe("notes and scratchpads per space", () => {
  it("each space has its own scratchpad file", () => {
    expect(scratchPath("work")).toBe("scratchpad.txt");
    expect(scratchPath("personal")).toBe("personal/scratchpad.txt");
  });

  it("> Note: appends to the space's own note, and makes new ones there", async () => {
    const hold = await makeHold({ "notes/Ideas.md": "# Ideas\n", "personal/notes/Ideas.md": "# Ideas\n" });
    expect(await hold.appendToNote("Ideas", "- garden", "personal")).toBe("personal/notes/Ideas.md");
    expect(await hold.appendToNote("Ideas", "- roadmap", "work")).toBe("notes/Ideas.md");
    expect(await hold.appendToNote("Gift ideas", "- book", "personal")).toBe("personal/notes/Gift ideas.md");
    expect(hold.get("personal/notes/Gift ideas.md")!.kind).toBe("note");
    expect(hold.get("notes/Ideas.md")!.content).not.toContain("garden");
  });
});

describe("reminders per space", () => {
  it("personal reminders get their own file, made on first use", async () => {
    const hold = await makeHold();
    expect(await hold.ensureReminders("work")).toBe("reminders.md");
    const path = await hold.ensureReminders("personal");
    expect(path).toBe("personal/reminders.md");
    expect(hold.get(path)!.kind).toBe("reminders");
    expect(hold.get(path)!.reminders).toEqual([]);
    await hold.save(path, hold.get(path)!.content + "- Bins out @remind(tue 19:00)\n");
    await hold.ensureReminders("personal"); // leaves it alone
    expect(hold.get(path)!.reminders.length).toBe(1);
  });
});

describe("capture: spaces and lists", () => {
  const now = new Date(2026, 9, 23, 10, 0);
  it("p: / w: pick the space; + adds to a list", async () => {
    const { parseCapture } = await import("./capture");
    expect(parseCapture("p: todo book the dentist", now)).toMatchObject({ kind: "task", space: "personal", line: "- [ ] book the dentist" });
    expect(parseCapture("w: 2h @acme review", now)).toMatchObject({ kind: "work", space: "work" });
    expect(parseCapture("todo thing", now)?.space).toBeUndefined();
    expect(parseCapture("+ milk, eggs; bread", now)).toMatchObject({ kind: "list", list: { name: "Shopping", items: ["milk", "eggs", "bread"] } });
    expect(parseCapture("p: +Hardware: screws, rawlplugs", now)).toMatchObject({ kind: "list", space: "personal", list: { name: "Hardware", items: ["screws", "rawlplugs"] } });
    expect(parseCapture("+", now)).toMatchObject({ kind: "list", error: expect.any(String) });
    // Tab to List on plain text
    expect(parseCapture("printer ink", now, undefined, "list")).toMatchObject({ list: { name: "Shopping", items: ["printer ink"] } });
    // "pm" or "w" words aren't prefixes without the colon
    expect(parseCapture("print the boarding passes", now)?.space).toBeUndefined();
  });
});
