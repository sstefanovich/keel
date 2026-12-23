// Reading a shop's product page (coffee, wine…) into a Cellar entry: schema.org Product data
// (JSON-LD), Open Graph meta tags, a Shopify shop's product JSON, and "Label: value" lines in the
// description ("Process: Washed", "Varietal: Pinot Noir").
import { ProductKind, guessKind } from "./products";

export interface PageProduct {
  name?: string;
  maker?: string;
  image?: string;
  /** "$21.00", "18.50 EUR" */
  price?: string;
  /** The shop: its site name, or the host */
  where?: string;
  /** The seller's description, as plain text */
  about?: string;
  /** Tasting notes the seller lists ("Chocolate, cherry, molasses") */
  sellerNotes?: string;
  kind: ProductKind;
  /** Cellar fields found: origin, process, roast, style, grape, region, vintage, type, abv, age */
  fields: Record<string, string>;
}

type Json = Record<string, unknown>;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", eacute: "é", egrave: "è", reg: "®", trade: "™", deg: "°" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML to plain text, one line per paragraph, list item or <br>. */
export function htmlToLines(html: string): string[] {
  const text = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|li|div|h[1-6]|tr|dt|dd)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, ": ")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(text)
    .split(/\n/)
    .map((l) => l.replace(/\s+/g, " ").replace(/:\s*:/g, ":").replace(/:\s*$/, "").trim())
    .filter(Boolean);
}

const str = (v: unknown): string | undefined => {
  if (typeof v === "string") return decodeEntities(v).replace(/\s+/g, " ").trim() || undefined;
  if (typeof v === "number") return String(v);
  return undefined;
};

/** A schema.org value that may be text, an object with a name or url, or a list of either. */
function first(v: unknown, key: "name" | "url" = "name"): string | undefined {
  if (Array.isArray(v)) {
    for (const x of v) {
      const s = first(x, key);
      if (s) return s;
    }
    return undefined;
  }
  if (v && typeof v === "object") return str((v as Json)[key]) ?? (key === "url" ? str((v as Json).contentUrl) : undefined);
  return str(v);
}

function types(o: Json): string[] {
  const t = o["@type"];
  return (Array.isArray(t) ? t : [t]).map((x) => String(x ?? "").toLowerCase());
}

/** The first schema.org Product (or ProductGroup) anywhere in a JSON-LD block. */
function findProduct(v: unknown, depth = 0): Json | undefined {
  if (depth > 6 || !v || typeof v !== "object") return undefined;
  if (Array.isArray(v)) {
    for (const x of v) {
      const p = findProduct(x, depth + 1);
      if (p) return p;
    }
    return undefined;
  }
  const o = v as Json;
  if (types(o).some((t) => t === "product" || t === "productgroup" || t === "individualproduct" || t === "productmodel")) return o;
  for (const k of ["@graph", "mainEntity", "itemListElement", "item"]) {
    const p = findProduct(o[k], depth + 1);
    if (p) return p;
  }
  return undefined;
}

function jsonLd(html: string): Json | undefined {
  const re = /<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    try {
      const p = findProduct(JSON.parse(m[1].trim()));
      if (p) return p;
    } catch {
      // a broken block: try the next one
    }
  }
  return undefined;
}

/** <meta property|name="key" content="…"> in either attribute order. */
function metaTags(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/<meta\s+[^>]*>/gi)) {
    const tag = m[0];
    const key = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const content = /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(tag);
    const v = content && str(content[1] ?? content[2]);
    if (key && v && !out.has(key)) out.set(key, v);
  }
  return out;
}

function money(amount?: string, currency?: string): string | undefined {
  const n = amount ? Number(String(amount).replace(/[^\d.]/g, "")) : NaN;
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const fixed = n.toFixed(2);
  const c = (currency ?? "").toUpperCase();
  const sign: Record<string, string> = { USD: "$", CAD: "$", AUD: "$", GBP: "£", EUR: "€" };
  return sign[c] ? `${sign[c]}${fixed}` : c ? `${fixed} ${c}` : fixed;
}

/** Which Cellar field a label in a description names. */
const LABELS: [RegExp, string][] = [
  [/^(country of origin|origin|origins|country|grown in)$/, "origin"],
  [/^(process|processing|processing method|process method)$/, "process"],
  [/^(roast|roast level|roast profile|roast degree)$/, "roast"],
  [/^(grape|grapes|varietal|varietals|grape variety|grape varieties|blend)$/, "grape"],
  [/^(variety|varieties|cultivar|cultivars)$/, "variety"],
  [/^(region|appellation|sub-?region|growing region|area)$/, "region"],
  [/^(vintage)$/, "vintage"],
  [/^(wine type|wine style)$/, "style"],
  [/^(style|beer style)$/, "style"],
  [/^(abv|alcohol|alcohol by volume|alc\.?|alc\.? ?\/ ?vol\.?|alcohol content)$/, "abv"],
  [/^(age|aged|age statement)$/, "age"],
  [/^(type|tea type|spirit type|category)$/, "type"],
  [/^(tasting notes|notes|flavou?r notes|cup notes|we taste|tastes like|flavou?rs?|in the cup|palate)$/, "notes"],
];

