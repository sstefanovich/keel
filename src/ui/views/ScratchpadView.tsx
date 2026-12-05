import { useSpace } from "../space";
import { Space } from "../../core/parse";
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  ArrowUpZA,
  Binary,
  Braces,
  CaseSensitive,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Copy,
  Eraser,
  FileDown,
  FilePlus,
  Flag,
  Link2,
  ListFilter,
  ListPlus,
  NotepadText,
  PanelRightClose,
  Pencil,
  Plus,
  Regex,
  Save,
  ScrollText,
  Search,
  ShieldCheck,
  Shrink,
  SortAsc,
  Sparkles,
  Type,
  WholeWord,
  WrapText,
  X,
} from "lucide-react";
import { KeyboardEvent, MouseEvent, MutableRefObject, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { today } from "../../core/dates";
import {
  appendLine,
  base64Decode,
  base64Encode,
  cleanTabName,
  Converted,
  findMatches,
  FindOptions,
  formatJson,
  lineCol,
  linesOf,
  looksLikeJson,
  MAIN_TAB_NAME,
  MAX_MATCHES,
  noteFromText,
  parseScratchTabs,
  replaceAll,
  replacementFor,
  ScratchTab,
  scratchManifestPath,
  serializeScratchTabs,
  sortLines,
  tabPath,
  takeText,
  tidyLines,
  uniqueLines,
  uniqueTabName,
  urlDecode,
  urlEncode,
} from "../../core/scratch";
import { setLiveScratch } from "../scratchStore";
import { confirmDialog, copyText, exportText } from "../../lib/platform";
import { useHold } from "../HoldContext";
import { MenuEntry, SEP, useContextMenu } from "../ContextMenu";
import { useNav } from "../nav";

const SAVE_DELAY = 400;
/** Past this size the footer stops checking whether the page is JSON on every keystroke. */
const JSON_CHECK_LIMIT = 1_000_000;
const activeKey = (space: Space) => `keel.scratchTab.${space}`;
const sideKey = (space: Space) => `keel.scratchSide.${space}`;
/** Lines kept in view around a found match */
const CONTEXT_LINES = 4;
/** Matches highlighted at most (the count goes higher) */
const MAX_MARKS = 2000;

/** The left pane, and the right one when the page is split. */
type Pane = "main" | "side";

/** What the page asks of a pane's editor. */
interface EditorHandle {
  /** Save now; resolves to the tab's text */
  flush: () => Promise<string>;
}

const focusPane = (pane: Pane) =>
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`.scratch-pane[data-pane="${pane}"] .scratch-area`)?.focus());

/**
 * Plain-text pages for transient jottings, one set per space. The first tab is the original
 * page (scratchpad.txt, personal/scratchpad.txt), where quick capture jots; more tabs are files
 * in scratch/ (personal/scratch/), listed in order in its tabs.json. No markdown.
 * Select text, or put the cursor on a line, and move it somewhere permanent.
 * Two tabs can be open side by side.
 */
export function ScratchpadView() {
  // keyed by space: switching saves this page and loads the other one
  const space = useSpace();
  return <ScratchTabs key={space} space={space} />;
}

