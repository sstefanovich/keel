import { describe, expect, it } from "vitest";
import {
  chromiumBookmarks,
  chromiumDate,
  collectionName,
  formatWaypoint,
  matchesWaypoint,
  parseTags,
  parseWaypointInput,
  parseWaypointLine,
  planImport,
  tagSlug,
  urlKey,
} from "./waypoints";

describe("waypoint lines", () => {
  it("reads a line's title, address, tags, project, note and date", () => {
    expect(parseWaypointLine("- [Container Apps pricing](https://azure.microsoft.com/pricing) #azure #Pricing @portal-rebuild — compare with AKS @added(2026-01-05)")).toEqual({
      title: "Container Apps pricing",
      url: "https://azure.microsoft.com/pricing",
      tags: ["azure", "pricing"],
      mentions: ["portal-rebuild"],
      note: "compare with AKS",
      added: "2026-01-05",
    });
    expect(parseWaypointLine("- [x](https://x.dev)")).toMatchObject({ title: "x", url: "https://x.dev", tags: [], note: "" });
    expect(parseWaypointLine("# Azure")).toBeNull();
    expect(parseWaypointLine("- just text")).toBeNull();
    expect(parseWaypointLine("- [Docs \\[v2\\]](https://d.io) loose words #t")).toMatchObject({ title: "Docs [v2]", note: "loose words", tags: ["t"] });
  });

  it("writes lines that read back the same", () => {
    const w = { title: "Docs [v2]", url: "https://en.wikipedia.org/wiki/Keel_(ship)", tags: ["Azure DevOps", "azure-devops", "ops"], mentions: ["FLIS"], note: "the  good\none", added: "2025-03-02" };
    const line = formatWaypoint(w);
    expect(line).toBe("- [Docs \\[v2\\]](https://en.wikipedia.org/wiki/Keel_%28ship%29) #azure-devops #ops @flis — the good one @added(2025-03-02)");
    expect(parseWaypointLine(line)).toEqual({ ...w, url: "https://en.wikipedia.org/wiki/Keel_%28ship%29", tags: ["azure-devops", "ops"], mentions: ["flis"], note: "the good one" });
    expect(formatWaypoint({ title: "", url: "https://www.example.com/a", tags: [], mentions: [], note: "" })).toBe("- [example.com](https://www.example.com/a)");
  });

  it("turns folders and typed words into tags", () => {
    expect(tagSlug("Azure DevOps")).toBe("azure-devops");
    expect(tagSlug("#C# / .NET")).toBe("c/net");
    expect(tagSlug("Café")).toBe("café");
    expect(parseTags("azure, #pricing  dev_ops azure")).toEqual(["azure", "pricing", "dev-ops"]);
    expect(collectionName("Work: Azure/AKS")).toBe("Work Azure AKS");
    expect(collectionName("  ")).toBe("Inbox");
  });

  it("spots the same address written differently", () => {
    expect(urlKey("https://www.Example.com/docs/")).toBe(urlKey("http://example.com/docs"));
    expect(urlKey("https://example.com/a?x=1")).not.toBe(urlKey("https://example.com/a?x=2"));
  });

  it("reads quick-capture text", () => {
    expect(parseWaypointInput("https://aka.ms/x #azure @flis read before Monday")).toEqual({ url: "https://aka.ms/x", tags: ["azure"], mentions: ["flis"], note: "read before Monday" });
    expect(parseWaypointInput("not a link")).toBeNull();
  });

  it("searches every part", () => {
    const w = parseWaypointLine("- [Pricing](https://azure.com/p) #azure @flis — compare")!;
    expect(matchesWaypoint(w, "azure compare")).toBe(true);
    expect(matchesWaypoint(w, "#azure")).toBe(true);
    expect(matchesWaypoint(w, "@flis")).toBe(true);
    expect(matchesWaypoint(w, "aws")).toBe(false);
  });
});

describe("browser import", () => {
  const file = JSON.stringify({
    roots: {
      bookmark_bar: {
        type: "folder",
        name: "Favorites bar",
        children: [
          { type: "url", name: "Keel repo", url: "https://github.com/me/keel", date_added: "13412345678000000" },
          { type: "url", name: "Bookmarklet", url: "javascript:alert(1)" },
          {
            type: "folder",
            name: "Work",
            children: [
              { type: "url", name: "Portal", url: "https://portal.azure.com/" },
              { type: "folder", name: "Azure DevOps", children: [{ type: "url", name: "Boards", url: "https://dev.azure.com/x/boards" }] },
            ],
          },
        ],
      },
      other: { type: "folder", name: "Other favorites", children: [{ type: "url", name: "", url: "https://news.ycombinator.com" }] },
      synced: { type: "folder", name: "Mobile", children: [{ type: "url", name: "Settings", url: "edge://settings" }] },
    },
  });

  it("reads Chromium bookmarks with their folders, leaving out non-web links", () => {
    expect(chromiumBookmarks(file)).toEqual([
      { title: "Keel repo", url: "https://github.com/me/keel", folders: [], added: chromiumDate("13412345678000000") },
      { title: "Portal", url: "https://portal.azure.com/", folders: ["Work"], added: undefined },
      { title: "Boards", url: "https://dev.azure.com/x/boards", folders: ["Work", "Azure DevOps"], added: undefined },
      { title: "news.ycombinator.com", url: "https://news.ycombinator.com", folders: [], added: undefined },
    ]);
    expect(chromiumBookmarks("not json")).toEqual([]);
    expect(chromiumDate("13412345678000000")).toMatch(/^2026-01-\d\d$/);
  });

  it("plans an import: top folder is the collection, deeper folders are tags, kept addresses skipped", () => {
    const plan = planImport([{ url: "https://www.portal.azure.com" }], [...chromiumBookmarks(file), ...chromiumBookmarks(file)]);
    expect(plan.count).toBe(3);
    expect(plan.duplicates).toBe(5);
    expect([...plan.add.keys()]).toEqual(["Inbox", "Work"]);
    expect(plan.add.get("Work")).toEqual([{ title: "Boards", url: "https://dev.azure.com/x/boards", tags: ["azure-devops"], mentions: [], note: "", added: undefined }]);
  });
});

describe("capturing a waypoint", () => {
  it("bm / bookmark / wp take a link with tags, project and a note", async () => {
    const { parseCapture } = await import("./capture");
    const now = new Date(2026, 11, 5, 9, 0);
    expect(parseCapture("bm https://aka.ms/aca #azure @flis read later", now)).toMatchObject({
      kind: "waypoint",
      line: "https://aka.ms/aca",
      waypoint: { url: "https://aka.ms/aca", tags: ["azure"], mentions: ["flis"], note: "read later" },
    });
    expect(parseCapture("p: wp https://example.com", now)).toMatchObject({ kind: "waypoint", space: "personal" });
    expect(parseCapture("bm not a link", now)?.error).toMatch(/Paste a link/);
    // a bare link stays a log line
    expect(parseCapture("https://example.com", now)?.kind).toBe("log");
  });
});
