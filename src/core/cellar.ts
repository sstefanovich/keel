// The Cellar (things you taste: coffee, wine, tea, …) and the Stores (what's in the cupboard).

// ---------- Cellar ----------

/** What a Cellar entry is. Each kind names its maker its own way and has a few fields of its own. */
export interface CellarCategory {
  key: string;
  label: string;
  /** What the maker is called: roaster, producer, brewery… */
  maker: string;
  /** Frontmatter fields shown for this kind, [key, label, placeholder]. */
  fields: readonly (readonly [string, string, string])[];
}

export const CELLAR_CATEGORIES: readonly CellarCategory[] = [
  {
    key: "coffee",
    label: "Coffee",
    maker: "Roaster",
    fields: [
      ["origin", "Origin", "Ethiopia, Yirgacheffe"],
      ["process", "Process", "Washed"],
      ["roast", "Roast", "Light"],
      ["variety", "Variety", "Gesha, Bourbon"],
      ["brew", "Brewed as", "Pour-over"],
    ],
  },
  {
    key: "wine",
    label: "Wine",
    maker: "Producer",
    fields: [
      ["style", "Style", "Red"],
      ["grape", "Grape", "Pinot Noir"],
      ["region", "Region", "Willamette Valley"],
      ["vintage", "Vintage", "2021"],
    ],
  },
  {
    key: "tea",
    label: "Tea",
    maker: "Brand",
    fields: [
      ["type", "Type", "Oolong"],
      ["origin", "Origin", "Taiwan"],
    ],
  },
  {
    key: "beer",
    label: "Beer",
    maker: "Brewery",
    fields: [
      ["style", "Style", "IPA"],
      ["abv", "ABV", "6.5%"],
    ],
  },
  {
    key: "spirits",
    label: "Spirits",
    maker: "Distillery",
    fields: [
      ["type", "Type", "Bourbon"],
      ["age", "Age", "12 years"],
      ["region", "Region", "Kentucky"],
    ],
  },
  { key: "other", label: "Other", maker: "Maker", fields: [] },
];

const OTHER = CELLAR_CATEGORIES[CELLAR_CATEGORIES.length - 1];

/** The category a `category:` value names (anything unknown is "Other"). */
export function cellarCategory(value: unknown): CellarCategory {
  const v = String(value ?? "").trim().toLowerCase();
  return CELLAR_CATEGORIES.find((c) => c.key === v || c.label.toLowerCase() === v) ?? OTHER;
}

/** Would you buy it again? */
export type Verdict = "yes" | "maybe" | "no";
export const VERDICTS: readonly (readonly [Verdict, string])[] = [
  ["yes", "Buy again"],
  ["maybe", "Maybe"],
  ["no", "Pass"],
];

export function verdictOf(value: unknown): Verdict | undefined {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "yes" || v === "true") return "yes";
  if (v === "no" || v === "false") return "no";
  return v === "maybe" ? "maybe" : undefined;
}

// ---------- Stores ----------

/** How much of something is left. */
export type Stock = "stocked" | "low" | "out";
export const STOCKS: readonly (readonly [Stock, string])[] = [
  ["stocked", "Stocked"],
  ["low", "Low"],
  ["out", "Out"],
];

/**
 * One thing kept in the stores: a line like "- Smoked paprika · low · Penzeys". The name may be a
 * markdown link to the page you reorder it from; "stocked" isn't written.
 */
export interface StockItem {
  name: string;
  link?: string;
  status: Stock;
  vendor?: string;
}

export interface StockLine extends StockItem {
  /** Line number in the file. */
  line: number;
  /** The line as it is on disk (to check nothing changed before editing it). */
  raw: string;
  /** The heading it's under (below the title), if any: "Whole", "Ground", … */
  group?: string;
}

export interface Vendor {
  name: string;
  url?: string;
}

/** The section of a stores file that lists where things are bought. */
export const VENDORS_HEADING = "Vendors";
const SEP = " · ";
const LINK = /^\[([^\]]+)\]\(<?([^)>\s]+)>?\)$/;

