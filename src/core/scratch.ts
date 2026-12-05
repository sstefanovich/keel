/** The scratchpad: a plain-text page in the hold for transient jottings, one per space. */
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { diffLines } from "./diff";
import { PERSONAL, Space } from "./parse";

/** The work scratchpad (the original, so existing jottings stay at work). */
export const SCRATCH_PATH = "scratchpad.txt";

/** Each space jots on its own page: personal/scratchpad.txt in personal mode. */
export function scratchPath(space: Space = "work"): string {
  return space === "personal" ? `${PERSONAL}${SCRATCH_PATH}` : SCRATCH_PATH;
}

/** The page with `text` added as a new line at the end. */
export function appendLine(page: string, text: string): string {
  const body = page.replace(/\s+$/, "");
  return `${body ? `${body}\n` : ""}${text.trim()}\n`;
}

/**
 * The text an action applies to: the selection, or (with nothing selected) the whole
 * line the cursor is on. Returns what was taken and the page without it, with the gap closed.
 */
export function takeText(page: string, from: number, to: number): { taken: string; rest: string; at: number } {
  let start = Math.min(from, to);
  let end = Math.max(from, to);
  if (start === end) {
    start = page.lastIndexOf("\n", start - 1) + 1;
    const nl = page.indexOf("\n", end);
    end = nl === -1 ? page.length : nl;
  }
  const taken = page.slice(start, end).trim();
  let before = page.slice(0, start);
  let after = page.slice(end);
  // close the gap: drop the emptied line(s) rather than leaving blank space behind
  if ((before === "" || before.endsWith("\n")) && after.startsWith("\n")) after = after.slice(1);
  else if (after === "" && before.endsWith("\n")) before = before.slice(0, -1);
  return { taken, rest: before + after, at: before.length };
}

/** Non-empty lines, with any bullet or checkbox the user typed stripped. */
export function linesOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^(?:[-*+•]\s+)?(?:\[[ xX]\]\s+)?/, "").trim())
    .filter(Boolean);
}

/** A note from jotted text: first line becomes the title, the rest the body. */
export function noteFromText(text: string): { title: string; body: string } {
  const lines = text.trim().split(/\r?\n/);
  const title = (lines[0] ?? "").replace(/^#+\s*/, "").trim().slice(0, 80) || "Scratch note";
  return { title, body: lines.slice(1).join("\n").trim() };
}

// ---------- tabs ----------

/** A scratchpad tab. The first is always the original page (scratchpad.txt): quick capture's "Scratch" jots there. */
export interface ScratchTab {
  /** Shown on the tab; for extra tabs it's also the file name */
  name: string;
  /** Hold path of its text */
  path: string;
  main?: boolean;
  /** Monospace text, and Tab indents */
  mono?: boolean;
  /** Long lines scroll sideways instead of wrapping */
  nowrap?: boolean;
  /** Spaces, tabs and line ends drawn as symbols */
  symbols?: boolean;
  /** Line numbers (and fold markers) in a gutter */
  lines?: boolean;
  /** How the text is shown: plain (the default), markdown with live preview, or JSON */
  mode?: ScratchMode;
  /** A colour to tell the tab apart */
  color?: TabColor;
}

export const SCRATCH_MODES = ["markdown", "json"] as const;
export type ScratchMode = (typeof SCRATCH_MODES)[number];
export const TAB_COLORS = ["red", "orange", "yellow", "green", "blue", "purple"] as const;
export type TabColor = (typeof TAB_COLORS)[number];

/** A closed tab, kept for a while so it can be reopened. */
export interface ClosedTab {
  name: string;
  /** Where its text is kept meanwhile (a dot-folder, which the hold doesn't list) */
  path: string;
  /** ISO time it was closed */
  at: string;
}

/** How many closed tabs are kept; older ones are deleted. */
export const MAX_CLOSED = 10;

export const MAIN_TAB_NAME = "Scratch";

/** Extra tabs live in a folder beside the page: scratch/ (work) or personal/scratch/. */
export function scratchDir(space: Space = "work"): string {
  return space === "personal" ? `${PERSONAL}scratch/` : "scratch/";
}

/** The tab list, in order (the hold lists only .md files, so the tabs are recorded here). */
export function scratchManifestPath(space: Space = "work"): string {
  return `${scratchDir(space)}tabs.json`;
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A tab name tidied into something usable as a file name on any OS. */
export function cleanTabName(name: string): string {
  const s = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 60)
    .trim();
  return RESERVED.test(s) ? `${s}_` : s;
}

/** Hold path for an extra tab's text. */
export function tabPath(space: Space, name: string): string {
  return `${scratchDir(space)}${cleanTabName(name)}.txt`;
}

/** `base`, or "base 2", "base 3", … if a tab already has that name (case ignored, as file systems do). */
export function uniqueTabName(base: string, taken: string[]): string {
  const clean = cleanTabName(base) || "Tab";
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(clean.toLowerCase())) return clean;
  for (let i = 2; ; i++) if (!used.has(`${clean} ${i}`.toLowerCase())) return `${clean} ${i}`;
}

