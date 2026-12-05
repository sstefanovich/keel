/**
 * Waypoints: bookmarks kept as markdown, one collection per file (`bookmarks/Azure.md`,
 * `personal/bookmarks/Travel.md`), one link per line:
 *
 *   - [Container Apps pricing](https://azure.microsoft.com/…) #azure #pricing @portal-rebuild — compare with AKS @added(2026-01-05)
 *
 * Tags are `#words`, `@project` ties it to a project's Chart, text after " — " is a note.
 */
import { ISODate, isISODate, toISO } from "./dates";

/** Where a collection goes when nothing says otherwise (quick capture, loose browser bookmarks). */
export const INBOX = "Inbox";

export interface WaypointFields {
  title: string;
  url: string;
  tags: string[];
  /** @project / @client keys, lowercased */
  mentions: string[];
  note: string;
  added?: ISODate;
}

export interface Waypoint extends WaypointFields {
  /** The collection's file */
  file: string;
  /** The collection's name (the file's name) */
  collection: string;
  /** 0-based line in the file */
  line: number;
  raw: string;
}

const LINE_RE = /^\s*[-*+]\s+\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)(.*)$/;
const TAG_RE = /(?:^|\s)#([\p{L}\p{N}][\p{L}\p{N}_/-]*)/gu;
const MENTION_RE = /(?:^|\s)@([\w-]+(?:\.[\w-]+)*(?:\/[\w-]+(?:\.[\w-]+)*)?)(?![\w(])/g;
const ADDED_RE = /(?:^|\s)@added\((\d{4}-\d{2}-\d{2})\)/;

/** A waypoint line's parts, or null when the line isn't one. */
export function parseWaypointLine(line: string): WaypointFields | null {
  const m = line.match(LINE_RE);
  if (!m) return null;
  // "- [ ](…)" / "- [x](…)" would read as a checkbox elsewhere; still a link here
  const title = m[1].replace(/\\(.)/g, "$1").trim();
  const url = m[2].trim();
  let rest = m[3];
  const added = rest.match(ADDED_RE)?.[1];
  rest = rest.replace(ADDED_RE, " ");
  const dash = rest.search(/\s[—–]\s|\s[—–]$/);
  const head = dash >= 0 ? rest.slice(0, dash) : rest;
  const note = dash >= 0 ? rest.slice(dash).replace(/^\s*[—–]\s*/, "").trim() : "";
  const tags = [...head.matchAll(TAG_RE)].map((t) => t[1].toLowerCase());
  const mentions = [...head.matchAll(MENTION_RE)].map((t) => t[1].toLowerCase());
  // words before the note that aren't tags or mentions are kept as the note's start
  const loose = head.replace(TAG_RE, " ").replace(MENTION_RE, " ").replace(/\s+/g, " ").trim();
  return {
    title: title || url,
    url,
    tags: unique(tags),
    mentions: unique(mentions),
    note: [loose, note].filter(Boolean).join(" — "),
    added: added && isISODate(added) ? added : undefined,
  };
}

/** The line for a waypoint. */
export function formatWaypoint(w: WaypointFields): string {
  const title = oneLine(w.title || hostOf(w.url)).replace(/([[\]\\])/g, "\\$1");
  const url = w.url.trim().replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
  const parts = [`- [${title}](${url})`];
  for (const t of unique(w.tags.map(tagSlug).filter(Boolean))) parts.push(`#${t}`);
  for (const m of unique(w.mentions.map((m) => m.toLowerCase()).filter(Boolean))) parts.push(`@${m}`);
  const note = oneLine(w.note);
  if (note) parts.push(`— ${note}`);
  if (w.added) parts.push(`@added(${w.added})`);
  return parts.join(" ");
}

/** "Azure DevOps" → "azure-devops": a folder or typed word as a tag. */
export function tagSlug(s: string): string {
  return s
    .trim()
    .replace(/^#/, "")
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^\p{L}\p{N}/-]/gu, "")
    .replace(/-*\/-*/g, "/")
    .replace(/-+/g, "-")
    .replace(/^[-/]+|[-/]+$/g, "");
}

/** Words typed as tags ("azure, #pricing dev ops") as tags. */
export function parseTags(s: string): string[] {
  return unique(s.split(/[\s,]+/).map(tagSlug).filter(Boolean));
}

