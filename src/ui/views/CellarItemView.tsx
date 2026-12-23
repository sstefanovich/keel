import { Camera, Download, ExternalLink, Loader2, NotebookPen, Pencil, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { CELLAR_CATEGORIES, cellarCategory } from "../../core/cellar";
import { isTauri, openUrl, productFromUrl } from "../../lib/platform";
import { shortDate } from "../books";
import { CameraModal } from "../Camera";
import { cellarImage, isLink, keepPhoto, keepProductImage, pageAbout, pageFields } from "../cellar";
import { ChatMarkdown } from "../ChatMarkdown";
import { flushEditors } from "../editor/Editor";
import { useHold } from "../HoldContext";
import { useNav } from "../nav";
import { recipeLayout } from "../recipes";
import { Stars } from "../Stars";
import { CellarPicture, VerdictPicker } from "./CellarView";

/** A text field that saves when you leave it (or press Enter). */
function Field({ value, label, placeholder, onSave }: { value: unknown; label: string; placeholder?: string; onSave: (v: string) => Promise<void> }) {
  const shown = value === undefined || value === null ? "" : String(value);
  const [v, setV] = useState(shown);
  useEffect(() => setV(shown), [shown]);
  const save = () => {
    if (v.trim() !== shown.trim()) void onSave(v.trim());
  };
  return (
    <input
      value={v}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => setV(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setV(shown);
      }}
    />
  );
}

/**
 * One Cellar entry: its picture (take one with the camera), what it is and who made it, the
 * category's own fields, a rating, whether to buy it again, and dated tasting notes.
 */
