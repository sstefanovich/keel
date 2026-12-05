/** The scratchpad: a plain-text page in the hold for transient jottings, one per space. */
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
}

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

interface ManifestTab {
  name: string;
  mono?: boolean;
  nowrap?: boolean;
}
interface Manifest {
  main?: Omit<ManifestTab, "name">;
  tabs?: ManifestTab[];
}

const opts = (t: { mono?: boolean; nowrap?: boolean }) => ({ ...(t.mono ? { mono: true } : {}), ...(t.nowrap ? { nowrap: true } : {}) });

/** The tabs from tabs.json (missing or broken: just the main page). */
export function parseScratchTabs(json: string | null, space: Space = "work"): ScratchTab[] {
  let m: Manifest = {};
  try {
    const v = json ? JSON.parse(json) : {};
    if (v && typeof v === "object" && !Array.isArray(v)) m = v;
  } catch {
    // a hand-broken manifest falls back to the main tab; the files themselves are untouched
  }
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

/** tabs.json for these tabs. */
export function serializeScratchTabs(tabs: ScratchTab[]): string {
  const main = tabs.find((t) => t.main);
  const m: Manifest = { tabs: tabs.filter((t) => !t.main).map((t) => ({ name: t.name, ...opts(t) })) };
  if (main && (main.mono || main.nowrap)) m.main = opts(main);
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

// ---------- find & replace ----------

export interface FindOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
}

/** Stop counting past this many matches (a one-letter search in a huge page). */
export const MAX_MATCHES = 10_000;

/**
 * The search as a RegExp, or the reason it isn't one: global for finding, or `sticky` (only at
 * lastIndex, and not global, which would make replace() start from 0) for replacing one match.
 */
function searchRegex(query: string, o: FindOptions, sticky = false): RegExp | string {
  let src = o.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (o.wholeWord) src = `\\b(?:${src})\\b`;
  try {
    return new RegExp(src, `${sticky ? "y" : "g"}${o.matchCase ? "" : "i"}m`);
  } catch (e) {
    return e instanceof Error ? e.message.replace(/^Invalid regular expression: /, "") : "Not a valid pattern";
  }
}

/** Where `query` occurs: [start, end) pairs, empty matches skipped. `error` for a bad pattern. */
export function findMatches(text: string, query: string, o: FindOptions = {}): { matches: [number, number][]; error?: string } {
  if (!query) return { matches: [] };
  const re = searchRegex(query, o);
  if (typeof re === "string") return { matches: [], error: re };
  const matches: [number, number][] = [];
  for (let m = re.exec(text); m && matches.length < MAX_MATCHES; m = re.exec(text)) {
    if (m[0] === "") {
      re.lastIndex++;
      continue;
    }
    matches.push([m.index, m.index + m[0].length]);
  }
  return { matches };
}

/** What the match at [start, end) becomes: `$1`, `$&` and so on work in regex mode. */
export function replacementFor(text: string, [start, end]: [number, number], query: string, replacement: string, o: FindOptions = {}): string {
  if (!o.regex) return replacement;
  const re = searchRegex(query, o, true);
  if (typeof re === "string") return replacement;
  re.lastIndex = start;
  const out = text.replace(re, replacement);
  return out.slice(start, out.length - (text.length - end));
}

/** Every match replaced. */
export function replaceAll(text: string, query: string, replacement: string, o: FindOptions = {}): { text: string; count: number } {
  const { matches } = findMatches(text, query, o);
  let out = "";
  let at = 0;
  for (const m of matches) {
    out += text.slice(at, m[0]) + replacementFor(text, m, query, replacement, o);
    at = m[1];
  }
  return { text: out + text.slice(at), count: matches.length };
}

// ---------- encoding ----------

export type Converted = { ok: true; text: string } | { ok: false; error: string };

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
