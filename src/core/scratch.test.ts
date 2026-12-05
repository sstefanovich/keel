import { describe, expect, it } from "vitest";
import {
  appendLine,
  base64Decode,
  base64Encode,
  cleanTabName,
  findMatches,
  formatJson,
  replaceAll,
  replacementFor,
  urlDecode,
  urlEncode,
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

describe("find and replace", () => {
  const page = "Cat cat catalog\nthe cat.\n";

  it("finds plain text, ignoring case unless asked", () => {
    expect(findMatches(page, "cat").matches).toHaveLength(4);
    expect(findMatches(page, "cat", { matchCase: true }).matches).toEqual([[4, 7], [8, 11], [20, 23]]);
    expect(findMatches(page, "cat.").matches).toEqual([[20, 24]]); // the dot is literal
    expect(findMatches(page, "").matches).toEqual([]);
  });

  it("matches whole words", () => {
    expect(findMatches(page, "cat", { wholeWord: true }).matches).toEqual([[0, 3], [4, 7], [20, 23]]);
  });

  it("takes regular expressions, line by line, and reports bad ones", () => {
    expect(findMatches(page, "^\\w+", { regex: true }).matches).toEqual([[0, 3], [16, 19]]);
    expect(findMatches(page, "x*", { regex: true }).matches).toEqual([]); // empty matches don't count
    const bad = findMatches(page, "(", { regex: true });
    expect(bad.matches).toEqual([]);
    expect(bad.error).toBeTruthy();
  });

  it("replaces one match, with $1 in regex mode", () => {
    const text = "id=7, id=12";
    const [, second] = findMatches(text, "id=(\\d+)", { regex: true }).matches;
    expect(replacementFor(text, second, "id=(\\d+)", "#$1", { regex: true })).toBe("#12");
    expect(replacementFor(text, second, "id=12", "$1")).toBe("$1"); // plain mode: no specials
  });

  it("replaces every match", () => {
    expect(replaceAll(page, "cat", "dog", { wholeWord: true })).toEqual({ text: "dog dog catalog\nthe dog.\n", count: 3 });
    expect(replaceAll("a1 b22", "(\\w)(\\d+)", "$2$1", { regex: true })).toEqual({ text: "1a 22b", count: 2 });
    expect(replaceAll("abc", "z", "y")).toEqual({ text: "abc", count: 0 });
  });
});

describe("encoding", () => {
  it("round-trips Base64, including non-ASCII text and URL-safe input", () => {
    expect(base64Encode("héllo ✓")).toBe("aMOpbGxvIOKckw==");
    expect(base64Decode("aMOpbGxvIOKckw==")).toEqual({ ok: true, text: "héllo ✓" });
    expect(base64Decode("aMOpbGxvIOKckw")).toEqual({ ok: true, text: "héllo ✓" }); // no padding
    expect(base64Decode(base64Encode("a?b>c").replace(/\+/g, "-").replace(/\//g, "_"))).toEqual({ ok: true, text: "a?b>c" });
    expect(base64Decode(" aGk=\n")).toEqual({ ok: true, text: "hi" });
  });

  it("says when it isn't Base64 text", () => {
    expect(base64Decode("not base64!").ok).toBe(false);
    expect(base64Decode("/w==").ok).toBe(false); // the byte 0xFF isn't UTF-8 text
    expect(base64Decode("").ok).toBe(false);
  });

  it("URL-encodes and decodes", () => {
    expect(urlEncode("a b&c=é")).toBe("a%20b%26c%3D%C3%A9");
    expect(urlDecode("a%20b%26c%3D%C3%A9")).toEqual({ ok: true, text: "a b&c=é" });
    expect(urlDecode("100%").ok).toBe(false);
  });
});
