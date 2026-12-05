import { describe, expect, it } from "vitest";
import {
  appendLine,
  cleanTabName,
  formatJson,
  lineCol,
  linesOf,
  looksLikeJson,
  noteFromText,
  parseScratchTabs,
  relaxJson,
  serializeScratchTabs,
  sortLines,
  tabPath,
  takeText,
  tidyLines,
  uniqueLines,
  uniqueTabName,
} from "./scratch";

describe("scratchpad", () => {
  const page = "call Sam re cutover\nidea: cache the token\n\nbuy ink\n";

  it("takes a selection and closes the gap", () => {
    const from = page.indexOf("idea");
    const to = page.indexOf("\n\nbuy");
    expect(takeText(page, from, to)).toEqual({ taken: "idea: cache the token", rest: "call Sam re cutover\n\nbuy ink\n", at: from });
  });

  it("with nothing selected, takes the cursor's whole line", () => {
    const at = page.indexOf("Sam");
    expect(takeText(page, at, at)).toEqual({ taken: "call Sam re cutover", rest: "idea: cache the token\n\nbuy ink\n", at: 0 });
    const last = page.indexOf("ink");
    expect(takeText(page, last, last).rest).toBe("call Sam re cutover\nidea: cache the token\n\n");
    expect(takeText("only line", 3, 3)).toEqual({ taken: "only line", rest: "", at: 0 });
  });

  it("takes several lines at once", () => {
    const { taken, rest } = takeText(page, 0, page.indexOf("\n\n"));
    expect(taken).toBe("call Sam re cutover\nidea: cache the token");
    expect(rest).toBe("\nbuy ink\n");
  });

  it("splits lines for tasks, dropping typed bullets and boxes", () => {
    expect(linesOf("- call Sam\n\n* [ ] buy ink\n  • review PR  \n[x] done thing")).toEqual(["call Sam", "buy ink", "review PR", "done thing"]);
  });

  it("makes a note title from the first line", () => {
    expect(noteFromText("# Token caching\nuse redis\nTTL 5 min")).toEqual({ title: "Token caching", body: "use redis\nTTL 5 min" });
    expect(noteFromText("just one line")).toEqual({ title: "just one line", body: "" });
  });
});

describe("appendLine", () => {
  it("adds a line at the end, tidying trailing space", () => {
    expect(appendLine("", "first")).toBe("first\n");
    expect(appendLine("a\nb", "c")).toBe("a\nb\nc\n");
    expect(appendLine("a\n\n\n", " c ")).toBe("a\nc\n");
  });
});

describe("scratchpad tabs", () => {
  it("starts with just the main page, wherever it lives", () => {
    expect(parseScratchTabs(null)).toEqual([{ name: "Scratch", path: "scratchpad.txt", main: true }]);
    expect(parseScratchTabs("not json", "personal")).toEqual([{ name: "Scratch", path: "personal/scratchpad.txt", main: true }]);
  });

  it("reads and writes the tab list, keeping each tab's options", () => {
    const json = serializeScratchTabs([
      { name: "Scratch", path: "scratchpad.txt", main: true, mono: true },
      { name: "Payload", path: "scratch/Payload.txt", mono: true, nowrap: true },
      { name: "Ideas", path: "scratch/Ideas.txt" },
    ]);
    expect(JSON.parse(json)).toEqual({ main: { mono: true }, tabs: [{ name: "Payload", mono: true, nowrap: true }, { name: "Ideas" }] });
    expect(parseScratchTabs(json, "personal").map((t) => t.path)).toEqual(["personal/scratchpad.txt", "personal/scratch/Payload.txt", "personal/scratch/Ideas.txt"]);
  });

  it("drops duplicate and empty names from a hand-edited list", () => {
    const tabs = parseScratchTabs(JSON.stringify({ tabs: [{ name: "a" }, { name: "A" }, { name: "  " }, { name: "scratch" }, {}, { name: "b/c" }] }));
    expect(tabs.map((t) => t.name)).toEqual(["Scratch", "a", "b-c"]);
  });

  it("makes names safe and unique", () => {
    expect(cleanTabName('  a:b*c?  ')).toBe("a-b-c-");
    expect(cleanTabName("..hidden.")).toBe("hidden");
    expect(cleanTabName("CON")).toBe("CON_");
    expect(tabPath("work", "API: notes")).toBe("scratch/API- notes.txt");
    expect(uniqueTabName("Tab", ["Scratch", "tab", "Tab 2"])).toBe("Tab 3");
    expect(uniqueTabName("", [])).toBe("Tab");
  });
});

describe("JSON tools", () => {
  it("pretty-prints and minifies", () => {
    expect(formatJson('{"a":1,"b":[1,2]}')).toEqual({ ok: true, text: '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}' });
    expect(formatJson('{\n  "a": 1\n}', { indent: 0 })).toEqual({ ok: true, text: '{"a":1}' });
    expect(formatJson('{"b":1,"a":{"d":1,"c":2}}', { indent: 0, sort: true })).toEqual({ ok: true, text: '{"a":{"c":2,"d":1},"b":1}' });
  });

  it("fixes comments, trailing commas and single quotes", () => {
    const loose = "{\n  // who\n  'name': 'O\\'Brien', /* id */ \"id\": 7,\n  \"tags\": [\"a\", \"b\",],\n  \"url\": \"http://x/y\",\n}";
    const r = formatJson(loose, { indent: 0 });
    expect(r).toEqual({ ok: true, repaired: true, text: '{"name":"O\'Brien","id":7,"tags":["a","b"],"url":"http://x/y"}' });
    expect(relaxJson("{'say': 'a \"quote\"'}")).toBe('{"say": "a \\"quote\\""}');
  });

  it("says where broken JSON goes wrong", () => {
    const r = formatJson('{\n  "a": 1\n  "b": 2\n}');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.line).toBe(3);
      expect(r.error).not.toMatch(/position/);
    }
    expect(formatJson("   ")).toEqual({ ok: false, error: "Nothing to format" });
    const cut = formatJson('{"a": [1, 2');
    expect(cut.ok).toBe(false);
  });

  it("spots a page that is JSON", () => {
    expect(looksLikeJson(' {"a": 1}\n')).toBe("valid");
    expect(looksLikeJson("[1, 2")).toBe("invalid");
    expect(looksLikeJson("just words")).toBeNull();
  });

  it("finds line and column", () => {
    expect(lineCol("ab\ncd", 4)).toEqual({ line: 2, col: 2 });
    expect(lineCol("ab", 0)).toEqual({ line: 1, col: 1 });
  });
});

describe("line tools", () => {
  it("sorts naturally, keeping the final newline", () => {
    expect(sortLines("item 10\nItem 2\napple\n")).toBe("apple\nItem 2\nitem 10\n");
    expect(sortLines("a\nc\nb", true)).toBe("c\nb\na");
  });

  it("drops repeated lines but keeps blank ones", () => {
    expect(uniqueLines("a\nb\na\n\n\nb\nc\n")).toBe("a\nb\n\n\nc\n");
  });

  it("tidies trailing spaces and blank runs", () => {
    expect(tidyLines("a  \n\n\n\nb\t\n")).toBe("a\n\nb\n");
  });
});
