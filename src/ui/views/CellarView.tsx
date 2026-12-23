import { Beer, Coffee, Leaf, Link2, Loader2, LucideIcon, Martini, Package, Plus, ScanBarcode, Search, Wine, X } from "lucide-react";
import { useEffect, useState } from "react";
import { CELLAR_CATEGORIES, VERDICTS, Verdict, cellarCategory } from "../../core/cellar";
import { ParsedFile } from "../../core/parse";
import { ProductInfo, nameWithoutBrand } from "../../core/products";
import { PageProduct } from "../../core/productPage";
import { isTauri, productFromUrl, productLookup } from "../../lib/platform";
import { CameraModal } from "../Camera";
import { cellarFacts, cellarImage, cellarMaker, isLink, keepProductImage, pageAbout, pageFields } from "../cellar";
import { shortDate } from "../books";
import { EmptyState } from "../EmptyState";
import { useHold } from "../HoldContext";
import { openOpts, useNav } from "../nav";
import { RecipePhoto } from "../RecipePhoto";
import { Stars } from "../Stars";

export const CATEGORY_ICONS: Record<string, LucideIcon> = { coffee: Coffee, wine: Wine, tea: Leaf, beer: Beer, spirits: Martini, other: Package };

type Filter = "all" | Verdict | "unsure";
type Sort = "recent" | "name" | "maker" | "rating";
const FILTERS: [Filter, string][] = [["all", "All"], ...VERDICTS.map(([k, l]) => [k, l] as [Filter, string]), ["unsure", "Not decided"]];

/** A picture, or the category's icon when there isn't one. */
export function CellarPicture({ f, className = "cellar-pic" }: { f: ParsedFile; className?: string }) {
  const Icon = CATEGORY_ICONS[cellarCategory(f.frontmatter.category).key] ?? Package;
  return (
    <RecipePhoto
      src={cellarImage(f)}
      className={className}
      fallback={
        <span className={`${className} none`} aria-hidden="true">
          <Icon size={28} />
        </span>
      }
    />
  );
}