function fieldOf(label: string): string | undefined {
  const l = label.toLowerCase().replace(/\s+/g, " ").trim();
  return LABELS.find(([re]) => re.test(l))?.[1];
}

/** "Label: value" pairs in lines of text, by the field they name (the first one wins). */
export function labeledFields(lines: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of lines) {
    // a line can hold several pairs: "Origin: Kenya | Process: Washed"
    for (const part of line.split(/\s+[|•·]\s+/)) {
      const m = /^\s*([A-Za-z][A-Za-z ./-]{1,28}?)\s*[:：]\s*(.{1,120}?)\s*$/.exec(part);
      if (!m) continue;
      const field = fieldOf(m[1]);
      if (field && !out[field]) out[field] = m[2].replace(/[.;,]$/, "").trim();
    }
  }
  return out;
}

/** What the words alone give away when nothing's labelled. */
function guessFields(text: string, kind: ProductKind, name: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (kind === "coffee") {
    const p = /\b(anaerobic natural|anaerobic|carbonic maceration|natural|washed|honey|wet[- ]hulled|semi[- ]washed|pulped natural)\b(?:[- ]process(?:ed)?)?/i.exec(text);
    if (p) out.process = p[1][0].toUpperCase() + p[1].slice(1).toLowerCase();
    const r = /\b(light|medium[- ]light|medium[- ]dark|medium|dark|espresso)\s+roast\b/i.exec(text);
    if (r) out.roast = r[1][0].toUpperCase() + r[1].slice(1).toLowerCase();
  }
  if (kind === "wine") {
    const v = /\b(19[5-9]\d|20[0-4]\d)\b/.exec(name);
    if (v) out.vintage = v[1];
    const s = /\b(red|white|rosé|rose|sparkling|orange|dessert)\s+wine\b/i.exec(text);
    if (s) out.style = s[1][0].toUpperCase() + s[1].slice(1).toLowerCase().replace("rose", "rosé");
  }
  const a = /(\d{1,2}(?:\.\d{1,2})?)\s*%\s*(?:abv|alc|alcohol|vol)/i.exec(text);
  if (a && kind !== "coffee" && kind !== "tea") out.abv = `${a[1]}%`;
  return out;
}

/** A bag or bottle you'd buy for the house: 8–16 oz, 200–500 g, about a pound, or 750 ml. */
const EVERYDAY = /\b(?:(?:8|10|11|12|12\.5|14|16)\s?oz|(?:200|227|250|283|300|312|340|350|397|400|454|500)\s?g|1\s?lbs?|750\s?ml)\b/i;

/**
 * The price that means something for a shop selling several sizes (a sample, 10 oz, 5 lb, case
 * packs): the everyday size, labelled ("$21.50 (10oz)"); otherwise the one size there is, or
 * the range of the single sizes.
 */
function variantPrice(variants: Json[], currency: string): string | undefined {
  const sizes = variants
    .map((v) => ({ n: Number(str(v.price)), title: str(v.title) ?? str(v.option1) ?? "" }))
    .filter((v) => Number.isFinite(v.n) && v.n > 0 && !/case|pack|\(\d+\)|wholesale|subscription/i.test(v.title));
  if (!sizes.length) return undefined;
  const everyday = sizes.find((v) => EVERYDAY.test(v.title));
  if (everyday) return `${money(String(everyday.n), currency)}${everyday.title && everyday.title !== "Default Title" ? ` (${everyday.title})` : ""}`;
  const amounts = [...new Set(sizes.map((v) => v.n))].sort((a, b) => a - b);
  return amounts.length === 1 ? money(String(amounts[0]), currency) : `${money(String(amounts[0]), currency)}–${money(String(amounts[amounts.length - 1]), currency)}`;
}

/** "//cdn…" or "/files/x.jpg" made into a full link. */
function absolute(src: string | undefined, base: string): string | undefined {
  if (!src) return undefined;
  try {
    return new URL(src, base).toString();
  } catch {
    return src;
  }
}