export function CellarItemView({ path }: { path: string }) {
  const { hold, dir, bump, reportError, toast } = useHold();
  const nav = useNav();
  const file = hold.get(path);
  const [note, setNote] = useState("");
  const [camera, setCamera] = useState(false);
  const [filling, setFilling] = useState(false);
  useEffect(() => setNote(""), [path]);
  if (!file) return null;

  const fm = file.frontmatter;
  const cat = cellarCategory(fm.category);
  const layout = recipeLayout(file.body);
  const notes = layout.others.find((o) => /^(tasting )?notes?\b/i.test(o.heading));
  const others = layout.others.filter((o) => o !== notes);
  const onLink = (t: string) => (/^https?:\/\//i.test(t) ? void openUrl(t).catch(reportError) : nav.openLink(t));

  const edit = async (fn: () => Promise<unknown>) => {
    try {
      await flushEditors();
      await fn();
      bump();
    } catch (e) {
      reportError(e);
    }
  };
  const set = (k: string) => (v: string) => edit(() => hold.updateFrontmatter(path, { [k]: v || undefined }));

  // read the shop's page and fill in whatever is still empty
  const fill = async (link: string) => {
    setFilling(true);
    try {
      await flushEditors();
      const p = await productFromUrl(link);
      const image = cellarImage(file) ? undefined : await keepProductImage(dir, "cellar", file.title, p.image);
      const filled = await hold.fillCellar(path, { maker: p.maker, image, price: p.price, where: p.where, about: pageAbout(p), fields: pageFields(p, cat.key) });
      bump();
      toast(filled.length ? `Filled in ${filled.join(", ")}` : "Nothing new on that page: everything it lists is already filled in");
    } catch (e) {
      reportError(e);
    } finally {
      setFilling(false);
    }
  };

  return (
    <article className="book-view cellar-view">
      <header className="book-hero">
        <div className="cellar-hero-pic">
          <CellarPicture f={file} className="cellar-hero-img" />
          {isTauri && (
            <div className="cellar-pic-actions">
              <button className="small icon-text" onClick={() => setCamera(true)}>
                <Camera size={12} aria-hidden="true" /> {cellarImage(file) ? "New photo" : "Add photo"}
              </button>
              {cellarImage(file) && (
                <button className="ghost small icon-btn" onClick={() => void edit(() => hold.updateFrontmatter(path, { image: undefined }))} title="Remove the photo (the file stays in attachments)" aria-label="Remove the photo">
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          )}
        </div>
        <div className="book-hero-text">
          <p className="cellar-kind muted small">{cat.label}</p>
          <h1 className="cellar-title">
            {file.title}
            <button
              className="ghost small icon-btn"
              title="Rename"
              aria-label={`Rename ${file.title}`}
              onClick={() =>
                nav.prompt({
                  title: "Rename",
                  label: "Name",
                  initial: file.title,
                  submitLabel: "Rename",
                  onSubmit: async (v) => {
                    if (v === file.title) return;
                    await edit(() => hold.renameFile(path, v));
                    toast(`Renamed to “${v}”`);
                  },
                })
              }
            >
              <Pencil size={15} />
            </button>
          </h1>
          {typeof fm.maker === "string" && fm.maker && <p className="book-hero-author">{fm.maker}</p>}

          <div className="book-fields">
            <span className="book-field-label">Rating</span>
            <Stars value={hold.rating(file)} onChange={(s) => void edit(() => hold.setRating(path, s))} size={18} />

            <span className="book-field-label">Again?</span>
            <VerdictPicker value={hold.verdict(file)} onChange={(v) => void edit(() => hold.updateFrontmatter(path, { again: v }))} />

            <span className="book-field-label">Kind</span>
            <select value={cat.key} onChange={(e) => void set("category")(e.target.value)} aria-label="Kind">
              {CELLAR_CATEGORIES.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>

            <span className="book-field-label">{cat.maker}</span>
            <Field value={fm.maker} label={cat.maker} onSave={set("maker")} />

            {cat.fields.map(([k, label, placeholder]) => (
              <FieldRow key={k} label={label}>
                <Field value={fm[k]} label={label} placeholder={placeholder} onSave={set(k)} />
              </FieldRow>
            ))}

            <span className="book-field-label">Bought at</span>
            <Field value={fm.where} label="Bought at" placeholder="Shop or website" onSave={set("where")} />

            <span className="book-field-label">Price</span>
            <Field value={fm.price} label="Price" placeholder="$18" onSave={set("price")} />

            <span className="book-field-label">Link</span>
            <div className="cellar-link">
              <Field value={fm.link} label="Link to the shop's page" placeholder="https://… (paste the shop's page)" onSave={set("link")} />
              {typeof fm.link === "string" && isLink(fm.link) && (
                <>
                  <button className="ghost small icon-btn" onClick={() => void openUrl(String(fm.link)).catch(reportError)} title="Open the page" aria-label="Open the page">
                    <ExternalLink size={13} />
                  </button>
                  {isTauri && (
                    <button className="small icon-text" disabled={filling} onClick={() => void fill(String(fm.link))} title="Fill in the empty fields (and the seller's description) from this page">
                      {filling ? <Loader2 size={12} className="spin" aria-hidden="true" /> : <Download size={12} aria-hidden="true" />} Fill in from link
                    </button>
                  )}
                </>
              )}
            </div>

            {(!!fm.barcode || !!fm.tried) && (
              <>
                <span className="book-field-label">{fm.tried ? "Last tried" : "Barcode"}</span>
                <span className="muted small">
                  {fm.tried ? shortDate(fm.tried) : ""}
                  {fm.tried && fm.barcode ? " · " : ""}
                  {fm.barcode ? `barcode ${String(fm.barcode)}` : ""}
                </span>
              </>
            )}
          </div>
        </div>
      </header>

      <section className="recipe-notes" aria-labelledby="cv-notes">
        <h2 id="cv-notes">Tasting notes</h2>
        {notes ? (
          <ChatMarkdown text={notes.text} onLink={onLink} />
        ) : (
          <p className="muted">{cat.key === "wine" ? "What you ate with it, how it opened up, who liked it." : cat.key === "coffee" ? "How you brewed it, the grind, what it tasted like." : "What you noticed, and who liked it."}</p>
        )}
        <form
          className="recipe-note-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (!note.trim()) return;
            void edit(async () => {
              await hold.addTasting(path, note);
              setNote("");
              toast("Tasting note added");
            });
          }}
        >
          <NotebookPen size={15} aria-hidden="true" />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a tasting note for today…" aria-label="Add a tasting note" />
          <button type="submit" className="small" disabled={!note.trim()}>
            Add
          </button>
        </form>
      </section>

      {others.map((o) => (
        <section key={o.heading} className="recipe-notes">
          <h2>{o.heading}</h2>
          <ChatMarkdown text={o.text} onLink={onLink} />
        </section>
      ))}

      {camera && (
        <CameraModal
          mode="photo"
          title={`A photo of ${file.title}`}
          onClose={() => setCamera(false)}
          onPhoto={async (p) => {
            await edit(async () => {
              const img = await keepPhoto(dir, "cellar", file.title, p);
              await hold.updateFrontmatter(path, { image: img });
            });
            setCamera(false);
          }}
        />
      )}
    </article>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <span className="book-field-label">{label}</span>
      {children}
    </>
  );
}