function ScratchTabs({ space }: { space: Space }) {
  const { hold, reportError, toast } = useHold();
  const openMenu = useContextMenu();
  const [tabs, setTabs] = useState<ScratchTab[] | null>(null);
  const [active, setActive] = useState(() => localStorage.getItem(activeKey(space)) ?? MAIN_TAB_NAME);
  const [side, setSideName] = useState<string | null>(() => localStorage.getItem(sideKey(space)));
  const [focus, setFocus] = useState<Pane>("main");
  const [pending, setPending] = useState<Record<Pane, boolean>>({ main: false, side: false });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [dragName, setDragName] = useState<string | null>(null);
  const cancelled = useRef(false);
  const editors = { main: useRef<EditorHandle | null>(null), side: useRef<EditorHandle | null>(null) };
  const manifest = scratchManifestPath(space);
  const altKeys = useRef<(e: globalThis.KeyboardEvent) => void>(() => {});

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => altKeys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // the tab list, reloaded on coming back to the window (Claude may have added a tab)
  useEffect(() => {
    const load = async () => {
      const json = (await hold.fs.exists(manifest)) ? await hold.fs.read(manifest) : null;
      setTabs(parseScratchTabs(json, space));
    };
    void load().catch(reportError);
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [hold, manifest, space, reportError]);

  const byName = (name: string | null) => (name ? tabs?.find((t) => t.name.toLowerCase() === name.toLowerCase()) : undefined);
  const current = byName(active) ?? tabs?.[0];
  // the same tab never opens twice (two editors on one file would undo each other)
  const sideTab = byName(side);
  const split = sideTab && sideTab !== current ? sideTab : undefined;
  const paneOf = (t: ScratchTab): Pane | null => (t === current ? "main" : t === split ? "side" : null);
  const pane = split ? focus : "main";

  const show = (name: string) => {
    setActive(name);
    localStorage.setItem(activeKey(space), name);
  };
  const setSide = (name: string | null) => {
    setSideName(name);
    if (name) localStorage.setItem(sideKey(space), name);
    else localStorage.removeItem(sideKey(space));
    if (!name) setFocus("main");
  };
  const flushAll = async () => {
    await editors.main.current?.flush();
    await editors.side.current?.flush();
  };

  /** Open a tab in a pane; if the other pane has it, the two swap. */
  const showIn = async (where: Pane, name: string) => {
    await flushAll();
    const t = byName(name);
    if (!t || !current) return;
    if (where === "main" || !split) {
      if (split && t === split) setSide(current.name);
      show(t.name);
    } else {
      if (t === current) show(split.name);
      setSide(t.name);
    }
    setFocus(where === "side" && split ? "side" : "main");
  };

  const writeTabs = async (next: ScratchTab[]) => {
    setTabs(next);
    await hold.fs.write(manifest, serializeScratchTabs(next));
  };

  const setOptions = (tab: ScratchTab, patch: Partial<Pick<ScratchTab, "mono" | "nowrap">>) => {
    if (!tabs) return;
    writeTabs(tabs.map((t) => (t.path === tab.path ? { ...t, ...patch } : t))).catch(reportError);
  };

  const beginRename = (name: string) => {
    cancelled.current = false;
    setDraft(name);
    setRenaming(name);
  };

  /** A new tab, in the focused pane (or `into`), with its name box open. */
  const addTab = async (into: Pane = pane) => {
    if (!tabs) return;
    const name = uniqueTabName("Tab", tabs.map((t) => t.name));
    await flushAll();
    await writeTabs([...tabs, { name, path: tabPath(space, name) }]);
    if (into === "side") {
      setSide(name);
      setFocus("side");
    } else show(name);
    beginRename(name);
  };

  const toggleSplit = async () => {
    if (!tabs || !current) return;
    await flushAll();
    if (split) return setSide(null);
    // the tab after this one (or before it), else a new one
    const i = tabs.indexOf(current);
    const other = tabs[i + 1] ?? tabs[i - 1];
    if (!other) return addTab("side");
    setSide(other.name);
    setFocus("side");
  };

  const closeTab = async (tab: ScratchTab) => {
    if (!tabs || tab.main) return;
    const where = paneOf(tab);
    const text = where
      ? ((await editors[where].current?.flush()) ?? "")
      : (await hold.fs.exists(tab.path))
        ? await hold.fs.read(tab.path)
        : "";
    if (text.trim() && !(await confirmDialog(`Close “${tab.name}”? Its text is deleted.`, "Close tab"))) return;
    await flushAll();
    const i = tabs.indexOf(tab);
    const next = tabs.filter((t) => t !== tab);
    if (where === "side") setSide(null);
    else if (where === "main") {
      // the neighbour takes its place, unless it's open beside it: then the split closes
      const rest = next.filter((t) => t !== split);
      if (rest.length) show(rest[Math.min(i, rest.length - 1)].name);
      else if (split) {
        show(split.name);
        setSide(null);
      }
    }
    await writeTabs(next);
    if (await hold.fs.exists(tab.path)) await hold.fs.remove(tab.path);
  };

  const rename = async (tab: ScratchTab, wanted: string) => {
    setRenaming(null);
    // back to typing (a renamed tab's editor reloads and focuses itself)
    focusPane(pane);
    if (!tabs || tab.main) return;
    const name = cleanTabName(wanted);
    if (!name || name === tab.name) return;
    if (tabs.some((t) => t !== tab && t.name.toLowerCase() === name.toLowerCase())) {
      toast(`There's already a tab called “${name}”`);
      return;
    }
    const to = tabPath(space, name);
    await flushAll();
    if (await hold.fs.exists(tab.path)) {
      // a change of case only: go via another name, for file systems that ignore case
      if (to.toLowerCase() === tab.path.toLowerCase()) {
        const via = `${tab.path}.renaming`;
        await hold.fs.rename(tab.path, via);
        await hold.fs.rename(via, to);
      } else await hold.fs.rename(tab.path, to);
    }
    const where = paneOf(tab);
    await writeTabs(tabs.map((t) => (t === tab ? { ...t, name, path: to } : t)));
    if (where === "main") show(name);
    else if (where === "side") setSide(name);
  };

  const startRename = (tab: ScratchTab) => {
    if (tab.main) return toast("The first tab is the one quick capture jots on, so it keeps its name");
    beginRename(tab.name);
  };

  const drop = (target: ScratchTab) => {
    if (!tabs || !dragName || target.main) return;
    const from = tabs.findIndex((t) => t.name === dragName);
    const to = tabs.indexOf(target);
    setDragName(null);
    if (from < 1 || from === to) return;
    const next = [...tabs];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    writeTabs(next).catch(reportError);
  };

  const tabMenu = (e: MouseEvent, tab: ScratchTab) => {
    const entries: MenuEntry[] = [
      {
        label: "Open to the side",
        icon: Columns2,
        disabled: tab === current || tab === split,
        hint: tab === current ? "It's open on the left" : tab === split ? "It's open on the right" : undefined,
        onSelect: () => {
          setSide(tab.name);
          setFocus("side");
        },
      },
      { label: "Rename", icon: Pencil, shortcut: "F2", disabled: tab.main, hint: tab.main ? "Quick capture jots on this tab" : undefined, onSelect: () => startRename(tab) },
      { label: "Close", icon: X, danger: true, disabled: tab.main, onSelect: () => void closeTab(tab).catch(reportError) },
      SEP,
      { label: "New tab", icon: Plus, onSelect: () => void addTab().catch(reportError) },
    ];
    if (split) entries.push({ label: "Close the side pane", icon: PanelRightClose, onSelect: () => void toggleSplit().catch(reportError) });
    openMenu(e, entries);
  };

  // Alt+1…9 picks a tab for the focused pane, like a browser's Ctrl+1…9 (Ctrl+number is taken by the app).
  // On the window, so it works wherever the focus is while the page is open.
  altKeys.current = (e: globalThis.KeyboardEvent) => {
    if (!tabs || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const n = /^Digit([1-9])$/.exec(e.code)?.[1];
    if (!n) return;
    // the Claude panel and dialogs keep their own keys
    if ((e.target as Element | null)?.closest?.(".claude-panel, .modal")) return;
    e.preventDefault();
    const t = n === "9" ? tabs[tabs.length - 1] : tabs[Number(n) - 1];
    if (t) void showIn(pane, t.name).catch(reportError);
  };

  if (!tabs || !current) return <div className="scratch-page" />;

  const strip = (
    <div className="scratch-tabs" role="tablist" aria-label="Scratchpad tabs">
      {tabs.map((t, i) => {
        const where = paneOf(t);
        return renaming === t.name ? (
          <input
            key={t.path}
            className="scratch-tab-rename"
            value={draft}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (cancelled.current) return;
              void rename(t, draft).catch(reportError);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              else if (e.key === "Escape") {
                // removing the box may blur it: that mustn't rename
                cancelled.current = true;
                setRenaming(null);
                focusPane(pane);
              }
            }}
            aria-label="Tab name"
            maxLength={60}
          />
        ) : (
          <div
            key={t.path}
            role="tab"
            aria-selected={where === pane}
            tabIndex={where === pane ? 0 : -1}
            className={`scratch-tab${where === pane ? " on" : where ? " open" : ""}${dragName === t.name ? " dragging" : ""}`}
            title={`${t.main ? "Quick capture jots here" : "Double-click to rename"}${i < 9 ? ` · Alt+${i + 1}` : ""}${where && split ? ` · open on the ${where === "main" ? "left" : "right"}` : ""}`}
            draggable={!t.main}
            onDragStart={() => setDragName(t.name)}
            onDragEnd={() => setDragName(null)}
            onDragOver={(e) => !t.main && dragName && e.preventDefault()}
            onDrop={() => drop(t)}
            onClick={() => {
              // a tab open in either pane just takes the focus there
              if (where) {
                setFocus(where);
                focusPane(where);
              } else void showIn(pane, t.name).catch(reportError);
            }}
            onDoubleClick={() => startRename(t)}
            onAuxClick={(e) => e.button === 1 && !t.main && void closeTab(t).catch(reportError)}
            onContextMenu={(e) => tabMenu(e, t)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                void showIn(pane, t.name).catch(reportError);
              } else if (e.key === "F2") startRename(t);
            }}
          >
            <span className="scratch-tab-name">{t.name}</span>
            {!t.main && (
              <button
                className="scratch-tab-close"
                tabIndex={-1}
                title="Close tab"
                aria-label={`Close ${t.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void closeTab(t).catch(reportError);
                }}
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
      <button className="ghost scratch-tab-add" onClick={() => void addTab().catch(reportError)} title="New tab" aria-label="New tab">
        <Plus size={15} aria-hidden="true" />
      </button>
      <span className="spacer" />
      <button
        className={`ghost scratch-split${split ? " on" : ""}`}
        onClick={() => void toggleSplit().catch(reportError)}
        aria-pressed={!!split}
        title={split ? "Back to one tab at a time" : "Show two tabs side by side"}
      >
        <Columns2 size={15} aria-hidden="true" />
      </button>
    </div>
  );

  const editor = (where: Pane, tab: ScratchTab) => (
    <ScratchEditor
      key={tab.path}
      pane={where}
      tab={tab}
      space={space}
      handle={editors[where]}
      split={!!split}
      focused={where === pane}
      onFocus={() => setFocus(where)}
      onPending={(p) => setPending((s) => (s[where] === p ? s : { ...s, [where]: p }))}
      onCloseSide={where === "side" ? () => void toggleSplit().catch(reportError) : undefined}
      setOptions={(p) => setOptions(tab, p)}
    />
  );
  const edited = pending.main || (!!split && pending.side);

  return (
    <div className="scratch-page">
      <header className="scratch-head">
        <div className="scratch-title">
          <NotepadText size={18} aria-hidden="true" />
          <h1>{space === "personal" ? "Personal scratchpad" : "Scratchpad"}</h1>
          <span className={`save-status ${edited ? "pending" : "saved"}`} role="status">
            {edited ? <span className="save-dot" aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}
            {edited ? "Edited" : "Saved"}
          </span>
        </div>
        {strip}
      </header>
      <div className={`scratch-panes${split ? " split" : ""}`}>
        {editor("main", current)}
        {split && editor("side", split)}
      </div>
    </div>
  );
}

function ScratchEditor({
  pane,
  tab,
  space,
  handle,
  split,
  focused,
  onFocus,
  onPending,
  onCloseSide,
  setOptions,
}: {
  pane: Pane;
  tab: ScratchTab;
  space: Space;
  handle: MutableRefObject<EditorHandle | null>;
  /** Two panes are showing: labels shrink to icons */
  split: boolean;
  /** The pane the tab strip and Alt+number act on */
  focused: boolean;
  onFocus: () => void;
  onPending: (pending: boolean) => void;
  onCloseSide?: () => void;
  setOptions: (patch: Partial<Pick<ScratchTab, "mono" | "nowrap">>) => void;
}) {
  const path = tab.path;
  const { hold, bump, reportError, toast } = useHold();
  const nav = useNav();
  const openMenu = useContextMenu();
  const [text, setText] = useState<string | null>(null);
  const [status, setStatus] = useState<"saved" | "pending">("saved");
  const [hasSel, setHasSel] = useState(false);
  const [caret, setCaret] = useState({ line: 1, col: 1 });
  const area = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef("");
  const saved = useRef("");

  useEffect(() => onPending(status === "pending"), [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (latest.current === saved.current) return setStatus("saved");
    const content = latest.current;
    try {
      await hold.fs.write(path, content);
      saved.current = content;
      if (latest.current === content) setStatus("saved");
    } catch (e) {
      reportError(e);
    }
  }, [hold, path, reportError]);

  useEffect(() => {
    const mine: EditorHandle = {
      flush: async () => {
        await save();
        return latest.current;
      },
    };
    handle.current = mine;
    return () => {
      // a pane's next editor may already have taken the handle
      if (handle.current === mine) handle.current = null;
    };
  }, [handle, save]);

  // load, and reload when coming back to the window (Claude or another app may have edited it)
  useEffect(() => {
    let first = true;
    const load = async () => {
      if (timer.current !== undefined) return; // don't clobber unsaved typing
      const content = (await hold.fs.exists(path)) ? await hold.fs.read(path) : "";
      if (content !== latest.current || first) {
        first = false;
        latest.current = saved.current = content;
        setText(content);
      }
    };
    void load().catch(reportError);
    window.addEventListener("focus", load);
    return () => {
      window.removeEventListener("focus", load);
      void save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold]);

  // ready to type, unless a tab is being named (a new tab opens with its name box) or the other pane has the focus
  useEffect(() => {
    if (text !== null && focused && !(document.activeElement instanceof HTMLInputElement)) area.current?.focus();
    if (text !== null) syncSel();
  }, [text === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (v: string) => {
    latest.current = v;
    setText(v);
    setStatus("pending");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(save, SAVE_DELAY);
  };

  // quick capture's "Scratch" appends to the first tab while it's open
  useEffect(() => {
    if (!tab.main) return;
    return setLiveScratch(space, async (t) => {
      change(appendLine(latest.current, t));
      await save();
    });
  }, [save, tab.main]); // eslint-disable-line react-hooks/exhaustive-deps

  const syncSel = () => {
    const el = area.current;
    if (!el) return;
    setHasSel(el.selectionStart !== el.selectionEnd);
    setCaret(lineCol(el.value, el.selectionEnd));
  };

  /** Replace part of the page as an edit (so Ctrl+Z undoes it), then select what went in. */
  const replace = (start: number, end: number, insert: string) => {
    const el = area.current;
    if (!el) return;
    const expected = el.value.slice(0, start) + insert + el.value.slice(end);
    el.focus();
    el.setSelectionRange(start, end);
    const done = insert ? document.execCommand("insertText", false, insert) : start === end || document.execCommand("delete");
    if (!done || el.value !== expected) {
      el.value = expected;
      change(expected);
    }
    el.setSelectionRange(start, start + insert.length);
    syncSel();
  };

  /** The selection, or the whole page when nothing is selected. */
  const target = () => {
    const el = area.current!;
    const [s, e] = el.selectionStart === el.selectionEnd ? [0, el.value.length] : [el.selectionStart, el.selectionEnd];
    return { start: s, end: e, text: el.value.slice(s, e), whole: s === 0 && e === el.value.length };
  };

  const json = (opts: { indent?: number; sort?: boolean }, done: string) => {
    if (!area.current) return;
    const t = target();
    const r = formatJson(t.text, opts);
    if (!r.ok) {
      const where = r.line ? ` (line ${r.line + (t.whole ? 0 : lineCol(area.current.value, t.start).line - 1)}, column ${r.col})` : "";
      toast(`Not valid JSON: ${r.error}${where}`);
      if (r.at !== undefined) {
        const at = t.start + r.at;
        area.current.focus();
        area.current.setSelectionRange(at, Math.min(at + 1, t.end));
        syncSel();
      }
      return;
    }
    const out = t.whole && /\n$/.test(t.text) ? `${r.text}\n` : r.text;
    if (out !== t.text) replace(t.start, t.end, out);
    // a whole-tab format leaves the cursor at the top rather than everything selected
    if (t.whole && area.current) {
      area.current.setSelectionRange(0, 0);
      area.current.scrollTop = 0;
      syncSel();
    }
    if (!tab.mono) setOptions({ mono: true });
    toast(r.repaired ? `${done}, after removing comments, trailing commas or single quotes` : done);
  };

  const validate = () => {
    if (!area.current) return;
    const t = target();
    const r = formatJson(t.text);
    if (r.ok) return toast(r.repaired ? "Nearly valid JSON: Format will fix its comments, trailing commas or single quotes" : "Valid JSON");
    json({}, "");
  };

  const lines = (fn: (s: string) => string, what: string) => {
    if (!area.current) return;
    const t = target();
    const out = fn(t.text);
    if (out === t.text) return toast(`Nothing to change`);
    replace(t.start, t.end, out);
    toast(what);
  };

  /** Encode or decode the selection or tab (a whole tab's final newline stays out of it). */
  const convert = (fn: (s: string) => Converted, done: string) => {
    if (!area.current) return;
    const t = target();
    const end = t.whole ? (/\s*$/.exec(t.text)?.[0] ?? "") : "";
    const src = t.text.slice(0, t.text.length - end.length);
    if (!src) return toast("Nothing to convert");
    const r = fn(src);
    if (!r.ok) return toast(r.error);
    if (r.text === src) return toast("Nothing to change");
    replace(t.start, t.start + src.length, r.text);
    if (t.whole) {
      area.current.setSelectionRange(0, 0);
      syncSel();
    }
    toast(done);
  };
  const ok = (f: (s: string) => string) => (s: string): Converted => ({ ok: true, text: f(s) });

  /** Tab and Shift+Tab indent and outdent (in monospace tabs, where indentation matters). */
  const indent = (out: boolean) => {
    const el = area.current!;
    const { selectionStart: s, selectionEnd: e, value } = el;
    if (!out && s === e) return replace(s, e, "  ");
    const from = value.lastIndexOf("\n", s - 1) + 1;
    const to = e > s && value[e - 1] === "\n" ? e - 1 : value.indexOf("\n", e) === -1 ? value.length : value.indexOf("\n", e);
    const block = value.slice(from, to);
    const next = block
      .split("\n")
      .map((l) => (out ? l.replace(/^( {1,2}|\t)/, "") : `  ${l}`))
      .join("\n");
    if (next !== block) replace(from, to, next);
  };

  // ---------- find & replace ----------

  const [finding, setFinding] = useState<null | { replace: boolean }>(null);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [opts, setOpts] = useState<FindOptions>({});
  /** The match shown is the first one starting here or later */
  const [anchor, setAnchor] = useState(0);
  /** Bumped when the shown match should be selected and scrolled to */
  const [revealTick, setRevealTick] = useState(0);
  const findBox = useRef<HTMLInputElement>(null);
  const replaceBox = useRef<HTMLInputElement>(null);

  const found = useMemo(() => (finding && text !== null ? findMatches(text, query, opts) : { matches: [] }), [finding, text, query, opts]);
  const { matches } = found;
  const shown = matches.length ? Math.max(0, matches.findIndex((m) => m[0] >= anchor)) : -1;

  const openFind = (withReplace: boolean) => {
    const el = area.current;
    // on first opening, a short one-line selection is what to look for (once open, the
    // selection is usually the match itself, and the search stays as typed)
    if (el && !finding) {
      const sel = el.value.slice(el.selectionStart, el.selectionEnd);
      if (sel && !sel.includes("\n") && sel.length <= 200) setQuery(sel);
      setAnchor(el.selectionStart);
    }
    setFinding((f) => ({ replace: withReplace || !!f?.replace }));
    setRevealTick((n) => n + 1);
    requestAnimationFrame(() => {
      const box = withReplace && query ? replaceBox.current : findBox.current;
      box?.focus();
      box?.select();
    });
  };

  const closeFind = () => {
    setFinding(null);
    area.current?.focus();
  };

  // select the shown match and scroll it into view, keeping the typing in the find bar
  useEffect(() => {
    const el = area.current;
    const m = matches[shown];
    if (!el || !finding || !m) return;
    const back = document.activeElement;
    // a textarea scrolls its caret into view when it takes the focus: show a few lines either
    // side first, so the match doesn't sit on the very edge
    const v = el.value;
    let before = m[0];
    let after = m[1];
    for (let i = 0; i < CONTEXT_LINES; i++) {
      before = Math.max(0, v.lastIndexOf("\n", before - 1));
      const nl = v.indexOf("\n", after + 1);
      after = nl === -1 ? v.length : nl;
    }
    for (const at of [before, after]) {
      el.blur();
      el.setSelectionRange(at, at);
      el.focus();
    }
    el.setSelectionRange(m[0], m[1]);
    if (back instanceof HTMLInputElement) back.focus();
    syncMirror();
    syncSel();
  }, [revealTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // the highlight layer behind the text: every match marked, the shown one more strongly
  const mirror = useRef<HTMLDivElement>(null);
  const syncMirror = () => {
    if (mirror.current && area.current) {
      mirror.current.scrollTop = area.current.scrollTop;
      mirror.current.scrollLeft = area.current.scrollLeft;
    }
  };
  const marks = useMemo(() => {
    if (!finding || text === null || !matches.length) return null;
    const out: ReactNode[] = [];
    let at = 0;
    matches.slice(0, MAX_MARKS).forEach((m, i) => {
      out.push(text.slice(at, m[0]), <mark key={i} className={i === shown ? "cur" : undefined}>{text.slice(m[0], m[1])}</mark>);
      at = m[1];
    });
    // a final newline needs something after it to take up its line
    out.push(text.slice(at), "​");
    return out;
  }, [finding, text, matches, shown]);
  useLayoutEffect(syncMirror, [marks]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = (by: 1 | -1) => {
    if (!matches.length) return;
    const i = (shown + by + matches.length) % matches.length;
    setAnchor(matches[i][0]);
    setRevealTick((n) => n + 1);
  };

  const replaceOne = () => {
    const m = matches[shown];
    if (!m || text === null) return;
    const back = document.activeElement;
    const insert = replacementFor(text, m, query, replacement, opts);
    replace(m[0], m[1], insert);
    // on to the next match after what went in
    setAnchor(m[0] + insert.length);
    setRevealTick((n) => n + 1);
    if (back instanceof HTMLElement) back.focus();
  };

  const replaceEvery = () => {
    if (text === null || !matches.length) return;
    const r = replaceAll(text, query, replacement, opts);
    const back = document.activeElement;
    replace(0, text.length, r.text);
    area.current?.setSelectionRange(0, 0);
    if (back instanceof HTMLElement) back.focus();
    toast(`Replaced ${r.count} match${r.count === 1 ? "" : "es"}`);
  };

  const toggleOpt = (k: keyof FindOptions) => {
    setOpts((o) => ({ ...o, [k]: !o[k] }));
    setRevealTick((n) => n + 1);
  };

  const findKeys = (e: KeyboardEvent<HTMLInputElement>, onEnter: () => void) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.ctrlKey && e.altKey) replaceEvery();
      else onEnter();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeFind();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === "f" || e.key.toLowerCase() === "h")) {
      e.preventDefault();
      openFind(e.key.toLowerCase() === "h");
    } else if (e.altKey && !e.ctrlKey && !e.metaKey) {
      // Alt+C, Alt+W, Alt+R toggle the options, as in VS Code
      const k = ({ KeyC: "matchCase", KeyW: "wholeWord", KeyR: "regex" } as const)[e.code as "KeyC" | "KeyW" | "KeyR"];
      if (k) {
        e.preventDefault();
        toggleOpt(k);
      }
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
    const key = e.key.toLowerCase();
    if (ctrl && !e.shiftKey && key === "s") {
      e.preventDefault();
      void save().then(() => toast("Saved"));
    } else if (ctrl && !e.shiftKey && (key === "f" || key === "h")) {
      e.preventDefault();
      openFind(key === "h");
    } else if (e.key === "F3" && finding) {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape" && finding) {
      e.preventDefault();
      setFinding(null);
    } else if (e.altKey && e.shiftKey && !e.ctrlKey && e.code === "KeyF") {
      e.preventDefault();
      json({ indent: 2 }, "Formatted JSON");
    } else if (e.key === "Tab" && tab.mono && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      indent(e.shiftKey);
    }
  };

  // ---------- moving and saving ----------

  /** Take the selection (or the cursor's line) out of the page and hand it to `use`. */
  const move = async (what: string, use: (taken: string) => Promise<string>) => {
    const el = area.current;
    if (!el) return;
    const { taken, rest, at } = takeText(el.value, el.selectionStart, el.selectionEnd);
    if (!taken) return toast("Select some text, or put the cursor on a line, first");
    try {
      const where = await use(taken);
      change(rest);
      await save();
      bump();
      toast(`${what} → ${where}`);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(at, at);
      });
    } catch (e) {
      reportError(e);
    }
  };

  const makeNote = async (title: string, body: string) => {
    const note = await hold.createNote(title, hold.notesFolder(space));
    if (body) await hold.save(note, `${(await hold.fs.read(note)).replace(/\s+$/, "")}\n${body}\n`);
    return note;
  };

  const toNote = () =>
    move("Moved to a note", async (t) => {
      const { title, body } = noteFromText(t);
      const note = await makeNote(title, body);
      return `“${hold.get(note)?.title ?? title}”`;
    });

  const toTasks = () =>
    move("Added as tasks", async (t) => {
      const log = await hold.ensureLog(today(), today(), space);
      await hold.appendTo(log, "Tasks", linesOf(t).map((l) => `- [ ] ${l}`).join("\n"));
      return "today's log";
    });

  const toLog = () =>
    move("Added to the log", async (t) => {
      const log = await hold.ensureLog(today(), today(), space);
      await hold.appendTo(log, "Log", linesOf(t).map((l) => `- ${l}`).join("\n"));
      return "today's log";
    });

  const toFlag = () =>
    move("Hoisted a flag", async (t) => {
      await hold.hoistFlag(t, "yellow", undefined, space);
      return "the Flags board";
    });

  /** Copy the tab (or the selection) into a new note, leaving the scratchpad as it is. */
  const saveAsNote = async () => {
    if (!area.current) return;
    const t = target();
    const body = t.text.trim();
    if (!body) return toast("Nothing to save");
    try {
      let note: { title: string; body: string };
      if (looksLikeJson(body) === "valid") note = { title: tab.main ? "Scratch JSON" : tab.name, body: `\`\`\`json\n${body}\n\`\`\`` };
      else if (t.whole && !tab.main) note = { title: tab.name, body: tab.mono ? `\`\`\`\n${body}\n\`\`\`` : body };
      else note = noteFromText(body);
      await save();
      const path = await makeNote(note.title, note.body);
      bump();
      toast(`Saved a copy as “${hold.get(path)?.title ?? note.title}”`);
      nav.go({ kind: "file", path }, { newTab: true });
    } catch (e) {
      reportError(e);
    }
  };

  const saveToFile = async () => {
    if (!area.current) return;
    const t = target();
    if (!t.text.trim()) return toast("Nothing to save");
    const ext = looksLikeJson(t.text) === "valid" ? "json" : "txt";
    const name = `${tab.main ? (space === "personal" ? "personal scratchpad" : "scratchpad") : tab.name}.${ext}`;
    try {
      if (await exportText(name, t.text)) toast("Saved to file");
    } catch (e) {
      reportError(e);
    }
  };

  const copyAll = async () => {
    if (!area.current) return;
    const t = target();
    await copyText(t.text);
    toast(t.whole ? "Copied the tab" : "Copied the selection");
  };

  const clear = async () => {
    if (!text?.trim()) return;
    if (!(await confirmDialog(`Clear the whole “${tab.name}” tab? Anything you haven't moved is lost.`, "Clear"))) return;
    replace(0, area.current?.value.length ?? 0, "");
    await save();
  };

  const dropMenu = (e: MouseEvent<HTMLButtonElement>, entries: MenuEntry[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    // back to the text when the menu goes (before its action runs, which may move the focus itself)
    openMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => e.preventDefault() }, entries, () => area.current?.focus());
  };

  const scope = hasSel ? "the selection" : "the whole tab";

  const jsonMenu = (e: MouseEvent<HTMLButtonElement>) =>
    dropMenu(e, [
      { label: "Format", icon: Braces, shortcut: "Alt+Shift+F", hint: `Pretty-print ${scope}`, onSelect: () => json({ indent: 2 }, "Formatted JSON") },
      { label: "Format, keys sorted", icon: SortAsc, onSelect: () => json({ indent: 2, sort: true }, "Formatted JSON, keys sorted") },
      { label: "Minify", icon: Shrink, hint: `Squeeze ${scope} onto one line`, onSelect: () => json({ indent: 0 }, "Minified JSON") },
      SEP,
      { label: "Check it's valid", icon: ShieldCheck, onSelect: validate },
    ]);

  const toolsMenu = (e: MouseEvent<HTMLButtonElement>) =>
    dropMenu(e, [
      { label: "Find", icon: Search, shortcut: "Ctrl+F", onSelect: () => openFind(false) },
      { label: "Replace", icon: Search, shortcut: "Ctrl+H", onSelect: () => openFind(true) },
      SEP,
      { label: "Sort lines A→Z", icon: ArrowDownAZ, hint: `Sorts ${scope}`, onSelect: () => lines((s) => sortLines(s), "Sorted") },
      { label: "Sort lines Z→A", icon: ArrowUpZA, onSelect: () => lines((s) => sortLines(s, true), "Sorted") },
      { label: "Remove duplicate lines", icon: ListFilter, onSelect: () => lines(uniqueLines, "Removed duplicate lines") },
      { label: "Tidy whitespace", icon: Sparkles, hint: "Trailing spaces, and runs of blank lines", onSelect: () => lines(tidyLines, "Tidied") },
      SEP,
      { label: "Base64 encode", icon: Binary, hint: `Encodes ${scope} (as UTF-8)`, onSelect: () => convert(ok(base64Encode), "Encoded as Base64") },
      { label: "Base64 decode", icon: Binary, hint: "Standard or URL-safe Base64", onSelect: () => convert(base64Decode, "Decoded from Base64") },
      { label: "URL encode", icon: Link2, hint: `Percent-encodes ${scope}`, onSelect: () => convert(ok(urlEncode), "URL-encoded") },
      { label: "URL decode", icon: Link2, onSelect: () => convert(urlDecode, "URL-decoded") },
      SEP,
      { label: "Monospace font", icon: tab.mono ? Check : Type, hint: "Also makes Tab indent", onSelect: () => setOptions({ mono: !tab.mono }) },
      { label: "Wrap long lines", icon: tab.nowrap ? WrapText : Check, onSelect: () => setOptions({ nowrap: !tab.nowrap }) },
    ]);

  const saveMenu = (e: MouseEvent<HTMLButtonElement>) =>
    dropMenu(e, [
      { label: "Save now", icon: Save, shortcut: "Ctrl+S", hint: "It also saves as you type", onSelect: () => void save().then(() => toast("Saved")) },
      { label: "Save a copy as a note", icon: FilePlus, hint: `Copies ${scope} into a new note`, onSelect: () => void saveAsNote() },
      { label: "Save to a file…", icon: FileDown, hint: `Saves ${scope} outside your Keel folder`, onSelect: () => void saveToFile() },
      { label: "Copy", icon: Copy, hint: `Copies ${scope}`, onSelect: () => void copyAll().catch(reportError) },
    ]);

  const moveTarget = hasSel ? "selection" : "line";
  const stats = useMemo(() => {
    const t = text ?? "";
    return {
      lines: t ? t.replace(/\n$/, "").split("\n").length : 0,
      words: t.trim() ? t.trim().split(/\s+/).length : 0,
      chars: t.length,
      json: t.length <= JSON_CHECK_LIMIT ? looksLikeJson(t) : null,
    };
  }, [text]);

  const count = found.error
    ? found.error
    : !query
      ? ""
      : matches.length
        ? `${shown + 1} of ${matches.length}${matches.length >= MAX_MATCHES ? "+" : ""}`
        : "No results";

  return (
    <section
      className={`scratch-pane${focused ? " focused" : ""}`}
      data-pane={pane}
      onFocusCapture={onFocus}
      onMouseDown={onFocus}
      aria-label={`${tab.name} tab`}
    >
      {split && (
        <div className="scratch-pane-head">
          <span className="scratch-pane-name">{tab.name}</span>
          {onCloseSide && (
            <button className="ghost icon" onClick={onCloseSide} title="Close the side pane" aria-label="Close the side pane">
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <div className="scratch-actions" role="toolbar" aria-label="Scratchpad actions">
        <span className="muted small btn-label">Move {moveTarget} to:</span>
        <button onClick={toNote} title={`Move the ${moveTarget} to a new note: the first line becomes its title`}>
          <FilePlus size={14} aria-hidden="true" /> <span className="btn-label">New note</span>
        </button>
        <button onClick={toTasks} title={`Move the ${moveTarget} to today's log: each line becomes a task`}>
          <ListPlus size={14} aria-hidden="true" /> <span className="btn-label">Tasks</span>
        </button>
        <button onClick={toLog} title={`Move the ${moveTarget} to today's log, under Log`}>
          <ScrollText size={14} aria-hidden="true" /> <span className="btn-label">Today's log</span>
        </button>
        <button onClick={toFlag} title={`Pin the ${moveTarget} as a Flag`}>
          <Flag size={14} aria-hidden="true" /> <span className="btn-label">Flag</span>
        </button>
        <span className="spacer" />
        <button className="ghost" onClick={() => (finding ? closeFind() : openFind(false))} aria-pressed={!!finding} title="Find and replace (Ctrl+F, Ctrl+H)">
          <Search size={14} aria-hidden="true" /> <span className="btn-label">Find</span>
        </button>
        <button className="ghost" onClick={jsonMenu} title="Format, minify or check JSON" aria-haspopup="menu">
          <Braces size={14} aria-hidden="true" /> <span className="btn-label">JSON</span> <ChevronDown size={12} aria-hidden="true" />
        </button>
        <button className="ghost" onClick={toolsMenu} title="Sort and tidy lines, encode and decode, font and wrapping" aria-haspopup="menu">
          <ListFilter size={14} aria-hidden="true" /> <span className="btn-label">Tools</span> <ChevronDown size={12} aria-hidden="true" />
        </button>
        <button className="ghost" onClick={saveMenu} title="Save now, as a note, or to a file" aria-haspopup="menu">
          <Save size={14} aria-hidden="true" /> <span className="btn-label">Save</span> <ChevronDown size={12} aria-hidden="true" />
        </button>
        <button className="ghost danger" onClick={clear} disabled={!text?.trim()} title="Empty this tab">
          <Eraser size={14} aria-hidden="true" /> <span className="btn-label">Clear</span>
        </button>
      </div>
      {finding && (
        <div className="scratch-find" role="search">
          <button
            className="ghost icon"
            onClick={() => setFinding({ replace: !finding.replace })}
            aria-expanded={finding.replace}
            title={finding.replace ? "Hide replace" : "Replace too (Ctrl+H)"}
            aria-label="Toggle replace"
          >
            {finding.replace ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          </button>
          <div className="scratch-find-rows">
            <div className="scratch-find-row">
              <input
                ref={findBox}
                className={found.error || (query && !matches.length) ? "invalid" : ""}
                value={query}
                placeholder="Find"
                aria-label="Find"
                spellCheck={false}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setRevealTick((n) => n + 1);
                }}
                onKeyDown={(e) => findKeys(e, () => step(e.shiftKey ? -1 : 1))}
              />
              <button className={`ghost icon${opts.matchCase ? " on" : ""}`} aria-pressed={!!opts.matchCase} onClick={() => toggleOpt("matchCase")} title="Match case (Alt+C)">
                <CaseSensitive size={15} aria-hidden="true" />
              </button>
              <button className={`ghost icon${opts.wholeWord ? " on" : ""}`} aria-pressed={!!opts.wholeWord} onClick={() => toggleOpt("wholeWord")} title="Whole words (Alt+W)">
                <WholeWord size={15} aria-hidden="true" />
              </button>
              <button className={`ghost icon${opts.regex ? " on" : ""}`} aria-pressed={!!opts.regex} onClick={() => toggleOpt("regex")} title="Regular expression (Alt+R)">
                <Regex size={15} aria-hidden="true" />
              </button>
              <span className={`scratch-find-count small${found.error ? " error" : ""}`} role="status">
                {count}
              </span>
              <button className="ghost icon" onClick={() => step(-1)} disabled={!matches.length} title="Previous (Shift+Enter)" aria-label="Previous match">
                <ArrowUp size={14} aria-hidden="true" />
              </button>
              <button className="ghost icon" onClick={() => step(1)} disabled={!matches.length} title="Next (Enter)" aria-label="Next match">
                <ArrowDown size={14} aria-hidden="true" />
              </button>
              <button className="ghost icon" onClick={closeFind} title="Close (Escape)" aria-label="Close find">
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            {finding.replace && (
              <div className="scratch-find-row">
                <input
                  ref={replaceBox}
                  value={replacement}
                  placeholder={opts.regex ? "Replace ($1 for a group)" : "Replace"}
                  aria-label="Replace with"
                  spellCheck={false}
                  onChange={(e) => setReplacement(e.target.value)}
                  onKeyDown={(e) => findKeys(e, replaceOne)}
                />
                <button className="ghost" onClick={replaceOne} disabled={!matches.length} title="Replace this match (Enter)">
                  Replace
                </button>
                <button className="ghost" onClick={replaceEvery} disabled={!matches.length} title="Replace every match (Ctrl+Alt+Enter)">
                  All
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      <div className={`scratch-area-wrap${tab.mono ? " mono" : ""}${tab.nowrap ? " nowrap" : ""}`}>
      {marks && (
        <div ref={mirror} className="scratch-marks" aria-hidden="true">
          {marks}
        </div>
      )}
      <textarea
        ref={area}
        onScroll={syncMirror}
        className="scratch-area"
        value={text ?? ""}
        wrap={tab.nowrap ? "off" : "soft"}
        placeholder={
          tab.main
            ? "Jot anything here. No formatting, nothing to file.\n\nWhen something turns out to matter, select it (or put the cursor on its line) and move it with the buttons above. Use + for more tabs."
            : "A tab for anything: paste JSON and format it, keep a list, draft a reply…"
        }
        spellCheck={!tab.mono}
        onChange={(e) => change(e.target.value)}
        onKeyDown={onKey}
        onSelect={syncSel}
        onKeyUp={syncSel}
        onMouseUp={syncSel}
        onBlur={() => void save()}
        disabled={text === null}
        aria-label={`Scratchpad: ${tab.name}`}
      />
      </div>
      <footer className="scratch-foot muted small">
        Ln {caret.line}, Col {caret.col} · {stats.lines} line{stats.lines === 1 ? "" : "s"} · {stats.words} word{stats.words === 1 ? "" : "s"} · {stats.chars} char
        {stats.chars === 1 ? "" : "s"}
        {stats.json && (
          <>
            {" · "}
            <span className={`scratch-json ${stats.json}`}>{stats.json === "valid" ? "Valid JSON" : "JSON with errors"}</span>
          </>
        )}{" "}
        · saved to <code>{path}</code>
        <span className="scratch-hint">
          {" "}
          · <kbd>Ctrl</kbd>+<kbd>S</kbd> saves, <kbd>Ctrl</kbd>+<kbd>F</kbd> finds, <kbd>Alt</kbd>+<kbd>1</kbd>–<kbd>9</kbd> switches tabs
        </span>
      </footer>
    </section>
  );
}