/** Buy again / Maybe / Pass, as a small segmented control (click the chosen one again to clear). */
export function VerdictPicker({ value, onChange, small = false }: { value?: Verdict; onChange: (v: Verdict | undefined) => void; small?: boolean }) {
  return (
    <div className={`seg verdict${small ? " small" : ""}`} role="radiogroup" aria-label="Buy it again?">
      {VERDICTS.map(([k, label]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} className={`${value === k ? "on" : ""} v-${k}`} onClick={() => onChange(value === k ? undefined : k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * The Cellar (personal): coffee, wine, tea and anything else you try, so you remember what you
 * liked. Each is a note in personal/cellar with what it is, who made it, a rating, whether you'd
 * buy it again, and dated tasting notes. Scan a barcode to fill it in, or to see if you've had it.
 */
export function CellarView({ initial }: { initial?: string }) {
  const { hold, bump, reportError } = useHold();
  const nav = useNav();
  const [cat, setCat] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState(initial ?? "");
  const [sort, setSort] = useState<Sort>("recent");

  const all = hold.cellar();
  const counts = CELLAR_CATEGORIES.map((c) => ({ c, n: all.filter((f) => cellarCategory(f.frontmatter.category).key === c.key).length }));
  const inCat = cat ? all.filter((f) => cellarCategory(f.frontmatter.category).key === cat) : all;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = inCat
    .filter((f) => words.every((w) => f.content.toLowerCase().includes(w)))
    .filter((f) => filter === "all" || (filter === "unsure" ? !hold.verdict(f) : hold.verdict(f) === filter))
    .sort((a, b) =>
      sort === "name"
        ? a.title.localeCompare(b.title)
        : sort === "maker"
          ? cellarMaker(a).localeCompare(cellarMaker(b)) || a.title.localeCompare(b.title)
          : sort === "rating"
            ? hold.rating(b) - hold.rating(a) || a.title.localeCompare(b.title)
            : 0,
    );

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      bump();
    } catch (e) {
      reportError(e);
    }
  };

  const card = (f: ParsedFile) => {
    const c = cellarCategory(f.frontmatter.category);
    const facts = cellarFacts(f);
    const when = shortDate(f.frontmatter.tried) ?? shortDate(f.frontmatter.added);
    return (
      <article key={f.path} className={`cellar-card${hold.verdict(f) ? ` v-${hold.verdict(f)}` : ""}`}>
        <button className="cellar-pic-btn" onClick={(e) => nav.openFile(f.path, undefined, openOpts(e))} aria-label={`Open ${f.title}`} tabIndex={-1}>
          <CellarPicture f={f} />
        </button>
        <div className="cellar-info">
          <span className="cellar-kind muted small">{c.label}</span>
          <button className="book-title" onClick={(e) => nav.openFile(f.path, undefined, openOpts(e))}>
            {f.title}
          </button>
          {cellarMaker(f) && <span className="book-author">{cellarMaker(f)}</span>}
          {facts && <span className="muted small">{facts}</span>}
          <Stars value={hold.rating(f)} onChange={(s) => void run(() => hold.setRating(f.path, s))} />
          <VerdictPicker small value={hold.verdict(f)} onChange={(v) => void run(() => hold.updateFrontmatter(f.path, { again: v }))} />
          {when && <span className="muted small">{f.frontmatter.tried ? "Tried" : "Added"} {when}</span>}
        </div>
      </article>
    );
  };

  return (
    <div className="page books-page cellar-page">
      <header className="page-head row">
        <div>
          <h1>Cellar</h1>
          <p className="muted">Coffee, wine, tea and anything else you try: what it was, whether you liked it, and whether to buy it again.</p>
        </div>
      </header>

      <AddToCellar category={cat ?? "coffee"} />

      {all.length > 0 && (
        <>
          <nav className="recipe-collections" aria-label="Kinds">
            <button className={`recipe-chip${cat === null ? " on" : ""}`} aria-pressed={cat === null} onClick={() => setCat(null)}>
              Everything <span className="recipe-chip-count">{all.length}</span>
            </button>
            {counts
              .filter(({ c, n }) => n > 0 || c.key === cat)
              .map(({ c, n }) => {
                const Icon = CATEGORY_ICONS[c.key];
                return (
                  <button key={c.key} className={`recipe-chip${cat === c.key ? " on" : ""}`} aria-pressed={cat === c.key} onClick={() => setCat(cat === c.key ? null : c.key)}>
                    <Icon size={12} aria-hidden="true" /> {c.label} <span className="recipe-chip-count">{n}</span>
                  </button>
                );
              })}
          </nav>
          <div className="recipe-tools">
            <div className="seg" role="tablist" aria-label="Buy again?">
              {FILTERS.map(([k, label]) => (
                <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="recipe-search">
              <Search size={15} aria-hidden="true" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name, maker, origin or notes" aria-label="Filter the cellar" />
            </div>
            <label className="recipe-sort muted">
              Sort
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="recent">Recent</option>
                <option value="name">Name</option>
                <option value="maker">Maker</option>
                <option value="rating">Rating</option>
              </select>
            </label>
          </div>
        </>
      )}

      {!all.length ? (
        <EmptyState icon={Wine} title="Nothing in the cellar yet">
          <p>Add the coffee you're drinking or the wine you opened tonight, or scan its barcode. Rate it, say whether you'd buy it again, and jot down what you noticed.</p>
        </EmptyState>
      ) : !shown.length ? (
        <p className="muted">{q ? `Nothing matches “${q}”.` : "Nothing here."}</p>
      ) : (
        <div className="cellar-grid">{shown.map(card)}</div>
      )}
    </div>
  );
}

/** Add by hand, or scan a barcode: if it's been had before, open it; if not, look it up. */
function AddToCellar({ category }: { category: string }) {
  const { hold, dir, bump, reportError, toast } = useHold();
  const nav = useNav();
  const [cat, setCat] = useState(category);
  const [title, setTitle] = useState("");
  const [maker, setMaker] = useState("");
  const [found, setFound] = useState<ProductInfo & { barcode: string }>();
  const [scanning, setScanning] = useState(false);
  const [adding, setAdding] = useState(false);
  const c = cellarCategory(cat);
  useEffect(() => setCat(category), [category]);

  const onCode = async (code: string) => {
    const had = hold.cellarByBarcode(code);
    if (had) {
      setScanning(false);
      const v = hold.verdict(had);
      toast(`You've had “${had.title}”${hold.rating(had) ? ` · ${"★".repeat(hold.rating(had))}` : ""}${v ? ` · ${VERDICTS.find(([k]) => k === v)![1]}` : ""}`);
      return nav.openFile(had.path);
    }
    try {
      const p = await productLookup(code);
      setScanning(false);
      if (!p) {
        setFound(undefined);
        toast("That barcode isn't in the product databases: type the name and it'll be kept with the barcode");
        setFoundCode(code);
        return;
      }
      setFound({ ...p, barcode: code });
      setTitle(nameWithoutBrand(p));
      setMaker(p.brand ?? "");
      if (p.kind !== "spice" && p.kind !== "other") setCat(p.kind);
    } catch (e) {
      setScanning(false);
      reportError(e);
    }
  };
  // a scanned code nothing knew: kept for the entry typed in next
  const [foundCode, setFoundCode] = useState<string>();
  // a shop page read from a pasted link
  const [page, setPage] = useState<PageProduct & { link: string }>();
  const [reading, setReading] = useState(false);

  const readLink = async (link: string) => {
    const url = link.trim();
    const had = hold.cellar().find((f) => String(f.frontmatter.link ?? "") === url);
    if (had) {
      toast(`“${had.title}” is already in the cellar`);
      setTitle("");
      return nav.openFile(had.path);
    }
    setReading(true);
    try {
      const p = await productFromUrl(url);
      setPage({ ...p, link: url });
      setTitle(p.name && p.maker ? p.name.replace(new RegExp(`^${p.maker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`, "i"), "") : (p.name ?? ""));
      setMaker(p.maker ?? "");
      if (p.kind !== "spice" && p.kind !== "other") setCat(p.kind);
      if (!p.name) toast("Couldn't find the name on that page: type it in");
    } catch (e) {
      setTitle(url);
      reportError(e);
    } finally {
      setReading(false);
    }
  };

  const add = async () => {
    if (!title.trim()) return;
    if (isLink(title)) return readLink(title);
    const existing = hold.findCellar(title, maker || undefined);
    if (existing) {
      toast(`“${existing.title}” is already in the cellar`);
      return nav.openFile(existing.path);
    }
    setAdding(true);
    try {
      const path = await hold.createCellar({
        title,
        category: cat,
        maker,
        fields: page
          ? { ...pageFields(page, cat), ...(page.price ? { price: page.price } : {}), ...(page.where ? { where: page.where } : {}) }
          : found?.origin && c.fields.some(([k]) => k === "origin")
            ? { origin: found.origin }
            : undefined,
        image: await keepProductImage(dir, "cellar", title, page?.image ?? found?.image),
        barcode: found?.barcode ?? foundCode,
        link: page?.link,
        about: page ? pageAbout(page) : undefined,
      });
      bump();
      setTitle("");
      setMaker("");
      setFound(undefined);
      setFoundCode(undefined);
      setPage(undefined);
      nav.openFile(path);
    } catch (e) {
      reportError(e);
    } finally {
      setAdding(false);
    }
  };

  const clear = () => {
    setFound(undefined);
    setFoundCode(undefined);
    setPage(undefined);
    setTitle("");
    setMaker("");
  };

  return (
    <>
      <form
        className="cellar-add"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="What it is">
          {CELLAR_CATEGORIES.map((x) => (
            <option key={x.key} value={x.key}>
              {x.label}
            </option>
          ))}
        </select>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (isTauri && isLink(text) && !title.trim()) {
              e.preventDefault();
              setTitle(text.trim());
              void readLink(text);
            }
          }}
          placeholder={isTauri ? "Name, or paste a shop link" : cat === "wine" ? "Name (e.g. Reserve Pinot Noir)" : "Name"}
          aria-label="Name, or a link to the shop's page"
        />
        <input value={maker} onChange={(e) => setMaker(e.target.value)} placeholder={c.maker} aria-label={c.maker} />
        <button type="submit" className="primary" disabled={!title.trim() || adding || reading}>
          {adding || reading ? <Loader2 size={14} className="spin" aria-label={reading ? "Reading the page" : "Adding"} /> : isLink(title) ? <Link2 size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}{" "}
          {reading ? "Reading…" : isLink(title) ? "Read page" : "Add"}
        </button>
        <button type="button" onClick={() => setScanning(true)} disabled={!isTauri} title={isTauri ? "Scan the barcode: see if you've had it, or fill this in from it" : "Scanning works in the desktop app"}>
          <ScanBarcode size={14} aria-hidden="true" /> Scan
        </button>
      </form>
      {(found || foundCode || page) && (
        <div className="cellar-found">
          {(page?.image ?? found?.image) && <img src={page?.image ?? found?.image} alt="" />}
          <span>
            {page ? (
              <>
                From <b>{page.where ?? "the page"}</b>
                {page.price && <span className="muted"> · {page.price}</span>}
                {Object.keys(pageFields(page, cat)).length > 0 && <span className="muted"> · {Object.values(pageFields(page, cat)).join(" · ")}</span>}
                <span className="muted small">. Check the name and kind, then add it: the link, picture and the seller's description come too.</span>
              </>
            ) : found ? (
              <>
                Found <b>{found.name}</b>
                {found.brand && <> by {found.brand}</>}
                {found.quantity && <span className="muted"> · {found.quantity}</span>}
                <span className="muted small"> (from {found.source === "openfoodfacts" ? "Open Food Facts" : "UPCitemdb"}). Check the name and add it.</span>
              </>
            ) : (
              <span className="muted">Barcode {foundCode}: not found. Type a name and it'll be kept with this barcode.</span>
            )}
          </span>
          <button className="ghost small icon-btn" onClick={clear} aria-label="Start over" title="Start over">
            <X size={13} />
          </button>
        </div>
      )}
      {scanning && <CameraModal mode="scan" title="Scan a bag or bottle" onCode={onCode} onClose={() => setScanning(false)} />}
    </>
  );
}
