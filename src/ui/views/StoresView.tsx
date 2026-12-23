import { Check, ExternalLink, Link2, Loader2, MoreHorizontal, Package, PackageCheck, Pencil, Plus, ScanBarcode, Search, ShoppingCart, Store, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { STOCKS, Stock, StockLine, stockKey } from "../../core/cellar";
import { ParsedFile } from "../../core/parse";
import { nameWithoutBrand } from "../../core/products";
import { isTauri, openUrl, productLookup } from "../../lib/platform";
import { CameraModal } from "../Camera";
import { MenuEntry, SEP, useContextMenu } from "../ContextMenu";
import { EmptyState } from "../EmptyState";
import { useHold } from "../HoldContext";
import { useNav } from "../nav";
import { ShareButton } from "../ShareButton";

const SECTION_KEY = "keel.storesSection";

/**
 * The Stores (personal): spices and other staples. Mark each Stocked, Low or Out; whatever's low
 * or out lands on the restock list, grouped by where you buy it, with a link to each shop and a
 * button for when the order comes in. Each section (Spices, Baking…) is a note in personal/stores.
 */
export function StoresView() {
  const { hold, bump, reportError } = useHold();
  const nav = useNav();
  const openMenu = useContextMenu();
  const sections = hold.stores();
  const [sel, setSel] = useState<string>(() => localStorage.getItem(SECTION_KEY) ?? "");
  const file = sections.find((s) => s.path === sel) ?? sections[0];
  const [q, setQ] = useState("");
  const [onlyShort, setOnlyShort] = useState(false);
  useEffect(() => {
    if (file) localStorage.setItem(SECTION_KEY, file.path);
  }, [file]);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      bump();
    } catch (e) {
      reportError(e);
    }
  };

  const newSection = (initial = "") =>
    nav.prompt({
      title: "New section",
      label: "Name",
      initial,
      placeholder: "Baking",
      submitLabel: "Create",
      onSubmit: async (name) => {
        const path = await hold.createStores(name);
        setSel(path);
        bump();
      },
    });

  if (!file) {
    return (
      <div className="page stores-page">
        <header className="page-head">
          <h1>Stores</h1>
        </header>
        <EmptyState icon={Package} title="Nothing in the stores yet">
          <p>Keep track of your spices (and later baking supplies, oils, anything you reorder). Mark what's running low, and order it all at once.</p>
          <p>
            <button className="primary" onClick={() => void run(async () => setSel(await hold.createStores("Spices")))}>
              Start the spice rack
            </button>{" "}
            <button onClick={() => newSection()}>Another section…</button>
          </p>
        </EmptyState>
      </div>
    );
  }

  const items = hold.stockOf(file);
  const vendors = hold.vendors();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = items
    .filter((i) => (!onlyShort || i.status !== "stocked") && words.every((w) => `${i.name} ${i.vendor ?? ""}`.toLowerCase().includes(w)))
    .sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.name.localeCompare(b.name));
  const groups = [...new Set(shown.map((i) => i.group ?? ""))];

  const ask = (title: string, label: string, initial: string, placeholder: string, then: (v: string) => Promise<unknown>) =>
    nav.prompt({ title, label, initial, placeholder, submitLabel: "Save", onSubmit: (v) => run(() => then(v)) });

  const itemMenu = (e: React.MouseEvent, f: ParsedFile, i: StockLine) => {
    const r = e.currentTarget.getBoundingClientRect();
    const entries: MenuEntry[] = [
      { label: "Rename…", icon: Pencil, onSelect: () => ask(`Rename “${i.name}”`, "Name", i.name, "Smoked paprika", (v) => hold.updateStock(f.path, i, { name: v })) },
      { label: "Where you buy it…", icon: Store, onSelect: () => ask(`Where do you buy ${i.name}?`, "Shop", i.vendor ?? "", "Penzeys", (v) => hold.updateStock(f.path, i, { vendor: v })) },
      { label: "Reorder link…", icon: Link2, onSelect: () => ask(`Reorder link for ${i.name}`, "Web address of the product page", i.link ?? "", "https://…", (v) => hold.updateStock(f.path, i, { link: v })) },
      SEP,
      { label: "Remove", icon: Trash2, danger: true, onSelect: () => void run(() => hold.removeStock(f.path, i)) },
    ];
    openMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => e.preventDefault() }, entries);
  };

  const row = (i: StockLine) => (
    <li key={`${i.line}-${i.raw}`} className={`stock-row s-${i.status}`}>
      <span className="stock-name">
        {i.link ? (
          <button className="link" onClick={() => void openUrl(i.link!).catch(reportError)} title={`Open ${i.link}`}>
            {i.name} <ExternalLink size={11} aria-hidden="true" />
          </button>
        ) : (
          i.name
        )}
      </span>
      <span className="stock-vendor muted small">{i.vendor}</span>
      <div className="seg small stock-seg" role="radiogroup" aria-label={`How much ${i.name} is left`}>
        {STOCKS.map(([k, label]) => (
          <button key={k} role="radio" aria-checked={i.status === k} className={`${i.status === k ? "on" : ""} st-${k}`} onClick={() => i.status !== k && void run(() => hold.updateStock(file.path, i, { status: k }))}>
            {label}
          </button>
        ))}
      </div>
      <button className="ghost small icon-btn" onClick={(e) => itemMenu(e, file, i)} aria-label={`More for ${i.name}`} aria-haspopup="menu">
        <MoreHorizontal size={14} />
      </button>
    </li>
  );

  return (
    <div className="page stores-page">
      <header className="page-head row">
        <div>
          <h1>Stores</h1>
          <p className="muted">Mark what's running low or out. Everything to reorder is gathered below by shop, ready for one order each.</p>
        </div>
        <div className="toolbar">
          <button onClick={() => nav.openFile(file.path)} title="Open this section as a note">
            <Pencil size={14} aria-hidden="true" /> Edit as text
          </button>
        </div>
      </header>

      <Restock />

      <nav className="recipe-collections" aria-label="Sections">
        {sections.map((s) => {
          const short = hold.stockOf(s).filter((i) => i.status !== "stocked").length;
          return (
            <button key={s.path} className={`recipe-chip${s.path === file.path ? " on" : ""}`} aria-pressed={s.path === file.path} onClick={() => setSel(s.path)}>
              {s.title} <span className="recipe-chip-count">{hold.stockOf(s).length}</span>
              {short > 0 && <span className="stock-short">{short} to buy</span>}
            </button>
          );
        })}
        <button className="recipe-chip ghost" onClick={() => newSection()}>
          <Plus size={12} aria-hidden="true" /> New section
        </button>
      </nav>

      <AddStock file={file} vendors={[...vendors.values()].map((v) => v.name)} groups={[...new Set(items.map((i) => i.group).filter((g): g is string => !!g))]} />

      {items.length > 0 && (
        <div className="recipe-tools">
          <div className="recipe-search">
            <Search size={15} aria-hidden="true" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Filter ${file.title.toLowerCase()}`} aria-label={`Filter ${file.title}`} />
          </div>
          <label className="muted small stock-only">
            <input type="checkbox" checked={onlyShort} onChange={(e) => setOnlyShort(e.target.checked)} /> Only low or out
          </label>
        </div>
      )}

      {!items.length ? (
        <p className="muted">Nothing in {file.title} yet: add what you have above. You only need to mark things when they run low.</p>
      ) : !shown.length ? (
        <p className="muted">{q ? `Nothing matches “${q}”.` : "Everything's stocked."}</p>
      ) : (
        groups.map((g) => (
          <section key={g || "-"} className="stock-group">
            {groups.length > 1 && <h2>{g || file.title}</h2>}
            <ul className="stock-list">{shown.filter((i) => (i.group ?? "") === g).map(row)}</ul>
          </section>
        ))
      )}
    </div>
  );
}

/** Add something to a section, by hand or from its barcode. */
function AddStock({ file, vendors, groups }: { file: ParsedFile; vendors: string[]; groups: string[] }) {
  const { hold, bump, reportError, toast } = useHold();
  const [name, setName] = useState("");
  const [vendor, setVendor] = useState("");
  const [status, setStatus] = useState<Stock>("stocked");
  const [group, setGroup] = useState("");
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const ok = await hold.addStock(file.title, { name: name.trim(), status, vendor: vendor.trim() || undefined }, group || undefined);
      if (!ok) toast(`${name.trim()} is already in ${file.title}`);
      else {
        bump();
        setName("");
        setStatus("stocked");
      }
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };

  const onCode = async (code: string) => {
    try {
      const p = await productLookup(code);
      setScanning(false);
      if (!p) return toast("That barcode isn't in the product databases: type the name instead");
      const n = nameWithoutBrand(p);
      const have = hold.stockOf(file).find((i) => stockKey(i.name) === stockKey(n));
      if (have) toast(`${have.name} is already here (${have.status})`);
      setName(n);
      if (p.brand && !vendor) setVendor(p.brand);
    } catch (e) {
      setScanning(false);
      reportError(e);
    }
  };

  return (
    <form
      className="stock-add"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder={file.title === "Spices" ? "Add a spice (e.g. Smoked paprika)" : `Add to ${file.title}`} aria-label="Name" />
      <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Where you buy it" aria-label="Where you buy it" list="stores-vendors" />
      <datalist id="stores-vendors">
        {vendors.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      {groups.length > 0 && (
        <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
          <option value="">(no group)</option>
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      )}
      <select value={status} onChange={(e) => setStatus(e.target.value as Stock)} aria-label="How much is left">
        {STOCKS.map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </select>
      <button type="submit" className="primary" disabled={!name.trim() || busy}>
        {busy ? <Loader2 size={14} className="spin" aria-label="Adding" /> : <Plus size={14} aria-hidden="true" />} Add
      </button>
      <button type="button" onClick={() => setScanning(true)} disabled={!isTauri} title={isTauri ? "Scan a jar's barcode to fill in its name" : "Scanning works in the desktop app"}>
        <ScanBarcode size={14} aria-hidden="true" /> Scan
      </button>
      {scanning && <CameraModal mode="scan" title="Scan a jar or packet" onCode={onCode} onClose={() => setScanning(false)} />}
    </form>
  );
}

/** Everything low or out, by shop: open the shop, copy the list, and mark the order in. */
function Restock() {
  const { hold, bump, reportError, toast } = useHold();
  const nav = useNav();
  const short = hold.restock();
  if (!short.length) return null;
  const vendors = hold.vendors();
  const byVendor = new Map<string, typeof short>();
  for (const s of short) {
    const k = s.item.vendor?.toLowerCase() ?? "";
    byVendor.set(k, [...(byVendor.get(k) ?? []), s]);
  }
  const order = [...byVendor.keys()].sort((a, b) => (!a ? 1 : !b ? -1 : a.localeCompare(b)));

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      bump();
    } catch (e) {
      reportError(e);
    }
  };

  return (
    <section className="restock" aria-labelledby="restock-h">
      <h2 id="restock-h">
        <ShoppingCart size={16} aria-hidden="true" /> To reorder <span className="muted">{short.length}</span>
      </h2>
      <div className="restock-groups">
        {order.map((k) => {
          const list = byVendor.get(k)!;
          const name = k ? (vendors.get(k)?.name ?? list[0].item.vendor!) : "Anywhere";
          const url = k ? vendors.get(k)?.url : undefined;
          const lines = list.map((s) => `${s.item.name}${s.item.status === "low" ? " (low)" : ""}${s.item.link ? ` ${s.item.link}` : ""}`);
          return (
            <div key={k || "-"} className="restock-group">
              <header>
                <b>{name}</b>
                <span className="restock-actions">
                  {url ? (
                    <button className="small icon-text" onClick={() => void openUrl(url).catch(reportError)} title={url}>
                      <ExternalLink size={12} aria-hidden="true" /> Shop
                    </button>
                  ) : (
                    k && (
                      <button
                        className="ghost small icon-text"
                        onClick={() =>
                          nav.prompt({
                            title: `${name}'s website`,
                            label: "Web address",
                            placeholder: "https://…",
                            submitLabel: "Save",
                            onSubmit: (v) => run(() => hold.setVendor(list[0].file.path, name, v)),
                          })
                        }
                      >
                        <Link2 size={12} aria-hidden="true" /> Add link
                      </button>
                    )
                  )}
                  <ShareButton small title={`Copy or email the ${name} list`} getText={() => ({ subject: `To order${k ? ` from ${name}` : ""}`, body: lines.map((l) => `- ${l}`).join("\n") + "\n" })} />
                  {!k && (
                    <button
                      className="ghost small icon-text"
                      onClick={() => void run(async () => toast(`Added ${await hold.addToList("Shopping", list.map((s) => s.item.name))} to Shopping`))}
                      title="Put these on the shopping list"
                    >
                      <ShoppingCart size={12} aria-hidden="true" /> To Shopping
                    </button>
                  )}
                  <button
                    className="small icon-text"
                    onClick={() => void run(async () => toast(`${await hold.markStocked(list)} restocked`))}
                    title={`Mark everything here stocked (the order came)`}
                  >
                    <PackageCheck size={12} aria-hidden="true" /> Got them
                  </button>
                </span>
              </header>
              <ul>
                {list.map((s) => (
                  <li key={`${s.file.path}:${s.item.line}`} className={`s-${s.item.status}`}>
                    <span className={`stock-pill st-${s.item.status}`}>{s.item.status === "out" ? "Out" : "Low"}</span> {s.item.name}
                    {hold.stores().length > 1 && <span className="muted small"> · {s.file.title}</span>}
                    <button className="ghost small icon-btn" onClick={() => void run(() => hold.markStocked([s]))} title="Got it" aria-label={`Got ${s.item.name}`}>
                      <Check size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
