// What a product barcode lookup says, read into the few things the Cellar and Stores use.

export type ProductKind = "coffee" | "wine" | "tea" | "beer" | "spirits" | "spice" | "other";

export interface ProductInfo {
  code: string;
  name: string;
  brand?: string;
  /** Web link to a picture of it */
  image?: string;
  origin?: string;
  quantity?: string;
  /** Best guess at what it is, from the categories the service gives */
  kind: ProductKind;
  source: "openfoodfacts" | "upcitemdb";
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** What kind of thing the categories (and name) suggest. */
export function guessKind(text: string): ProductKind {
  const t = ` ${text.toLowerCase()} `;
  if (/coffee|espresso|café/.test(t)) return "coffee";
  if (/\bwines?\b|vin\b|champagne|prosecco|cava\b/.test(t)) return "wine";
  if (/\bbeers?\b|\bales?\b|lager|stout|\bipa\b/.test(t)) return "beer";
  if (/spirit|whisk|bourbon|\brum\b|\bgin\b|vodka|tequila|mezcal|brandy|cognac|liqueur/.test(t)) return "spirits";
  if (/\bteas?\b|matcha|oolong|rooibos|chai\b/.test(t)) return "tea";
  if (/spice|seasoning|herb|condiment|pepper|cinnamon|paprika|cumin|curry|oregano|turmeric/.test(t)) return "spice";
  return "other";
}

/** The answer from product_lookup, or undefined if it doesn't name anything. */
export function parseProduct(code: string, source: string, body: string): ProductInfo | undefined {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (source === "openfoodfacts") {
    const p = (j.product ?? {}) as Record<string, unknown>;
    const name = str(p.product_name) ?? str(p.generic_name);
    if (!name) return undefined;
    const brand = str(p.brands)?.split(",")[0].trim();
    return {
      code,
      name,
      brand,
      image: str(p.image_front_url) ?? str(p.image_url),
      origin: str(p.origins),
      quantity: str(p.quantity),
      kind: guessKind(`${str(p.categories) ?? ""} ${name}`),
      source: "openfoodfacts",
    };
  }
  if (source === "upcitemdb") {
    const item = (Array.isArray(j.items) ? j.items[0] : undefined) as Record<string, unknown> | undefined;
    const name = item && str(item.title);
    if (!item || !name) return undefined;
    const images = Array.isArray(item.images) ? item.images.map(str).filter(Boolean) : [];
    return {
      code,
      name,
      brand: str(item.brand),
      image: images.find((u) => u!.startsWith("https:")) ?? images[0],
      kind: guessKind(`${str(item.category) ?? ""} ${name}`),
      source: "upcitemdb",
    };
  }
  return undefined;
}

/** The name without the brand in front of it ("Onyx Coffee Lab Monarch" → "Monarch"). */
export function nameWithoutBrand(p: ProductInfo): string {
  if (!p.brand) return p.name;
  const rest = p.name.replace(new RegExp(`^${p.brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s,:–-]*`, "i"), "").trim();
  return rest || p.name;
}