export function parseStockLine(line: string): StockItem | null {
  const m = /^\s*[-*+]\s+(?!\[[ xX]\])(.+?)\s*$/.exec(line);
  if (!m) return null;
  const [first, ...rest] = m[1].split(/\s+·\s+/);
  const link = LINK.exec(first.trim());
  const item: StockItem = { name: (link ? link[1] : first).trim(), status: "stocked" };
  if (link) item.link = link[2];
  for (const part of rest) {
    const p = part.trim();
    const s = p.toLowerCase();
    if (s === "stocked" || s === "low" || s === "out") item.status = s;
    else if (p && !item.vendor) item.vendor = p;
  }
  return item.name ? item : null;
}

export function formatStockLine(item: StockItem): string {
  const name = item.name.replace(/\s+/g, " ").replace(/\s·\s/g, " ").trim();
  const parts = [item.link ? `[${name}](${item.link})` : name];
  if (item.status !== "stocked") parts.push(item.status);
  if (item.vendor?.trim()) parts.push(item.vendor.trim());
  return `- ${parts.join(SEP)}`;
}

/** Everything in a stores file: its items (not under Vendors) and its vendors. */
export function parseStores(content: string): { items: StockLine[]; vendors: Vendor[] } {
  const lines = content.split(/\r?\n/);
  const items: StockLine[] = [];
  const vendors: Vendor[] = [];
  let i = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, n) => n > 0 && l.trim() === "---");
    i = end === -1 ? 0 : end + 1;
  }
  let inVendors = false;
  let group: string | undefined;
  let inFence = false;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(```|~~~)/.test(l)) inFence = !inFence;
    if (inFence) continue;
    const h = /^(#{1,6})\s+(.*?)\s*$/.exec(l);
    if (h) {
      if (h[1].length === 1) continue;
      inVendors = h[2].toLowerCase() === VENDORS_HEADING.toLowerCase();
      group = inVendors ? undefined : h[2];
      continue;
    }
    if (inVendors) {
      const m = /^\s*[-*+]\s+(.+?)\s*$/.exec(l);
      if (!m) continue;
      const link = LINK.exec(m[1]);
      if (link) vendors.push({ name: link[1].trim(), url: link[2] });
      else {
        // "- Penzeys https://…" or just "- Penzeys"
        const u = /^(.*?)\s*(https?:\/\/\S+)?$/.exec(m[1])!;
        if (u[1]) vendors.push({ name: u[1].replace(/[:–-]\s*$/, "").trim(), url: u[2] });
      }
      continue;
    }
    const item = parseStockLine(l);
    if (item) items.push({ ...item, line: i, raw: l, ...(group ? { group } : {}) });
  }
  return { items, vendors };
}

/** A new stores file. */
export function newStoresFile(name: string): string {
  return `# ${name.trim()}\n\n## ${VENDORS_HEADING}\n`;
}

/** Where a new item goes: after the last item (or the title), before Vendors. */
export function insertStockLine(content: string, item: StockItem, group?: string): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const { items } = parseStores(content);
  const line = formatStockLine(item);
  const inGroup = items.filter((x) => (x.group ?? "") === (group ?? ""));
  const pool = inGroup.length ? inGroup : group ? [] : items;
  const after = pool[pool.length - 1];
  if (after) {
    lines.splice(after.line + 1, 0, line);
    return lines.join(eol);
  }
  if (group) {
    // a new heading for the group, before Vendors
    const v = lines.findIndex((l) => new RegExp(`^#{2,6}\\s+${VENDORS_HEADING}\\s*$`, "i").test(l));
    const at = v === -1 ? lines.length : v;
    const block = [`## ${group}`, line, ""];
    lines.splice(at, 0, ...(at > 0 && lines[at - 1].trim() !== "" ? ["", ...block] : block));
    return lines.join(eol);
  }
  // first item: under the title, a blank line between (or at the top)
  const title = lines.findIndex((l) => /^#\s/.test(l));
  const under = title + 1;
  const at = title !== -1 && lines[under]?.trim() === "" ? under + 1 : under;
  lines.splice(at, 0, line, ...(/^#/.test(lines[at] ?? "") ? [""] : []));
  if (title !== -1 && at === under) lines.splice(under, 0, "");
  return lines.join(eol);
}

/** Normalised name, for spotting the same thing twice. */
export function stockKey(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
