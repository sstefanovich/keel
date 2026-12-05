import { Check, Download, Globe, Link2, Loader2, MapPin, Pencil, Search, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatDate } from "../../core/dates";
import { Space } from "../../core/parse";
import {
  chromiumBookmarks,
  hostOf,
  INBOX,
  matchesWaypoint,
  parseTags,
  parseWaypointInput,
  planImport,
  Waypoint,
} from "../../core/waypoints";
import { BrowserProfile, browserBookmarks, fetchLinkTitle, isTauri, openUrl } from "../../lib/platform";
import { useClaude } from "../claudeSetting";
import { EmptyState } from "../EmptyState";
import { useHold } from "../HoldContext";
import { openOpts, useNav } from "../nav";
import { useSpace } from "../space";

type Sort = "newest" | "name" | "site";
const UNTAGGED = "\u0000untagged";
const PAGE = 200;
const keyOf = (w: Waypoint) => `${w.file}:${w.line}`;

/** The site's own icon (no third-party icon service), or a globe when it has none at /favicon.ico. */
function Favicon({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  const host = hostOf(url);
  if (failed || !/^https?:/i.test(url)) return <Globe size={16} className="waypoint-icon none" aria-hidden="true" />;
  return <img className="waypoint-icon" src={`${new URL(url).origin}/favicon.ico`} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} title={host} />;
}

/**
 * Waypoints: bookmarks from every browser in one place, kept as markdown in `bookmarks/` (or
 * `personal/bookmarks/`), one collection per file, tagged with #words and tied to projects with @key.
 */