/** The same address however it was written: for spotting duplicates. */
export function urlKey(url: string): string {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `${host}${u.port ? `:${u.port}` : ""}${path}${u.search}${u.hash}`;
  } catch {
    return url.trim().toLowerCase().replace(/\/+$/, "");
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Web links only: browsers also keep javascript: bookmarklets and their own settings pages. */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\/[^\s/]+/i.test(url.trim());
}

/** What quick capture and the add box take: "https://… #tag @project a note". */
export function parseWaypointInput(text: string): { url: string; tags: string[]; mentions: string[]; note: string } | null {
  const m = text.trim().match(/^(https?:\/\/\S+)\s*(.*)$/i);
  if (!m) return null;
  const rest = m[2];
  const tags = [...rest.matchAll(TAG_RE)].map((t) => t[1].toLowerCase());
  const mentions = [...rest.matchAll(MENTION_RE)].map((t) => t[1].toLowerCase());
  const note = rest.replace(TAG_RE, " ").replace(MENTION_RE, " ").replace(/^\s*[—–-]\s*/, "").replace(/\s+/g, " ").trim();
  return { url: m[1], tags: unique(tags), mentions: unique(mentions), note };
}

// ---------- browsers ----------

/** A bookmark as a browser keeps it: its folders from the top (below the bar / other bookmarks). */
export interface BrowserBookmark {
  title: string;
  url: string;
  folders: string[];
  added?: ISODate;
}

interface ChromiumNode {
  type?: string;
  name?: string;
  url?: string;
  date_added?: string;
  children?: ChromiumNode[];
}

/** Chromium keeps times as microseconds since 1601-01-01 (UTC). */
export function chromiumDate(v?: string): ISODate | undefined {
  const us = Number(v);
  if (!Number.isFinite(us) || us <= 0) return undefined;
  const ms = us / 1000 - 11_644_473_600_000;
  return ms > 0 ? toISO(new Date(ms)) : undefined;
}

/** Every web bookmark in a Chromium "Bookmarks" file (Edge, Chrome, Brave…). */
export function chromiumBookmarks(json: string): BrowserBookmark[] {
  let data: { roots?: Record<string, ChromiumNode> };
  try {
    data = JSON.parse(json);
  } catch {
    return [];
  }
  const out: BrowserBookmark[] = [];
  const walk = (n: ChromiumNode, folders: string[]) => {
    if (n.type === "url" && n.url && isWebUrl(n.url)) {
      out.push({ title: (n.name ?? "").trim() || hostOf(n.url), url: n.url, folders, added: chromiumDate(n.date_added) });
    }
    for (const c of n.children ?? []) walk(c, c.type === "folder" ? [...folders, (c.name ?? "").trim()].filter(Boolean) : folders);
  };
  // the roots (Favorites bar, Other favorites, Mobile) aren't folders the owner made
  for (const root of Object.values(data.roots ?? {})) if (root && typeof root === "object") walk(root, []);
  return out;
}

/** Where an imported bookmark goes: its top folder is the collection, the folders under that are tags. */
export function placeBookmark(b: BrowserBookmark): { collection: string; tags: string[] } {
  const [top, ...rest] = b.folders;
  return { collection: top ? collectionName(top) : INBOX, tags: rest.map(tagSlug).filter(Boolean) };
}

/** A name that works as a file name. */
export function collectionName(s: string): string {
  return s.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || INBOX;
}

export interface ImportPlan {
  /** New lines per collection */
  add: Map<string, WaypointFields[]>;
  /** How many new */
  count: number;
  /** Already kept (or repeated within the import) */
  duplicates: number;
}

/** What an import adds: bookmarks whose address isn't already kept, each once, placed by its folders. */
export function planImport(have: { url: string }[], incoming: BrowserBookmark[]): ImportPlan {
  const seen = new Set(have.map((w) => urlKey(w.url)));
  const add = new Map<string, WaypointFields[]>();
  let count = 0;
  let duplicates = 0;
  for (const b of incoming) {
    const key = urlKey(b.url);
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    const { collection, tags } = placeBookmark(b);
    const list = add.get(collection) ?? [];
    list.push({ title: b.title, url: b.url, tags, mentions: [], note: "", added: b.added });
    add.set(collection, list);
    count++;
  }
  return { add, count, duplicates };
}

/** A query's words all found in a waypoint's title, address, tags, mentions or note. */
export function matchesWaypoint(w: WaypointFields, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${w.title} ${w.url} ${w.tags.map((t) => `#${t}`).join(" ")} ${w.mentions.map((m) => `@${m}`).join(" ")} ${w.note}`.toLowerCase();
  return words.every((x) => hay.includes(x));
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
