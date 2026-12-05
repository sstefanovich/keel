/** When a recipe was made: a `cooked:` list of dates in its frontmatter, e.g. `cooked: [2026-11-02, 2026-11-20]`. */
import { ISODate, isISODate, parseISO } from "./dates";

/** The dates in a `cooked:` value (a list, or a comma string), valid ones only, each once, oldest first. */
export function cookedDates(v: unknown): ISODate[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : v instanceof Date ? [v] : [];
  const dates = raw.map((d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).trim())).filter(isISODate);
  return [...new Set(dates)].sort();
}

/** The list with a date added (a date already there is kept once). */
export function withCooked(dates: ISODate[], date: ISODate): ISODate[] {
  return cookedDates([...dates, date]);
}

/** The list without a date. */
export function withoutCooked(dates: ISODate[], date: ISODate): ISODate[] {
  return dates.filter((d) => d !== date);
}

/** Whole days from one date to a later one. */
export function daysBetween(from: ISODate, to: ISODate): number {
  return Math.round((parseISO(to).getTime() - parseISO(from).getTime()) / 86_400_000);
}

/** How long ago a date was, in words: "today", "yesterday", "5 days ago", "2 weeks ago", "3 months ago", "over a year ago". */
export function agoText(date: ISODate, today: ISODate): string {
  const d = daysBetween(date, today);
  if (d < 0) return "in the future";
  if (d === 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.floor(d / 7)} weeks ago`;
  if (d < 365) return `${Math.floor(d / 30)} months ago`;
  return d < 730 ? "over a year ago" : `${Math.floor(d / 365)} years ago`;
}

/** "Made 3 times · last made 2 weeks ago", "Made once · yesterday", or "Not made yet". */
export function cookedSummary(dates: ISODate[], today: ISODate): string {
  if (!dates.length) return "Not made yet";
  const n = dates.length;
  const times = n === 1 ? "once" : n === 2 ? "twice" : `${n} times`;
  const last = agoText(dates[n - 1], today);
  return n === 1 ? `Made once · ${last}` : `Made ${times} · last made ${last}`;
}