export function WaypointsView({ initial, initialTag }: { initial?: string; initialTag?: string }) {
  const { hold, bump, reportError, toast } = useHold();
  const nav = useNav();
  const space = useSpace();
  const claude = useClaude().enabled;
  const [q, setQ] = useState(initial ?? "");
  const [tag, setTag] = useState<string | null>(initialTag ?? null);
  const [col, setCol] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>("newest");
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    setCol(null);
    setTag(null);
    setEditing(null);
  }, [space]);
  useEffect(() => setLimit(PAGE), [q, tag, col, sort]);

  const all = hold.waypoints(space);
  const files = hold.waypointFiles(space);
  const tags = hold.waypointTags(space);
  const untagged = all.filter((w) => !w.tags.length).length;
  const counts = new Map<string, number>();
  for (const w of all) counts.set(w.collection, (counts.get(w.collection) ?? 0) + 1);
  const collections = files.map((f) => f.path.split("/").pop()!.replace(/\.md$/, ""));

  const shown = all
    .filter((w) => (!col || w.collection === col) && (tag === null || (tag === UNTAGGED ? !w.tags.length : w.tags.includes(tag))) && matchesWaypoint(w, q))
    .sort((a, b) =>
      sort === "name"
        ? a.title.localeCompare(b.title)
        : sort === "site"
          ? hostOf(a.url).localeCompare(hostOf(b.url)) || a.title.localeCompare(b.title)
          : (b.added ?? "").localeCompare(a.added ?? "") || a.title.localeCompare(b.title),
    );

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      bump();
    } catch (e) {
      reportError(e);
    }
  };

  const openProject = (key: string, e: React.MouseEvent) => {
    const f = hold.projectByKey(key) ?? (hold.clients().get(key)?.path ? hold.get(hold.clients().get(key)!.path!) : undefined);
    if (f) nav.openFile(f.path, undefined, openOpts(e));
    else setQ(`@${key}`);
  };

  const tagWithClaude = () => {
    const folder = hold.waypointsFolder(space);
    const known = tags.slice(0, 40).map((t) => `#${t.tag}`).join(" ");
    nav.askClaude(
      `Tag my untagged bookmarks in ${folder}/ (each line is "- [Title](url) #tags @project — note"). ` +
        `Suggest one to three short lowercase #tags for each link that has none, reusing the tags I already have where they fit${known ? ` (${known})` : ""}. ` +
        `Show the suggestions grouped by tag first; when I agree, add the tags after each link's address and change nothing else on the line.`,
    );
  };

  return (
    <div className="page waypoints-page">
      <header className="page-head row">
        <div>
          <h1>Waypoints</h1>
          <p className="muted">Your bookmarks from Edge, Chrome and Brave in one place: tag them, gather them into collections, and tie them to projects.</p>
        </div>
        <div className="toolbar">
          {claude && (
            <button className="icon-text" onClick={tagWithClaude} disabled={!untagged} title={untagged ? `Claude suggests tags for the ${untagged} links without any` : "Every link has a tag"}>
              <Sparkles size={14} aria-hidden="true" /> Tag with Claude
            </button>
          )}
          <button className="icon-text" onClick={() => setImporting((v) => !v)} aria-expanded={importing}>
            <Download size={14} aria-hidden="true" /> Import from browsers
          </button>
        </div>
      </header>

      {importing && <ImportPanel space={space} onDone={() => setImporting(false)} />}
      <AddBox space={space} collection={col ?? INBOX} />

      {all.length === 0 ? (
        !importing && <EmptyState icon={MapPin} title="No waypoints yet">
          Import your bookmarks from Edge, Chrome and Brave, paste a link above, or capture one anywhere with <kbd>Ctrl Alt K</kbd> then <code>bm https://…</code>.
        </EmptyState>
      ) : (
        <>
          {files.length > 0 && (
            <nav className="recipe-collections" aria-label="Collections">
              <button className={`recipe-chip${col === null ? " on" : ""}`} aria-pressed={col === null} onClick={() => setCol(null)}>
                All <span className="recipe-chip-count">{all.length}</span>
              </button>
              {collections.map((c) => (
                <button key={c} className={`recipe-chip${col === c ? " on" : ""}`} aria-pressed={col === c} onClick={() => setCol(col === c ? null : c)}>
                  {c} <span className="recipe-chip-count">{counts.get(c) ?? 0}</span>
                </button>
              ))}
              {col && (
                <button className="link small" onClick={() => nav.openFile(hold.waypointPath(space, col))} title="Open the collection's file to edit it as text">
                  Open as text
                </button>
              )}
            </nav>
          )}
          <div className="recipe-tools">
            <div className="recipe-search">
              <Search size={15} aria-hidden="true" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by title, address, #tag, @project or note" aria-label="Filter waypoints" />
            </div>
            <select value={tag ?? ""} onChange={(e) => setTag(e.target.value || null)} aria-label="Tag">
              <option value="">Any tag</option>
              {untagged > 0 && <option value={UNTAGGED}>Untagged ({untagged})</option>}
              {tags.map((t) => (
                <option key={t.tag} value={t.tag}>
                  #{t.tag} ({t.count})
                </option>
              ))}
            </select>
            <label className="recipe-sort muted">
              Sort
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="newest">Newest</option>
                <option value="name">Name</option>
                <option value="site">Site</option>
              </select>
            </label>
            {(q || tag || col) && (
              <span className="recipe-count muted">
                {shown.length} of {all.length}
                <button
                  className="link small"
                  onClick={() => {
                    setQ("");
                    setTag(null);
                    setCol(null);
                  }}
                >
                  Clear
                </button>
              </span>
            )}
          </div>

          {shown.length === 0 ? (
            <p className="muted">Nothing matches{q ? ` “${q}”` : ""}.</p>
          ) : (
            <ul className="waypoint-list">
              {shown.slice(0, limit).map((w) =>
                editing === keyOf(w) ? (
                  <EditRow key={keyOf(w)} w={w} collections={collections} onDone={() => setEditing(null)} />
                ) : (
                  <li key={keyOf(w)} className="waypoint">
                    <Favicon url={w.url} />
                    <div className="waypoint-main">
                      <div className="waypoint-head">
                        <a
                          className="waypoint-title"
                          href={w.url}
                          title={w.url}
                          onClick={(e) => {
                            e.preventDefault();
                            void openUrl(w.url).catch(reportError);
                          }}
                        >
                          {w.title}
                        </a>
                        <span className="waypoint-host muted">{hostOf(w.url)}</span>
                      </div>
                      {(w.tags.length > 0 || w.mentions.length > 0 || w.note || !col) && (
                        <div className="waypoint-meta">
                          {!col && <span className="waypoint-col muted">{w.collection}</span>}
                          {w.tags.map((t) => (
                            <button key={t} className={`recipe-tag${tag === t ? " on" : ""}`} onClick={() => setTag(tag === t ? null : t)} title={`Show #${t}`}>
                              #{t}
                            </button>
                          ))}
                          {w.mentions.map((m) => (
                            <button key={m} className="recipe-tag mention" onClick={(e) => openProject(m, e)} title={`Open ${m}`}>
                              @{m}
                            </button>
                          ))}
                          {w.note && <span className="waypoint-note">{w.note}</span>}
                        </div>
                      )}
                    </div>
                    {w.added && <span className="waypoint-date muted">{formatDate(w.added)}</span>}
                    <span className="waypoint-actions">
                      <button className="ghost icon-btn small" onClick={() => setEditing(keyOf(w))} title="Edit" aria-label={`Edit ${w.title}`}>
                        <Pencil size={13} aria-hidden="true" />
                      </button>
                      {confirming === keyOf(w) ? (
                        <button
                          className="ghost small danger"
                          onClick={() =>
                            void run(async () => {
                              await hold.removeWaypoint(w);
                              setConfirming(null);
                              toast(`Removed ${w.title}`);
                            })
                          }
                          onBlur={() => setConfirming(null)}
                          autoFocus
                        >
                          Remove?
                        </button>
                      ) : (
                        <button className="ghost icon-btn small" onClick={() => setConfirming(keyOf(w))} title="Remove" aria-label={`Remove ${w.title}`}>
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  </li>
                ),
              )}
            </ul>
          )}
          {shown.length > limit && (
            <button className="link waypoint-more" onClick={() => setLimit(limit + PAGE)}>
              Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** Paste a link (with #tags, @project and a note after it); Keel looks up the page's title. */
function AddBox({ space, collection }: { space: Space; collection: string }) {
  const { hold, bump, reportError, toast } = useHold();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const p = parseWaypointInput(text);
    if (!p) {
      toast("Paste a web address that starts with https://");
      return;
    }
    const kept = hold.findWaypoint(space, p.url);
    if (kept) {
      toast(`Already kept in ${kept.collection}: ${kept.title}`);
      return;
    }
    setBusy(true);
    try {
      const title = (await fetchLinkTitle(p.url)) ?? hostOf(p.url);
      await hold.addWaypoint(space, collection, { ...p, title });
      setText("");
      bump();
      toast(`Added to ${collection}`);
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="recipe-add waypoint-add">
      <Link2 size={16} aria-hidden="true" />
      <input
        value={text}
        readOnly={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void add();
          if (e.key === "Escape") setText("");
        }}
        placeholder={`Paste a link, then any #tags, @project or a note (goes in ${collection})`}
        aria-label="Add a link"
        spellCheck={false}
      />
      {busy ? (
        <Loader2 size={15} className="spin" aria-label="Looking up the title" />
      ) : (
        <button className="primary" onClick={() => void add()} disabled={!text.trim()}>
          Add
        </button>
      )}
    </div>
  );
}

/** Edit a link in place: title, address, tags, project, note, collection. */
function EditRow({ w, collections, onDone }: { w: Waypoint; collections: string[]; onDone: () => void }) {
  const { hold, bump, reportError } = useHold();
  const [title, setTitle] = useState(w.title);
  const [url, setUrl] = useState(w.url);
  const [tags, setTags] = useState(w.tags.join(" "));
  const [mentions, setMentions] = useState(w.mentions.map((m) => `@${m}`).join(" "));
  const [note, setNote] = useState(w.note);
  const [collection, setCollection] = useState(w.collection);
  const save = async () => {
    try {
      await hold.updateWaypoint(
        w,
        {
          title: title.trim() || hostOf(url),
          url: url.trim(),
          tags: parseTags(tags),
          mentions: mentions.split(/[\s,]+/).map((m) => m.replace(/^@/, "").toLowerCase()).filter(Boolean),
          note,
          added: w.added,
        },
        collection.trim() || w.collection,
      );
      bump();
      onDone();
    } catch (e) {
      reportError(e);
    }
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") void save();
    if (e.key === "Escape") onDone();
  };
  return (
    <li className="waypoint editing">
      <div className="waypoint-form" onKeyDown={keys}>
        <label>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </label>
        <label>
          Address
          <input value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
        </label>
        <label>
          Tags
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="azure pricing" spellCheck={false} />
        </label>
        <label>
          Project
          <input value={mentions} onChange={(e) => setMentions(e.target.value)} placeholder="@portal-rebuild" spellCheck={false} />
        </label>
        <label className="wide">
          Note
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <label>
          Collection
          <input value={collection} onChange={(e) => setCollection(e.target.value)} list="waypoint-collections" />
          <datalist id="waypoint-collections">
            {collections.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <div className="waypoint-form-actions">
          <button className="primary icon-text small" onClick={() => void save()} disabled={!/^https?:\/\//i.test(url.trim())}>
            <Check size={13} aria-hidden="true" /> Save
          </button>
          <button className="ghost icon-text small" onClick={onDone}>
            <X size={13} aria-hidden="true" /> Cancel
          </button>
        </div>
      </div>
    </li>
  );
}

/** Pick browser profiles and bring their bookmarks in: new addresses only, top folders as collections. */
function ImportPanel({ space, onDone }: { space: Space; onDone: () => void }) {
  const { hold, bump, reportError, toast } = useHold();
  const [profiles, setProfiles] = useState<BrowserProfile[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const id = (p: BrowserProfile) => `${p.browser}/${p.profile}`;
  useEffect(() => {
    browserBookmarks()
      .then((ps) => {
        setProfiles(ps);
        setPicked(new Set(ps.filter((p) => chromiumBookmarks(p.json).length).map(id)));
      })
      .catch((e) => {
        setProfiles([]);
        reportError(e);
      });
  }, [reportError]);
  const parsed = useMemo(() => new Map((profiles ?? []).map((p) => [id(p), chromiumBookmarks(p.json)])), [profiles]);
  const plan = useMemo(
    () => planImport(hold.waypoints(space), [...picked].flatMap((k) => parsed.get(k) ?? [])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [picked, parsed, space, hold, hold.files.size],
  );
  const go = async () => {
    setBusy(true);
    try {
      const n = await hold.importWaypoints(space, plan);
      bump();
      toast(n ? `Imported ${n} link${n === 1 ? "" : "s"} into ${plan.add.size} collection${plan.add.size === 1 ? "" : "s"}` : "Nothing new to import");
      onDone();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="waypoint-import" aria-label="Import from browsers">
      <h2>Import from your browsers</h2>
      {profiles === null ? (
        <p className="muted">
          <Loader2 size={14} className="spin" aria-hidden="true" /> Looking for Edge, Chrome and Brave…
        </p>
      ) : profiles.length === 0 ? (
        <p className="muted">{isTauri ? "No Edge, Chrome or Brave bookmarks found on this computer." : "Importing from browsers works in the desktop app."}</p>
      ) : (
        <>
          <p className="muted small">
            Into your <strong>{space}</strong> Waypoints. Each browser folder becomes a collection, folders inside it become tags, and loose bookmarks go to {INBOX}. Addresses you already keep are skipped, so run it again any time to pick up new ones. Keel only reads your browsers' bookmarks; it never changes them.
          </p>
          <ul className="waypoint-profiles">
            {profiles.map((p) => {
              const n = parsed.get(id(p))?.length ?? 0;
              return (
                <li key={id(p)}>
                  <label className={n ? "" : "muted"}>
                    <input
                      type="checkbox"
                      checked={picked.has(id(p))}
                      disabled={!n}
                      onChange={() => {
                        const next = new Set(picked);
                        if (next.has(id(p))) next.delete(id(p));
                        else next.add(id(p));
                        setPicked(next);
                      }}
                    />
                    <strong>{p.browser}</strong> · {p.name}
                    <span className="muted"> {n ? `${n} bookmark${n === 1 ? "" : "s"}` : "no bookmarks"}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {plan.count > 0 && (
            <p className="small">
              {[...plan.add].map(([c, items]) => `${c} (${items.length})`).join(" · ")}
            </p>
          )}
          <div className="waypoint-import-actions">
            <button className="primary" onClick={() => void go()} disabled={busy || plan.count === 0}>
              {plan.count ? `Import ${plan.count} link${plan.count === 1 ? "" : "s"}` : "Nothing new"}
            </button>
            {plan.duplicates > 0 && <span className="muted small">{plan.duplicates} already here (or in two browsers) are skipped</span>}
            <button className="ghost" onClick={onDone}>
              Close
            </button>
          </div>
        </>
      )}
    </section>
  );
}
