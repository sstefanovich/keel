import { cellarCategory } from "../core/cellar";
import { ParsedFile } from "../core/parse";
import { PageProduct } from "../core/productPage";
import { slugify } from "../core/templates";
import { fetchImage, saveImage } from "../lib/platform";
import type { Photo } from "./Camera";

/** The picture to show: `image:`, or the first ![](…) in the note. */
export function cellarImage(f: ParsedFile): string | undefined {
  if (typeof f.frontmatter.image === "string" && f.frontmatter.image) return f.frontmatter.image;
  return /!\[[^\]]*\]\(<?([^)>]+?)>?(?:\s+"[^"]*")?\)/.exec(f.body)?.[1];
}

export function cellarMaker(f: ParsedFile): string {
  return typeof f.frontmatter.maker === "string" ? f.frontmatter.maker : "";
}

/** The category's own fields that are filled in, as one line ("Ethiopia · Washed · Light"). */
export function cellarFacts(f: ParsedFile): string {
  return cellarCategory(f.frontmatter.category)
    .fields.map(([k]) => f.frontmatter[k])
    .filter((v) => v !== undefined && v !== null && String(v).trim())
    .map(String)
    .join(" · ");
}

/** A pasted shop link (and nothing else). */
export function isLink(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text.trim());
}

/** The page's fields that this kind of entry has (a coffee has no vintage). */
export function pageFields(p: PageProduct, category: string): Record<string, string> {
  const keys = new Set(cellarCategory(category).fields.map(([k]) => k));
  return Object.fromEntries(Object.entries(p.fields).filter(([k]) => keys.has(k)));
}

/** The seller's description, with their tasting notes on top. */
export function pageAbout(p: PageProduct): string | undefined {
  const parts = [p.sellerNotes && `Tasting notes: ${p.sellerNotes}`, p.about].filter(Boolean);
  return parts.length ? parts.join("\n\n") : undefined;
}

const stem =(folder: string, title: string) => `attachments/${folder}/${slugify(title) || "item"}-${Date.now().toString(36)}`;

/** Keep a photo taken with the camera (or picked) in the hold; returns its hold path. */
export async function keepPhoto(dir: string, folder: string, title: string, p: Photo): Promise<string> {
  const path = `${stem(folder, title)}.${p.ext}`;
  await saveImage(dir, path, p.base64);
  return path;
}

/** Keep a product picture from the web in the hold; the web link if the download fails. */
export async function keepProductImage(dir: string, folder: string, title: string, url?: string): Promise<string | undefined> {
  if (!url) return undefined;
  try {
    return await fetchImage(dir, stem(folder, title), url);
  } catch {
    return url;
  }
}
