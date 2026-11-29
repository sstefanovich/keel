// How a recipe note's body splits into ingredients, method and the rest. Shared by the recipe
// view, the recipe list's counts and the Shopping list, so they all agree on what's an ingredient.

export interface RecipeGroup {
  /** A "### For the crust" sub-heading, if the list has one */
  label?: string;
  items: string[];
}

export interface RecipeLayout {
  /** Text between the title and the first section (the photo line left out) */
  intro: string;
  ingredients: RecipeGroup[];
  steps: RecipeGroup[];
  /** Notes and any other sections, as markdown */
  others: { heading: string; text: string }[];
}

/** Light markdown left in list text: **bold**, _em_, `code`, [label](url) → plain words. */
export function plainText(s: string): string {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, l) => l ?? t)
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|\W)[*_](.+?)[*_](?=\W|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

/** The items of a list section: bullets or numbers (wrapped lines joined), else one per paragraph. */
function listGroups(lines: string[]): RecipeGroup[] {
  const groups: RecipeGroup[] = [{ items: [] }];
  let para: string[] = [];
  let open = false; // the last item can take continuation lines
  const flushPara = () => {
    if (para.length) groups[groups.length - 1].items.push(para.join(" "));
    para = [];
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const sub = /^#{3,6}\s+(.*)$/.exec(line);
    if (sub) {
      flushPara();
      open = false;
      groups.push({ label: plainText(sub[1]), items: [] });
      continue;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    if (item) {
      flushPara();
      const text = plainText(item[1]);
      open = !!text;
      if (text) groups[groups.length - 1].items.push(text);
      continue;
    }
    if (!line.trim()) {
      flushPara();
      open = false;
      continue;
    }
    const items = groups[groups.length - 1].items;
    if (open && /^\s+/.test(line)) items[items.length - 1] += ` ${plainText(line)}`;
    else para.push(plainText(line));
  }
  flushPara();
  return groups.filter((g) => g.items.length || g.label);
}

/** Split a recipe note's body into what the recipe view lays out. */
export function recipeLayout(body: string): RecipeLayout {
  const out: RecipeLayout = { intro: "", ingredients: [], steps: [], others: [] };
  const sections: { heading: string; lines: string[] }[] = [{ heading: "", lines: [] }];
  let fence = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const h = !fence && /^##\s+(.*)$/.exec(line);
    if (h) sections.push({ heading: h[1].trim(), lines: [] });
    else if (!fence && /^#\s/.test(line) && sections.length === 1) continue; // the title
    else sections[sections.length - 1].lines.push(line);
  }
  for (const s of sections) {
    const name = s.heading.toLowerCase();
    if (!s.heading) {
      out.intro = s.lines
        .filter((l) => !/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(l))
        .join("\n")
        .trim();
    } else if (/^ingredients\b/.test(name)) out.ingredients.push(...listGroups(s.lines));
    else if (/^(method|directions|instructions|steps|preparation)\b/.test(name)) out.steps.push(...listGroups(s.lines));
    else {
      const text = s.lines.join("\n").trim();
      if (text) out.others.push({ heading: s.heading, text });
    }
  }
  return out;
}

/** Every ingredient line, sub-groups flattened: what the list counts and Shop adds. */
export function recipeIngredientLines(body: string): string[] {
  return recipeLayout(body).ingredients.flatMap((g) => g.items);
}
