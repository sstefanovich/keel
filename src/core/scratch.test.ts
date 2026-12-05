import { describe, expect, it } from "vitest";
import {
  appendLine,
  base64Decode,
  base64Encode,
  changeCase,
  cleanTabName,
  closedTabPath,
  compareLines,
  convertTime,
  csvToMarkdown,
  formatJson,
  jsonEscape,
  jsonToYaml,
  jsonUnescape,
  jwtDecode,
  INLINE_FOR_CLAUDE,
  scratchClaudePrompt,
  parseClosedTabs,
  parseDelimited,
  urlDecode,
  urlEncode,
  yamlToJson,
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

describe("tab options and closed tabs", () => {
  it("keeps modes, colours and view options, dropping values it doesn't know", () => {
    const json = JSON.stringify({
      main: { symbols: true, mode: "markdown" },
      tabs: [{ name: "A", mode: "json", color: "blue", lines: true }, { name: "B", mode: "cobol", color: "plaid", mono: "yes" }],
    });
    const tabs = parseScratchTabs(json);
    expect(tabs.map(({ name, path, main, ...o }) => o)).toEqual([{ symbols: true, mode: "markdown" }, { mode: "json", color: "blue", lines: true }, {}]);
    expect(JSON.parse(serializeScratchTabs(tabs))).toEqual({
      main: { symbols: true, mode: "markdown" },
      tabs: [{ name: "A", lines: true, mode: "json", color: "blue" }, { name: "B" }],
    });
  });

  it("remembers closed tabs, newest first, only inside its own folder", () => {
    expect(closedTabPath("work", "A:b", new Date(1000))).toBe("scratch/.closed/A-b.1000.txt");
    const closed = [
      { name: "old", path: "scratch/.closed/old.1.txt", at: "2026-01-01T00:00:00Z" },
      { name: "new", path: "scratch/.closed/new.2.txt", at: "2026-02-01T00:00:00Z" },
      { name: "evil", path: "notes/Secret.md", at: "2026-03-01T00:00:00Z" },
      { name: "sneaky", path: "scratch/.closed/../../x.md", at: "2026-03-01T00:00:00Z" },
    ];
    const json = serializeScratchTabs(parseScratchTabs(null), closed);
    expect(parseClosedTabs(json).map((c) => c.name)).toEqual(["new", "old"]);
    expect(parseClosedTabs(json, "personal")).toEqual([]); // personal keeps its own under personal/scratch/
    expect(JSON.parse(serializeScratchTabs(parseScratchTabs(null)))).toEqual({ tabs: [] });
  });
});

describe("converters", () => {
  const b64url = (o: object) => base64Encode(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

  it("decodes a JWT and says when it expires", () => {
    const token = `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: "42", exp: 1765000000, iat: 1764990000 })}.c2ln`;
    const r = jwtDecode(`Bearer ${token}`, new Date(1764995000 * 1000));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(JSON.parse(r.text)).toEqual({ header: { alg: "HS256", typ: "JWT" }, payload: { sub: "42", exp: 1765000000, iat: 1764990000 } });
      expect(r.note).toBe(`Expires ${new Date(1765000000 * 1000).toISOString().replace(".000Z", "Z")} (in 83 minutes) · issued 83 minutes ago · signature not checked`);
    }
    expect(jwtDecode(token, new Date(1766000000 * 1000)).ok && (jwtDecode(token, new Date(1766000000 * 1000)) as { note: string }).note).toMatch(/^Expired .*\(12 days ago\)/);
    expect(jwtDecode("abc.def").ok).toBe(false);
    expect(jwtDecode("abc.def.ghi").ok).toBe(false);
  });

  it("turns JSON into YAML and back", () => {
    expect(jsonToYaml('{"a": 1, "b": [1, 2], /* c */ }')).toEqual({ ok: true, text: "a: 1\nb:\n  - 1\n  - 2" });
    expect(yamlToJson("a: 1\nb: [x, y]")).toEqual({ ok: true, text: '{\n  "a": 1,\n  "b": [\n    "x",\n    "y"\n  ]\n}' });
    expect(jsonToYaml("{oops").ok).toBe(false);
    expect(yamlToJson("a: [1, 2").ok).toBe(false);
    expect(yamlToJson("").ok).toBe(false);
  });

  it("converts Unix timestamps and dates", () => {
    expect(convertTime("1765000000")).toMatchObject({ ok: true, text: new Date(1765000000 * 1000).toISOString().replace(".000Z", "Z") });
    expect(convertTime("1765000000123")).toMatchObject({ ok: true, text: new Date(1765000000123).toISOString() });
    expect(convertTime(" 2025-12-06T05:46:40Z ")).toMatchObject({ ok: true, text: "1765000000" });
    expect(convertTime("2026")).toMatchObject({ ok: true, text: String(Date.UTC(2026, 0, 1) / 1000) });
    expect(convertTime("soon").ok).toBe(false);
  });

  it("escapes and unescapes JSON strings", () => {
    expect(jsonEscape('say "hi"\n\ttab')).toBe('"say \\"hi\\"\\n\\ttab"');
    expect(jsonUnescape('"say \\"hi\\"\\n"')).toEqual({ ok: true, text: 'say "hi"\n' });
    expect(jsonUnescape("a\\tb")).toEqual({ ok: true, text: "a\tb" }); // quotes optional
    expect(jsonUnescape('"oops').ok).toBe(false);
  });

  it("reads CSV and TSV, quotes included, and makes a markdown table", () => {
    expect(parseDelimited('x,"say ""hi"", ok"\r\n1,2\n')).toEqual([["x", 'say "hi", ok'], ["1", "2"]]);
    expect(parseDelimited("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseDelimited("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(csvToMarkdown('name,qty\n"Smith, J",2\nAna,10|x\n')).toEqual({
      ok: true,
      text: "| name     | qty   |\n| -------- | ----- |\n| Smith, J | 2     |\n| Ana      | 10\\|x |",
      note: "2 rows, 2 columns",
    });
    expect(csvToMarkdown("just words").ok).toBe(false);
  });

  it("changes case, line by line for identifiers", () => {
    expect(changeCase("user id\n  UserID\nuser-name", "camel")).toBe("userId\n  userId\nuserName");
    expect(changeCase("XMLHttpRequest", "snake")).toBe("xml_http_request");
    expect(changeCase("Hello World", "kebab")).toBe("hello-world");
    expect(changeCase("the quick-brown fox", "title")).toBe("The Quick-Brown Fox");
    expect(changeCase("MiXeD", "upper")).toBe("MIXED");
  });
});

describe("asking Claude", () => {
  it("names the file and lines, and quotes short text", () => {
    expect(scratchClaudePrompt("explain", { tab: "Payload", path: "scratch/Payload.txt", text: "x = 1", lines: [3, 4] })).toBe(
      "Explain lines 3–4 of my scratchpad tab “Payload” (`scratch/Payload.txt` in the Keel folder).\n\n```\nx = 1\n```",
    );
    expect(scratchClaudePrompt("check", { tab: "A", path: "scratch/A.txt", text: "y", lines: [2, 2] })).toMatch(/^Check line 2 of .*Don't change the file\./);
    expect(scratchClaudePrompt("tidy", { tab: "Scratch", path: "scratchpad.txt", text: "z" })).toMatch(/^Tidy up my scratchpad tab “Scratch” .*save the result back/);
  });

  it("refers to long text by file only, and keeps fences intact", () => {
    const long = "a".repeat(INLINE_FOR_CLAUDE + 1);
    expect(scratchClaudePrompt("explain", { tab: "A", path: "scratch/A.txt", text: long })).not.toContain("```");
    expect(scratchClaudePrompt("custom", { tab: "A", path: "p", text: "see ```code```" })).toContain("see ˋˋˋcodeˋˋˋ");
  });
});

describe("compare", () => {
  it("finds the lines only on each side", () => {
    expect(compareLines("a\nb\nc", "a\nB\nc\nd")).toEqual({ left: [2], right: [2, 4] });
    expect(compareLines("same\n", "same\n")).toEqual({ left: [], right: [] });
    expect(compareLines("a\nb\n", "a\nb")).toEqual({ left: [], right: [] }); // a final newline alone doesn't count
  });
});