/** Everything a product page (and a Shopify shop's JSON for it) says about the product. */
export function parseProductPage(url: string, html: string, shopifyJson?: string | null): PageProduct {
  const ld = jsonLd(html);
  const meta = metaTags(html);
  let shop: Json | undefined;
  try {
    shop = shopifyJson ? ((JSON.parse(shopifyJson) as Json).product as Json) : undefined;
  } catch {
    shop = undefined;
  }

  const host = (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return undefined;
    }
  })();
  const siteName = meta.get("og:site_name");
  const titleTag = str(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]);
  // "Monarch – Onyx Coffee Lab" → "Monarch"
  const trimSite = (t?: string) => (t && siteName ? t.replace(new RegExp(`\\s*[|–—-]\\s*${siteName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i"), "").trim() : t);

  const name = str(ld?.name) ?? str(shop?.title) ?? trimSite(meta.get("og:title")) ?? trimSite(titleTag);
  const maker = first(ld?.brand) ?? first(ld?.manufacturer) ?? str(shop?.vendor) ?? meta.get("product:brand") ?? meta.get("og:brand");
  const shopImages = Array.isArray(shop?.images) ? (shop!.images as Json[]) : [];
  const image = first(ld?.image, "url") ?? str(shopImages[0]?.src) ?? meta.get("og:image:secure_url") ?? meta.get("og:image") ?? meta.get("twitter:image");

  const offers = Array.isArray(ld?.offers) ? (ld!.offers as Json[])[0] : (ld?.offers as Json | undefined);
  const variants = Array.isArray(shop?.variants) ? (shop!.variants as Json[]) : [];
  const metaCurrency = meta.get("product:price:currency") ?? meta.get("og:price:currency");
  const price =
    variantPrice(variants, metaCurrency ?? "USD") ??
    money(str(offers?.price) ?? str(offers?.lowPrice), str(offers?.priceCurrency)) ??
    money(meta.get("product:price:amount") ?? meta.get("og:price:amount"), metaCurrency);

  // the words: descriptions, Shopify's body and tags, schema.org additionalProperty pairs
  const bodyLines = [
    ...htmlToLines(String(shop?.body_html ?? "")),
    ...(str(ld?.description) ? htmlToLines(String(ld!.description)) : []),
  ];
  const descLines = bodyLines.length ? bodyLines : meta.get("og:description") ? [meta.get("og:description")!] : [];
  const props = (Array.isArray(ld?.additionalProperty) ? (ld!.additionalProperty as Json[]) : []).map((p) => `${str(p.name) ?? ""}: ${first(p.value) ?? ""}`);
  const tags = (Array.isArray(shop?.tags) ? (shop!.tags as unknown[]).map(String) : String(shop?.tags ?? "").split(","))
    .map((t) => t.trim())
    .filter(Boolean)
    // Shopify tags like "process:washed" or "Origin_Ethiopia"
    .map((t) => t.replace(/^([A-Za-z ]+)[_]/, "$1: "));
  const lines = [...props, ...descLines, ...tags];
  const text = lines.join("\n");

  const labeled = labeledFields(lines);
  const site = `${siteName ?? ""} ${host ?? ""}`.toLowerCase();
  const fromWords = guessKind(`${str(ld?.category) ?? ""} ${str(shop?.product_type) ?? ""} ${name ?? ""} ${text.slice(0, 2000)} ${siteName ?? ""}`);
  // what the shop sells, when the words alone don't say: a wine site, a grape and a vintage…
  const kind: ProductKind =
    fromWords !== "other"
      ? fromWords
      : /vivino|wine|vino|cellar/.test(site) || ((labeled.grape || labeled.vintage) && !/coffee|roast/.test(site))
        ? "wine"
        : /coffee|roast|espresso/.test(site)
          ? "coffee"
          : "other";
  const country = first(ld?.countryOfOrigin);
  const fields: Record<string, string> = { ...guessFields(text, kind, name ?? ""), ...(country ? { origin: country } : {}), ...labeled };
  const sellerNotes = fields.notes;
  delete fields.notes;
  // a coffee's "region" is where it's from; a coffee's "varietal" is its variety, a wine's "variety" its grape
  if (kind === "coffee" && !fields.origin && fields.region) fields.origin = fields.region;
  if (kind === "coffee" && fields.grape && !fields.variety) {
    fields.variety = fields.grape;
    delete fields.grape;
  }
  if (kind === "wine" && fields.variety && !fields.grape) {
    fields.grape = fields.variety;
    delete fields.variety;
  }

  const about = descLines
    .filter((l) => !Object.keys(labeledFields([l])).length)
    .join("\n\n")
    .slice(0, 1500)
    .trim();

  return {
    name,
    maker,
    image: absolute(image, url),
    price,
    where: siteName ?? host,
    about: about || undefined,
    sellerNotes,
    kind,
    fields,
  };
}
