import { cellarCategory } from "../core/cellar";
import { ParsedFile } from "../core/parse";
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

const stem = (folder: string, title: string) => `attachments/${folder}/${slugify(title) || "item"}-${Date.now().toString(36)}`;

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
