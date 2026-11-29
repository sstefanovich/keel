// Sharing things out of Keel: each kind of file written out as a plain-text email, and the links
// that draft one in a mail app or webmail. The Share button (ShareButton.tsx) offers the choices.

import { BookStatus } from "../core/hold";
import { ParsedFile } from "../core/parse";
import { bookAuthor } from "./books";
import { recipeEmail } from "./recipes";

export interface ShareText {
  subject: string;
  body: string;
}

/** Past this length some mail apps cut a mailto: link short, so the text goes on the clipboard instead. */
export const MAILTO_MAX = 2000;
/** Webmail compose links take more, but browsers and servers still balk at very long URLs. */
export const WEBMAIL_MAX = 7000;

/** A mailto: link that drafts the email; `undefined` body leaves it empty. */
export function mailtoUrl(subject: string, body?: string): string {
  const q = [`subject=${encodeURIComponent(subject)}`];
  if (body != null) q.push(`body=${encodeURIComponent(body.replace(/\r?\n/g, "\r\n"))}`);
  return `mailto:?${q.join("&")}`;
}

export type Webmail = "gmail" | "outlook";

/** A compose link for Gmail or Outlook.com in the browser; `undefined` body leaves it empty. */
export function webmailUrl(service: Webmail, subject: string, body?: string): string {
  const enc = encodeURIComponent;
  if (service === "gmail") {
    return `https://mail.google.com/mail/?view=cm&fs=1&su=${enc(subject)}${body != null ? `&body=${enc(body)}` : ""}`;
  }
  return `https://outlook.live.com/mail/0/deeplink/compose?subject=${enc(subject)}${body != null ? `&body=${enc(body)}` : ""}`;
}

/** A checklist: what's still on it (ticked items left out). */
export function listEmail(f: ParsedFile): ShareText {
  const open = f.tasks.filter((t) => t.status === "open" && t.text.trim());
  const lines = open.length ? open.map((t) => `- ${t.text.trim()}`) : ["(Nothing on it right now.)"];
  return { subject: f.title, body: [f.title, "", ...lines].join("\n") + "\n" };
}

/** "★★★★☆" for 1–5, else "". */
export function starText(n: number): string {
  const r = Math.max(0, Math.min(5, Math.round(n)));
  return r ? "★".repeat(r) + "☆".repeat(5 - r) : "";
}

function bookLine(f: ParsedFile, rating: number): string {
  const author = bookAuthor(f);
  const stars = starText(rating);
  return `${f.title}${author ? `, by ${author}` : ""}${stars ? `  ${stars}` : ""}`;
}

/** One book, as a recommendation: title, author, facts, your rating and a link. Your notes stay out. */
export function bookEmail(f: ParsedFile, rating = 0): ShareText {
  const fm = f.frontmatter;
  const author = bookAuthor(f);
  const out = [f.title];
  if (author) out.push(`by ${author}`);
  const facts = [fm.year && String(fm.year), fm.pages && `${fm.pages} pages`, fm.isbn && `ISBN ${fm.isbn}`].filter(Boolean).join(" · ");
  if (facts) out.push(facts);
  if (rating) out.push("", `My rating: ${starText(rating)}`);
  if (typeof fm.link === "string" && fm.link) out.push("", fm.link);
  return { subject: `Book: ${f.title}${author ? ` by ${author}` : ""}`, body: out.join("\n") + "\n" };
}

const STATUS_HEADING: Record<BookStatus, string> = { reading: "READING", "to-read": "TO READ", read: "READ" };

/** Several books (a shelf, or what's shown), grouped by where they stand. */
export function booksEmail(title: string, books: ParsedFile[], statusOf: (f: ParsedFile) => BookStatus, ratingOf: (f: ParsedFile) => number): ShareText {
  const out = [title, ""];
  const groups = (["reading", "to-read", "read"] as BookStatus[]).map((s) => [s, books.filter((f) => statusOf(f) === s)] as const).filter(([, fs]) => fs.length);
  for (const [s, fs] of groups) {
    if (groups.length > 1) out.push(STATUS_HEADING[s]);
    for (const f of fs) out.push(`- ${bookLine(f, s === "read" ? ratingOf(f) : 0)}`);
    out.push("");
  }
  return { subject: title, body: out.join("\n").trim() + "\n" };
}

/** Every recipe of a collection, written out one after another. */
export function recipesEmail(collection: string, recipes: ParsedFile[]): ShareText {
  const parts = recipes.map((f) => recipeEmail(f).body.trim());
  const contents = recipes.length > 1 ? ["", ...recipes.map((f) => `- ${f.title}`), ""] : [""];
  return { subject: `Recipes: ${collection}`, body: [collection, ...contents, ...parts.flatMap((p) => ["----------", "", p, ""])].join("\n").trim() + "\n" };
}

/** A note or meeting: its text as written (the title line and photos left out), meetings with date and attendees. */
export function noteEmail(f: ParsedFile): ShareText {
  const lines = f.body.split(/\r?\n/);
  if (lines[0] && /^#\s/.test(lines[0])) lines.shift();
  const text = lines
    .filter((l) => !/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const out = [f.title];
  if (f.kind === "meeting") {
    const fm = f.frontmatter;
    const who = Array.isArray(fm.attendees) ? fm.attendees.map(String).join(", ") : typeof fm.attendees === "string" ? fm.attendees : "";
    const facts = [f.date ?? (fm.date ? String(fm.date) : ""), who && `Attendees: ${who}`].filter(Boolean);
    if (facts.length) out.push(facts.join("   "));
  }
  if (text) out.push("", text);
  return { subject: f.title, body: out.join("\n") + "\n" };
}

/** What Share sends for a file of this kind, or undefined where sharing doesn't fit (logs, charts…). */
export function fileShareText(f: ParsedFile, rating = 0): ShareText | undefined {
  switch (f.kind) {
    case "recipe":
      return recipeEmail(f);
    case "list":
      return listEmail(f);
    case "book":
      return bookEmail(f, rating);
    case "note":
    case "meeting":
      return noteEmail(f);
    default:
      return undefined;
  }
}