/** Where a closed tab's text waits, in case it's reopened. */
export function closedTabPath(space: Space, name: string, at: Date): string {
  return `${scratchDir(space)}.closed/${cleanTabName(name)}.${at.getTime()}.txt`;
}

type TabOptions = Pick<ScratchTab, "mono" | "nowrap" | "symbols" | "lines" | "mode" | "color">;
interface ManifestTab extends TabOptions {
  name: string;
}
interface Manifest {
  main?: TabOptions;
  tabs?: ManifestTab[];
  closed?: ClosedTab[];
}

/** A tab's options as stored: only the ones that are set, and only values Keel knows. */
function opts(t: Partial<Record<keyof TabOptions, unknown>>): TabOptions {
  const o: TabOptions = {};
  for (const k of ["mono", "nowrap", "symbols", "lines"] as const) if (t[k] === true) o[k] = true;
  if (SCRATCH_MODES.includes(t.mode as ScratchMode)) o.mode = t.mode as ScratchMode;
  if (TAB_COLORS.includes(t.color as TabColor)) o.color = t.color as TabColor;
  return o;
}

function readManifest(json: string | null): Manifest {
  try {
    const v = json ? JSON.parse(json) : {};
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {
    // a hand-broken manifest falls back to the main tab; the files themselves are untouched
  }
  return {};
}

/** Closed tabs from tabs.json, newest first. */
export function parseClosedTabs(json: string | null, space: Space = "work"): ClosedTab[] {
  const m = readManifest(json);
  const dir = `${scratchDir(space)}.closed/`;
  return (Array.isArray(m.closed) ? m.closed : [])
    .filter((c) => typeof c?.name === "string" && typeof c.path === "string" && c.path.startsWith(dir) && !c.path.includes(".."))
    .map((c) => ({ name: c.name, path: c.path, at: String(c.at ?? "") }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** The tabs from tabs.json (missing or broken: just the main page). */
export function parseScratchTabs(json: string | null, space: Space = "work"): ScratchTab[] {
  const m = readManifest(json);
  const tabs: ScratchTab[] = [{ name: MAIN_TAB_NAME, path: scratchPath(space), main: true, ...opts(m.main ?? {}) }];
  const seen = new Set([MAIN_TAB_NAME.toLowerCase()]);
  for (const t of Array.isArray(m.tabs) ? m.tabs : []) {
    const name = typeof t?.name === "string" ? cleanTabName(t.name) : "";
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    tabs.push({ name, path: tabPath(space, name), ...opts(t) });
  }
  return tabs;
}

/** tabs.json for these tabs (and the closed ones still kept). */
export function serializeScratchTabs(tabs: ScratchTab[], closed: ClosedTab[] = []): string {
  const main = tabs.find((t) => t.main);
  const m: Manifest = { tabs: tabs.filter((t) => !t.main).map((t) => ({ name: t.name, ...opts(t) })) };
  if (main && Object.keys(opts(main)).length) m.main = opts(main);
  if (closed.length) m.closed = closed;
  return `${JSON.stringify(m, null, 2)}\n`;
}

// ---------- JSON ----------

export type JsonResult = { ok: true; text: string; repaired?: boolean } | { ok: false; error: string; line?: number; col?: number; at?: number };

/** Line and column (1-based) of an offset. */
export function lineCol(text: string, at: number): { line: number; col: number } {
  const before = text.slice(0, at);
  const line = before.split("\n").length;
  return { line, col: at - before.lastIndexOf("\n") };
}

/** JSON.parse's complaint, with where it happened when the engine says. */
function parseError(text: string, e: unknown): JsonResult {
  const msg = e instanceof Error ? e.message : String(e);
  const pos = /at position (\d+)/.exec(msg);
  const error = msg.replace(/\s*(?:in JSON\s*)?at position \d+.*$/s, "").replace(/^JSON\.parse:\s*/, "") || "Not valid JSON";
  if (pos) {
    const at = Number(pos[1]);
    return { ok: false, error, at, ...lineCol(text, at) };
  }
  if (/end of (?:JSON )?(?:data|input)/i.test(msg)) return { ok: false, error, at: text.length, ...lineCol(text, text.length) };
  return { ok: false, error };
}

/**
 * Loose JSON made strict: drops // and /* *\/ comments and trailing commas, and turns
 * 'single-quoted' strings into "double-quoted" ones. Strings are left alone otherwise.
 */
export function relaxJson(text: string): string {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = "";
      while (j < n && text[j] !== c) {
        if (text[j] === "\\" && j + 1 < n) {
          // \' isn't a JSON escape; inside a double-quoted result it's just '
          s += text[j + 1] === "'" ? "'" : text.slice(j, j + 2);
          j += 2;
        } else {
          s += c === "'" && text[j] === '"' ? '\\"' : text[j];
          j++;
        }
      }
      out += `"${s}"`;
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
    } else if (c === ",") {
      let j = i + 1;
      // a comma followed (past spaces and comments) by a closing bracket goes
      for (;;) {
        while (j < n && /\s/.test(text[j])) j++;
        if (text[j] === "/" && text[j + 1] === "/") while (j < n && text[j] !== "\n") j++;
        else if (text[j] === "/" && text[j + 1] === "*") {
          const end = text.indexOf("*/", j + 2);
          j = end === -1 ? n : end + 2;
        } else break;
      }
      if (text[j] !== "}" && text[j] !== "]") out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort((a, b) => a.localeCompare(b))
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  return v;
}

/**
 * Re-indents JSON (`indent` 0 squeezes it onto one line). Comments, trailing commas and
 * single quotes are fixed on the way (`repaired`); anything else wrong is reported with its line and column.
 */
export function formatJson(text: string, { indent = 2, sort = false }: { indent?: number; sort?: boolean } = {}): JsonResult {
  const src = text.trim();
  if (!src) return { ok: false, error: "Nothing to format" };
  let value: unknown;
  let repaired = false;
  try {
    value = JSON.parse(src);
  } catch (e) {
    try {
      value = JSON.parse(relaxJson(src));
      repaired = true;
    } catch {
      // report the original problem, where the user can see it
      const r = parseError(src, e);
      const lead = text.length - text.trimStart().length;
      return r.ok || r.at === undefined ? r : { ...r, at: r.at + lead, ...lineCol(text, r.at + lead) };
    }
  }
  if (sort) value = sortKeys(value);
  const out = JSON.stringify(value, null, indent);
  return repaired ? { ok: true, text: out, repaired } : { ok: true, text: out };
}

/**
 * What's wrong with strict JSON, and where (null when it's valid). `fixable` when it's only
 * comments, trailing commas or single quotes, which Format repairs.
 */
export function checkJson(text: string): null | { error: string; at: number; fixable: boolean } {
  if (!text.trim()) return null;
  try {
    JSON.parse(text);
    return null;
  } catch (e) {
    const r = parseError(text, e);
    let fixable = false;
    try {
      JSON.parse(relaxJson(text));
      fixable = true;
    } catch {
      // a real error
    }
    return { error: r.ok ? "Not valid JSON" : r.error, at: !r.ok && r.at !== undefined ? r.at : text.length, fixable };
  }
}

/** True when the page as a whole is a JSON object or array (for the footer's "JSON ✓"). */
export function looksLikeJson(text: string): "valid" | "invalid" | null {
  const t = text.trim();
  if (!/^[[{]/.test(t)) return null;
  try {
    JSON.parse(t);
    return "valid";
  } catch {
    return "invalid";
  }
}

// ---------- line tools ----------

const splitKeepEnd = (text: string) => {
  const end = /\n$/.test(text) ? "\n" : "";
  return { lines: (end ? text.slice(0, -1) : text).split("\n"), end };
};

/** Lines sorted A→Z (numbers in numeric order, case ignored); `desc` for Z→A. */
export function sortLines(text: string, desc = false): string {
  const { lines, end } = splitKeepEnd(text);
  const cmp = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
  lines.sort((a, b) => (desc ? cmp(b, a) : cmp(a, b)));
  return lines.join("\n") + end;
}

/** Each line once, first occurrence kept (blank lines are kept). */
export function uniqueLines(text: string): string {
  const { lines, end } = splitKeepEnd(text);
  const seen = new Set<string>();
  return (
    lines
      .filter((l) => {
        if (!l.trim()) return true;
        if (seen.has(l)) return false;
        seen.add(l);
        return true;
      })
      .join("\n") + end
  );
}

/** Trailing spaces gone and runs of blank lines squeezed to one. */
export function tidyLines(text: string): string {
  return text.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
}

// ---------- encoding ----------

export type Converted = { ok: true; text: string; note?: string } | { ok: false; error: string };

/** Base64 of the text's UTF-8 bytes. */
export function base64Encode(text: string): string {
  let bin = "";
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Text from Base64 (or its URL-safe form, padding optional), which must decode to UTF-8 text. */
export function base64Decode(text: string): Converted {
  const s = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!s) return { ok: false, error: "Nothing to decode" };
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.replace(/=+$/, "").length % 4 === 1) return { ok: false, error: "Not Base64" };
  try {
    const bin = atob(s.replace(/=+$/, "").padEnd(Math.ceil(s.replace(/=+$/, "").length / 4) * 4, "="));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { ok: false, error: "That's Base64 for binary data, not text" };
  }
}

/** Percent-encoded, as for a value in a URL. */
export function urlEncode(text: string): string {
  return encodeURIComponent(text);
}

/** Percent-encoding undone (`+` stays a plus). */
export function urlDecode(text: string): Converted {
  try {
    return { ok: true, text: decodeURIComponent(text) };
  } catch {
    return { ok: false, error: "Has a % that isn't followed by a valid code" };
  }
}

/** "in 3 hours" / "2 days ago" */
function relative(ms: number): string {
  const s = Math.abs(ms) / 1000;
  const [n, unit] = s < 90 ? [Math.round(s), "second"] : s < 5400 ? [Math.round(s / 60), "minute"] : s < 129600 ? [Math.round(s / 3600), "hour"] : [Math.round(s / 86400), "day"];
  const span = `${n} ${unit}${n === 1 ? "" : "s"}`;
  return ms >= 0 ? `in ${span}` : `${span} ago`;
}

/** A JWT's header and payload as JSON (the signature isn't checked), and when it expires. */
export function jwtDecode(token: string, now = new Date()): Converted {
  const parts = token.trim().replace(/^Bearer\s+/i, "").split(".");
  if (parts.length !== 3) return { ok: false, error: "Not a JWT: that's three Base64 parts separated by dots" };
  let header: unknown;
  let payload: Record<string, unknown>;
  try {
    const part = (p: string) => {
      const r = base64Decode(p);
      if (!r.ok) throw new Error(r.error);
      return JSON.parse(r.text);
    };
    header = part(parts[0]);
    payload = part(parts[1]);
  } catch {
    return { ok: false, error: "Not a JWT: its parts aren't Base64-encoded JSON" };
  }
  const when = (k: string) => (typeof payload[k] === "number" ? new Date((payload[k] as number) * 1000) : null);
  const exp = when("exp");
  const iat = when("iat");
  const notes = [
    exp ? `${exp < now ? "Expired" : "Expires"} ${exp.toISOString().replace(".000Z", "Z")} (${relative(exp.getTime() - now.getTime())})` : "No expiry",
    iat ? `issued ${relative(iat.getTime() - now.getTime())}` : "",
    "signature not checked",
  ];
  return { ok: true, text: JSON.stringify({ header, payload }, null, 2), note: notes.filter(Boolean).join(" · ") };
}

/** JSON (comments and trailing commas allowed) as YAML. */
export function jsonToYaml(text: string): Converted {
  const f = formatJson(text, { indent: 0 });
  if (!f.ok) return { ok: false, error: `Not valid JSON: ${f.error}${f.line ? ` (line ${f.line}, column ${f.col})` : ""}` };
  return { ok: true, text: stringifyYaml(JSON.parse(f.text)).replace(/\n$/, "") };
}

/** YAML as pretty-printed JSON. */
export function yamlToJson(text: string): Converted {
  try {
    const v = parseYaml(text);
    if (v === undefined || v === null) return { ok: false, error: "Nothing to convert" };
    return { ok: true, text: JSON.stringify(v, null, 2) };
  } catch (e) {
    return { ok: false, error: `Not valid YAML: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}` };
  }
}

/**
 * A Unix timestamp (seconds, or milliseconds when 12+ digits) as an ISO date in UTC, or a date
 * as a Unix timestamp in seconds.
 */
export function convertTime(text: string): Converted {
  const s = text.trim();
  if (/^-?\d{9,13}(\.\d+)?$/.test(s)) {
    const n = Number(s);
    const ms = s.replace(/^-/, "").split(".")[0].length >= 12 ? n : n * 1000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return { ok: false, error: "That's out of range for a date" };
    return { ok: true, text: d.toISOString().replace(".000Z", "Z"), note: `${ms === n ? "Milliseconds" : "Seconds"} since 1970 · ${d.toLocaleString()} your time` };
  }
  const t = Date.parse(s);
  if (Number.isNaN(t)) return { ok: false, error: "Not a date or a Unix timestamp" };
  return { ok: true, text: String(Math.floor(t / 1000)), note: `${new Date(t).toISOString().replace(".000Z", "Z")} in seconds since 1970` };
}

/** The text as a JSON string literal, quotes included. */
export function jsonEscape(text: string): string {
  return JSON.stringify(text);
}

/** A JSON string literal (quotes optional) back to the text it stands for. */
export function jsonUnescape(text: string): Converted {
  const s = text.trim();
  try {
    const v = JSON.parse(/^"[\s\S]*"$/.test(s) ? s : `"${s}"`);
    if (typeof v === "string") return { ok: true, text: v };
  } catch {
    // reported below
  }
  return { ok: false, error: "Not an escaped JSON string" };
}

/** Rows of comma-, semicolon- or tab-separated values (tabs when pasted from a spreadsheet); quotes respected. */
export function parseDelimited(text: string): string[][] {
  const first = text.split("\n", 1)[0];
  const count = (c: string) => first.split(c).length - 1;
  const delim = count("\t") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((f) => f.trim()));
}

/** CSV or TSV as a markdown table, the first row as its header. */
export function csvToMarkdown(text: string): Converted {
  const rows = parseDelimited(text.trim());
  const cols = Math.max(0, ...rows.map((r) => r.length));
  if (!rows.length || cols < 2) return { ok: false, error: "Needs rows of comma- or tab-separated values" };
  const cells = rows.map((r) => Array.from({ length: cols }, (_, i) => (r[i] ?? "").trim().replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>")));
  const widths = Array.from({ length: cols }, (_, i) => Math.max(3, ...cells.map((r) => r[i].length)));
  const line = (r: string[]) => `| ${r.map((c, i) => c.padEnd(widths[i])).join(" | ")} |`;
  const rule = `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`;
  return { ok: true, text: [line(cells[0]), rule, ...cells.slice(1).map(line)].join("\n"), note: `${rows.length - 1} row${rows.length === 2 ? "" : "s"}, ${cols} columns` };
}

export const CASES = ["camel", "snake", "kebab", "upper", "lower", "title"] as const;
export type TextCase = (typeof CASES)[number];

/** The words in an identifier or phrase: "userID", "user_id", "user-id" and "User ID" all give user, id. */
function wordsOf(s: string): string[] {
  return s
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

/** The text in another case; camel, snake and kebab work line by line, keeping indentation. */
export function changeCase(text: string, to: TextCase): string {
  if (to === "upper") return text.toUpperCase();
  if (to === "lower") return text.toLowerCase();
  if (to === "title") return text.toLowerCase().replace(/(^|[\s\-_/("'])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  const join = (w: string[]) =>
    to === "snake" ? w.join("_") : to === "kebab" ? w.join("-") : w.map((x, i) => (i ? x[0].toUpperCase() + x.slice(1) : x)).join("");
  return text
    .split("\n")
    .map((line) => line.replace(/^(\s*)(.*?)(\s*)$/, (_, a: string, body: string, z: string) => a + join(wordsOf(body)) + z))
    .join("\n");
}

// ---------- Claude ----------

/** Selections up to this long go to Claude inline; longer ones only by file and line numbers. */
export const INLINE_FOR_CLAUDE = 6000;

/**
 * A question for the Claude panel about a scratchpad tab, or `lines` [first, last] of it. It names
 * the file (Claude can read it, and for "tidy" write it back) and quotes the text when it's short.
 */
export function scratchClaudePrompt(
  ask: "explain" | "check" | "tidy" | "custom",
  { tab, path, text, lines }: { tab: string; path: string; text: string; lines?: [number, number] },
): string {
  const file = `my scratchpad tab “${tab}” (\`${path}\` in the Keel folder)`;
  const where = lines ? `${lines[0] === lines[1] ? `line ${lines[0]}` : `lines ${lines[0]}–${lines[1]}`} of ${file}` : file;
  // a ``` inside the text would end the quote early
  const quoted = text.length <= INLINE_FOR_CLAUDE ? `\n\n\`\`\`\n${text.replace(/```/g, "ˋˋˋ")}\n\`\`\`` : "";
  if (ask === "explain") return `Explain ${where}.${quoted}`;
  if (ask === "check") return `Check ${where} for mistakes or problems, and say how to fix them. Don't change the file.${quoted}`;
  if (ask === "tidy") return `Tidy up ${where}: fix formatting, spelling and structure without changing the meaning, and save the result back to that file (plain text, same place).${quoted}`;
  return `About ${where}:${quoted}\n\n`;
}

// ---------- compare ----------

/** Lines (1-based) only in `a`, and only in `b`, for highlighting two tabs side by side. */
export function compareLines(a: string, b: string): { left: number[]; right: number[] } {
  const left: number[] = [];
  const right: number[] = [];
  let l = 1;
  let r = 1;
  // one tab ending with a newline and the other not isn't worth a highlighted empty line
  const end = (s: string) => s.replace(/\r?\n$/, "");
  for (const d of diffLines(end(a), end(b))) {
    if (d.kind === "same") {
      l++;
      r++;
    } else if (d.kind === "del") left.push(l++);
    else right.push(r++);
  }
  return { left, right };
}
