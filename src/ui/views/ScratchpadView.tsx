import { useSpace } from "../space";
import { Space } from "../../core/parse";
import {
  ArrowDownAZ,
  ArrowRightLeft,
  ArrowUpZA,
  Binary,
  Bot,
  Braces,
  CaseLower,
  CaseSensitive,
  CaseUpper,
  Check,
  ChevronDown,
  Circle,
  Clock,
  Columns2,
  Copy,
  CornerDownLeft,
  Eraser,
  FileDown,
  FilePlus,
  Fingerprint,
  Flag,
  GitCompare,
  Hash,
  History,
  KeyRound,
  Link2,
  ListFilter,
  ListOrdered,
  ListPlus,
  MessageSquareText,
  NotepadText,
  PanelRightClose,
  Pencil,
  Pilcrow,
  Plus,
  Quote,
  Save,
  ScrollText,
  Search,
  ShieldCheck,
  Shrink,
  SortAsc,
  Sparkles,
  Table,
  TextCursorInput,
  Type,
  WrapText,
  X,
} from "lucide-react";
import { MouseEvent, MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { bracketMatching, foldGutter, foldKeymap, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { gotoLine, highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, Extension, Prec } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { today } from "../../core/dates";
import {
  appendLine,
  base64Decode,
  base64Encode,
  changeCase,
  cleanTabName,
  ClosedTab,
  closedTabPath,
  compareLines,
  Converted,
  convertTime,
  csvToMarkdown,
  formatJson,
  jsonEscape,
  jsonToYaml,
  jsonUnescape,
  jwtDecode,
  scratchClaudePrompt,
  linesOf,
  looksLikeJson,
  MAIN_TAB_NAME,
  MAX_CLOSED,
  noteFromText,
  parseClosedTabs,
  parseScratchTabs,
  ScratchMode,
  ScratchTab,
  scratchManifestPath,
  serializeScratchTabs,
  sortLines,
  TAB_COLORS,
  TabColor,
  tabPath,
  takeText,
  TextCase,
  tidyLines,
  uniqueLines,
  uniqueTabName,
  urlDecode,
  urlEncode,
  yamlToJson,
} from "../../core/scratch";
import { setLiveScratch } from "../scratchStore";
import { copyText, exportText } from "../../lib/platform";
import { useHold } from "../HoldContext";
import { MenuEntry, SEP, useContextMenu } from "../ContextMenu";
import { useNav } from "../nav";
import { claudeEnabled } from "../claudeSetting";
import { keelHighlight } from "../editor/keelSyntax";
import { livePreview, livePreviewEnabled, onLivePreviewChange } from "../editor/livePreview";
import { codeHighlight, compareMarks, indentFolding, jsonLanguage, jsonLint, setCompare, showWhitespace } from "../editor/scratchExtensions";

const SAVE_DELAY = 400;
/** Past this size the footer stops checking whether the page is JSON after every change. */
const JSON_CHECK_LIMIT = 1_000_000;
/** Dropped files bigger than this aren't opened (a scratchpad isn't for logs of that size). */
const MAX_DROP_BYTES = 5_000_000;
const activeKey = (space: Space) => `keel.scratchTab.${space}`;
const sideKey = (space: Space) => `keel.scratchSide.${space}`;

const MODE_LABEL: Record<ScratchMode | "plain", string> = { plain: "Plain text", markdown: "Markdown", json: "JSON" };
type Options = Partial<Pick<ScratchTab, "mono" | "nowrap" | "symbols" | "lines" | "mode" | "color">>;

/** The left pane, and the right one when the page is split. */
type Pane = "main" | "side";

/** What the page asks of a pane's editor. */
interface EditorHandle {
  /** Save now; resolves to the tab's text */
  flush: () => Promise<string>;
  text: () => string;
  /** Show compare marks (null clears them) */
  mark: (lines: number[] | null, kind: "add" | "del") => void;
}

const focusPane = (pane: Pane) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`.scratch-pane[data-pane="${pane}"] .cm-content`)?.focus());

/** "3 min ago" for a closed tab. */
function since(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!(s >= 0)) return "";
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/**
 * Plain-text pages for transient jottings, one set per space. The first tab is the original
 * page (scratchpad.txt, personal/scratchpad.txt), where quick capture jots; more tabs are files
 * in scratch/ (personal/scratch/), listed in order in its tabs.json. Tabs can show as plain
 * text, markdown or JSON; two can sit side by side and be compared.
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
  const [closed, setClosed] = useState<ClosedTab[]>([]);
  const [active, setActive] = useState(() => localStorage.getItem(activeKey(space)) ?? MAIN_TAB_NAME);
  const [side, setSideName] = useState<string | null>(() => localStorage.getItem(sideKey(space)));
  const [focus, setFocus] = useState<Pane>("main");
  const [pending, setPending] = useState<Record<Pane, boolean>>({ main: false, side: false });
  const [comparing, setComparing] = useState(false);
  const [diffCount, setDiffCount] = useState<{ left: number; right: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [dragName, setDragName] = useState<string | null>(null);
  const cancelled = useRef(false);
  const editors = { main: useRef<EditorHandle | null>(null), side: useRef<EditorHandle | null>(null) };
  const manifest = scratchManifestPath(space);
  const altKeys = useRef<(e: KeyboardEvent) => void>(() => {});
  const compareTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => altKeys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // the tab list, reloaded on coming back to the window (Claude may have added a tab)
  useEffect(() => {
    const load = async () => {
      const json = (await hold.fs.exists(manifest)) ? await hold.fs.read(manifest) : null;
      setTabs(parseScratchTabs(json, space));
      setClosed(parseClosedTabs(json, space));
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
  const compare = comparing && !!split;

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

  // ---------- compare ----------

  const recompare = useCallback(() => {
    window.clearTimeout(compareTimer.current);
    compareTimer.current = window.setTimeout(() => {
      const a = editors.main.current;
      const b = editors.side.current;
      if (!a || !b) return;
      const { left, right } = compareLines(a.text(), b.text());
      a.mark(left, "del");
      b.mark(right, "add");
      setDiffCount({ left: left.length, right: right.length });
    }, 150);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (compare) recompare();
    else {
      window.clearTimeout(compareTimer.current);
      editors.main.current?.mark(null, "del");
      editors.side.current?.mark(null, "add");
      setDiffCount(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compare, current?.path, split?.path]);

  /** An editor's text changed (or loaded): redo the comparison if one is showing. */
  const onDoc = () => {
    if (compare) recompare();
  };

  // ---------- tabs ----------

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

  const writeTabs = async (next: ScratchTab[], nextClosed = closed) => {
    setTabs(next);
    setClosed(nextClosed);
    await hold.fs.write(manifest, serializeScratchTabs(next, nextClosed));
  };

  const setOptions = (tab: ScratchTab, patch: Options) => {
    if (!tabs) return;
    writeTabs(tabs.map((t) => (t.path === tab.path ? { ...t, ...patch } : t))).catch(reportError);
  };

  const beginRename = (name: string) => {
    cancelled.current = false;
    setDraft(name);
    setRenaming(name);
  };

  /** A new tab in a pane (the focused one by default), optionally with text; its name box opens unless named. */
  const addTab = async (into: Pane = pane, from?: { name: string; text: string; mode?: ScratchMode }, list = tabs) => {
    if (!list) return list;
    const name = uniqueTabName(from?.name ?? "Tab", list.map((t) => t.name));
    const tab: ScratchTab = { name, path: tabPath(space, name), ...(from?.mode ? { mode: from.mode } : {}) };
    await flushAll();
    if (from) await hold.fs.write(tab.path, from.text);
    const next = [...list, tab];
    await writeTabs(next);
    if (into === "side") {
      setSide(name);
      setFocus("side");
    } else show(name);
    if (!from) beginRename(name);
    return next;
  };

  const toggleSplit = async () => {
    if (!tabs || !current) return;
    await flushAll();
    if (split) return setSide(null);
    // the tab after this one (or before it), else a new one
    const i = tabs.indexOf(current);
    const other = tabs[i + 1] ?? tabs[i - 1];
    if (!other) return void (await addTab("side"));
    setSide(other.name);
    setFocus("side");
  };

  /** Close a tab. Its text is kept for a while (see Reopen) rather than deleted. */
  const closeTab = async (tab: ScratchTab) => {
    if (!tabs || tab.main) return;
    const where = paneOf(tab);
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
    let nextClosed = closed;
    const exists = await hold.fs.exists(tab.path);
    const text = exists ? await hold.fs.read(tab.path) : "";
    if (text.trim()) {
      const at = new Date();
      const keep = closedTabPath(space, tab.name, at);
      await hold.fs.rename(tab.path, keep);
      nextClosed = [{ name: tab.name, path: keep, at: at.toISOString() }, ...closed];
      // only the most recent few are kept
      for (const old of nextClosed.slice(MAX_CLOSED)) if (await hold.fs.exists(old.path)) await hold.fs.remove(old.path);
      nextClosed = nextClosed.slice(0, MAX_CLOSED);
      toast(`Closed “${tab.name}”. Right-click a tab or + to reopen it`);
    } else if (exists) await hold.fs.remove(tab.path);
    await writeTabs(next, nextClosed);
  };

  const reopen = async (c: ClosedTab) => {
    if (!tabs) return;
    await flushAll();
    const name = uniqueTabName(c.name, tabs.map((t) => t.name));
    const path = tabPath(space, name);
    if (await hold.fs.exists(c.path)) await hold.fs.rename(c.path, path);
    await writeTabs(
      [...tabs, { name, path }],
      closed.filter((x) => x !== c),
    );
    if (pane === "side") setSide(name);
    else show(name);
    toast(`Reopened “${name}”`);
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

  /** Files dropped on an editor open as tabs of their own (text files only). */
  const openFiles = async (into: Pane, files: File[]) => {
    let list = tabs;
    let opened = 0;
    for (const f of files) {
      if (f.size > MAX_DROP_BYTES) {
        toast(`“${f.name}” is too big for the scratchpad`);
        continue;
      }
      const text = await f.text();
      if (text.includes("\u0000")) {
        toast(`“${f.name}” isn't a text file`);
        continue;
      }
      const ext = /\.([^.]+)$/.exec(f.name)?.[1].toLowerCase() ?? "";
      const mode: ScratchMode | undefined = ext === "json" ? "json" : ext === "md" || ext === "markdown" ? "markdown" : undefined;
      list = await addTab(into, { name: f.name.replace(/\.[^.]+$/, "") || "Dropped", text: text.replace(/\r\n/g, "\n"), mode }, list);
      opened++;
    }
    if (opened) toast(opened === 1 ? `Opened “${files[0].name}” in a new tab` : `Opened ${opened} files in new tabs`);
  };

  const reopenEntries = (): MenuEntry[] =>
    closed.length
      ? closed.map((c) => ({ label: `Reopen “${c.name}”`, icon: History, hint: `Closed ${since(c.at)}`, onSelect: () => void reopen(c).catch(reportError) }))
      : [{ label: "No closed tabs to reopen", icon: History, disabled: true, onSelect: () => {} }];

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
      { label: "Close", icon: X, disabled: tab.main, onSelect: () => void closeTab(tab).catch(reportError) },
      SEP,
      { label: "No colour", icon: tab.color ? Circle : Check, onSelect: () => setOptions(tab, { color: undefined }) },
      ...TAB_COLORS.map(
        (c): MenuEntry => ({
          label: c[0].toUpperCase() + c.slice(1),
          icon: tab.color === c ? Check : Circle,
          onSelect: () => setOptions(tab, { color: c as TabColor }),
        }),
      ),
      SEP,
      { label: "New tab", icon: Plus, onSelect: () => void addTab().catch(reportError) },
      ...reopenEntries(),
    ];
    if (split) entries.push(SEP, { label: "Close the side pane", icon: PanelRightClose, onSelect: () => void toggleSplit().catch(reportError) });
    openMenu(e, entries);
  };

  // Alt+1…9 picks a tab for the focused pane, like a browser's Ctrl+1…9 (Ctrl+number is taken by the app).
  // On the window, so it works wherever the focus is while the page is open.
  altKeys.current = (e: KeyboardEvent) => {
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
            data-color={t.color}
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
            {t.color && <span className="scratch-tab-dot" aria-hidden="true" />}
            <span className="scratch-tab-name">{t.name}</span>
            {!t.main && (
              <button
                className="scratch-tab-close"
                tabIndex={-1}
                title="Close tab (you can reopen it)"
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
      <button
        className="ghost scratch-tab-add"
        onClick={() => void addTab().catch(reportError)}
        onContextMenu={(e) => openMenu(e, reopenEntries())}
        title="New tab (right-click to reopen a closed one)"
        aria-label="New tab"
      >
        <Plus size={15} aria-hidden="true" />
      </button>
      <span className="spacer" />
      {split && (
        <button
          className={`ghost scratch-split${compare ? " on" : ""}`}
          onClick={() => setComparing((c) => !c)}
          aria-pressed={compare}
          title={compare ? "Stop comparing" : "Compare the two tabs: lines only on the left or only on the right are highlighted"}
        >
          <GitCompare size={15} aria-hidden="true" />
        </button>
      )}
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
      onDoc={onDoc}
      onDropFiles={(files) => void openFiles(where, files).catch(reportError)}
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
        {compare && diffCount && (
          <div className="scratch-compare-bar small" role="status">
            <GitCompare size={14} aria-hidden="true" />
            {diffCount.left + diffCount.right === 0 ? (
              "The two tabs are the same"
            ) : (
              <>
                <span className="del">
                  {diffCount.left} line{diffCount.left === 1 ? "" : "s"} only on the left
                </span>
                <span className="add">
                  {diffCount.right} line{diffCount.right === 1 ? "" : "s"} only on the right
                </span>
              </>
            )}
            <button className="ghost" onClick={() => setComparing(false)}>
              Stop comparing
            </button>
          </div>
        )}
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
  onDoc,
  onDropFiles,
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
  onDoc: () => void;
  onDropFiles: (files: File[]) => void;
  onCloseSide?: () => void;
  setOptions: (patch: Options) => void;
}) {
  const path = tab.path;
  const mode: ScratchMode | "plain" = tab.mode ?? "plain";
  const mono = !!tab.mono || mode === "json";
  const { hold, bump, reportError, toast } = useHold();
  const nav = useNav();
  const openMenu = useContextMenu();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const look = useRef(new Compartment());
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<"saved" | "pending">("saved");
  const [hasSel, setHasSel] = useState(false);
  const [caret, setCaret] = useState({ line: 1, col: 1, selected: 0 });
  const [stats, setStats] = useState({ lines: 0, words: 0, chars: 0, json: null as "valid" | "invalid" | null });
  const timer = useRef<number | undefined>(undefined);
  const statsTimer = useRef<number | undefined>(undefined);
  const saved = useRef("");
  // the latest callbacks, for the editor's listeners (set up once)
  const cb = useRef({ onFocus, onDoc, onDropFiles });
  cb.current = { onFocus, onDoc, onDropFiles };

  useEffect(() => onPending(status === "pending"), [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const text = () => view.current?.state.doc.toString() ?? saved.current;

  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const content = text();
    if (content === saved.current) return setStatus("saved");
    try {
      await hold.fs.write(path, content);
      saved.current = content;
      if (text() === content) setStatus("saved");
    } catch (e) {
      reportError(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold, path, reportError]);
  const saveRef = useRef(save);
  saveRef.current = save;

  const updateStats = () => {
    const t = text();
    setStats({
      lines: view.current?.state.doc.lines ?? 0,
      words: t.trim() ? t.trim().split(/\s+/).length : 0,
      chars: t.length,
      json: t.length <= JSON_CHECK_LIMIT ? looksLikeJson(t) : null,
    });
  };

  /** Everything that depends on the tab's options, swapped as one when they change. */
  const lookFor = (): Extension => [
    mode === "markdown"
      ? [
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(keelHighlight),
          livePreviewEnabled()
            ? livePreview({
                open: (target, newTab) => nav.openLink(target, { newTab }),
                exists: (target) => !!hold.resolveLink(target),
                label: (key) => hold.keyName(key) ?? null,
              })
            : [],
        ]
      : mode === "json"
        ? [jsonLanguage, syntaxHighlighting(codeHighlight), jsonLint, indentFolding]
        : indentFolding,
    tab.lines ? [lineNumbers(), foldGutter({ openText: "▾", closedText: "▸" })] : [],
    tab.nowrap ? [] : EditorView.lineWrapping,
    tab.symbols ? showWhitespace : [],
    mono ? Prec.high(keymap.of([indentWithTab])) : [],
    EditorView.contentAttributes.of({ spellcheck: mono ? "false" : "true" }),
  ];

  /** Replace the page with `next`, as one edit of only the part that differs (cursor and undo stay sensible). */
  const setDoc = (next: string, userEvent = "input.scratch") => {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc.toString();
    if (doc === next) return;
    let start = 0;
    while (start < doc.length && start < next.length && doc[start] === next[start]) start++;
    let endOld = doc.length;
    let endNew = next.length;
    while (endOld > start && endNew > start && doc[endOld - 1] === next[endNew - 1]) {
      endOld--;
      endNew--;
    }
    v.dispatch({ changes: { from: start, to: endOld, insert: next.slice(start, endNew) }, userEvent });
  };

  /** Replace part of the page as an edit (so Ctrl+Z undoes it), then select what went in. */
  const replace = (from: number, to: number, insert: string, select = true) => {
    const v = view.current;
    if (!v) return;
    v.dispatch({
      changes: { from, to, insert },
      selection: select ? { anchor: from, head: from + insert.length } : { anchor: from },
      userEvent: "input.scratch",
      scrollIntoView: true,
    });
    v.focus();
  };

  // create the editor for this tab's file
  useEffect(() => {
    let gone = false;
    (async () => {
      const content = (await hold.fs.exists(path)) ? await hold.fs.read(path) : "";
      if (gone || !host.current) return;
      saved.current = content;
      const state = EditorState.create({
        doc: content,
        extensions: [
          history(),
          drawSelection(),
          dropCursor(),
          EditorState.allowMultipleSelections.of(true),
          rectangularSelection(),
          crosshairCursor(),
          // invisible characters that break pasted text: no-break spaces as well as the usual ones
          highlightSpecialChars({ addSpecialChars: /[  ]/ }),
          bracketMatching(),
          closeBrackets(),
          indentUnit.of("  "),
          search({ top: true }),
          highlightSelectionMatches(),
          compareMarks,
          look.current.of(lookFor()),
          keymap.of([
            { key: "Mod-s", run: () => (void saveRef.current().then(() => toast("Saved")), true) },
            { key: "Mod-h", run: openSearchPanel },
            { key: "Mod-g", run: gotoLine },
            { key: "Alt-Shift-f", run: () => (formatRef.current(), true) },
            ...closeBracketsKeymap,
            ...searchKeymap,
            ...foldKeymap,
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              setStatus("pending");
              window.clearTimeout(timer.current);
              timer.current = window.setTimeout(() => void saveRef.current(), SAVE_DELAY);
              window.clearTimeout(statsTimer.current);
              statsTimer.current = window.setTimeout(updateStats, 150);
              cb.current.onDoc();
            }
            if (u.selectionSet || u.docChanged) {
              const sel = u.state.selection.main;
              const line = u.state.doc.lineAt(sel.head);
              setCaret({ line: line.number, col: sel.head - line.from + 1, selected: Math.abs(sel.to - sel.from) });
              setHasSel(!sel.empty);
            }
          }),
          EditorView.domEventHandlers({
            focus: () => cb.current.onFocus(),
            blur: () => void saveRef.current(),
            drop: (e) => {
              const files = [...(e.dataTransfer?.files ?? [])];
              if (!files.length) return false;
              e.preventDefault();
              cb.current.onDropFiles(files);
              return true;
            },
          }),
        ],
      });
      const v = new EditorView({ state, parent: host.current });
      view.current = v;
      setReady(true);
      updateStats();
      cb.current.onDoc();
      // ready to type, unless a tab is being named (a new tab opens with its name box) or the other pane has the focus
      if (focused && !(document.activeElement instanceof HTMLInputElement)) v.focus();
    })().catch(reportError);
    return () => {
      gone = true;
      void saveRef.current().finally(() => {
        view.current?.destroy();
        view.current = null;
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold, path]);

  // options changed: swap the mode, gutters, wrapping and so on in place
  useEffect(() => {
    view.current?.dispatch({ effects: look.current.reconfigure(lookFor()) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, tab.lines, tab.nowrap, tab.symbols, tab.mono]);
  // live preview switched on or off in Settings
  const lookRef = useRef(lookFor);
  lookRef.current = lookFor;
  useEffect(() => onLivePreviewChange(() => view.current?.dispatch({ effects: look.current.reconfigure(lookRef.current()) })), []);

  useEffect(() => {
    const mine: EditorHandle = {
      flush: async () => {
        await saveRef.current();
        return text();
      },
      text,
      mark: (lines, kind) => view.current?.dispatch({ effects: setCompare.of(lines && { lines, kind }) }),
    };
    handle.current = mine;
    return () => {
      // a pane's next editor may already have taken the handle
      if (handle.current === mine) handle.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle]);

  // reload when coming back to the window (Claude or another app may have edited it)
  useEffect(() => {
    const load = async () => {
      if (timer.current !== undefined || !view.current) return; // don't clobber unsaved typing
      const content = (await hold.fs.exists(path)) ? await hold.fs.read(path) : "";
      if (content !== saved.current && text() === saved.current) {
        saved.current = content;
        setDoc(content, "reload");
        window.clearTimeout(timer.current);
        timer.current = undefined;
        setStatus("saved");
      }
    };
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold, path]);

  // quick capture's "Scratch" appends to the first tab while it's open
  useEffect(() => {
    if (!tab.main || !ready) return;
    return setLiveScratch(space, async (t) => {
      setDoc(appendLine(text(), t));
      await saveRef.current();
    });
  }, [tab.main, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The selection, or the whole page when nothing is selected. */
  const target = () => {
    const s = view.current!.state;
    const sel = s.selection.main;
    const [from, to] = sel.empty ? [0, s.doc.length] : [sel.from, sel.to];
    return { from, to, text: s.sliceDoc(from, to), whole: from === 0 && to === s.doc.length };
  };

  const goTo = (at: number, to = at) => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ selection: { anchor: at, head: to }, scrollIntoView: true });
    v.focus();
  };

  const json = (opts: { indent?: number; sort?: boolean }, done: string) => {
    if (!view.current) return;
    const t = target();
    const r = formatJson(t.text, opts);
    if (!r.ok) {
      const line = r.line !== undefined ? r.line + view.current.state.doc.lineAt(t.from).number - 1 : undefined;
      toast(`Not valid JSON: ${r.error}${line ? ` (line ${line}, column ${r.col})` : ""}`);
      if (r.at !== undefined) goTo(t.from + r.at, Math.min(t.from + r.at + 1, t.to));
      return;
    }
    const out = t.whole && /\n$/.test(t.text) ? `${r.text}\n` : r.text;
    if (out !== t.text) replace(t.from, t.to, out, !t.whole);
    if (t.whole) goTo(0);
    if (t.whole && mode !== "json") setOptions({ mode: "json" });
    toast(r.repaired ? `${done}, after removing comments, trailing commas or single quotes` : done);
  };
  const formatRef = useRef(() => {});
  formatRef.current = () => json({ indent: 2 }, "Formatted JSON");

  const validate = () => {
    if (!view.current) return;
    const r = formatJson(target().text);
    if (r.ok) return toast(r.repaired ? "Nearly valid JSON: Format will fix its comments, trailing commas or single quotes" : "Valid JSON");
    json({}, "");
  };

  /** Swap the selection (or the whole tab, less its final newline) for `fn` of it; `then` follows a whole-tab change. */
  const convert = (fn: (s: string) => Converted, done: string, then?: Options) => {
    if (!view.current) return;
    const t = target();
    const end = t.whole ? (/\s*$/.exec(t.text)?.[0] ?? "") : "";
    const src = t.text.slice(0, t.text.length - end.length);
    if (!src.trim()) return toast("Select something to convert first, or put some text in the tab");
    const r = fn(src);
    if (!r.ok) return toast(r.error);
    if (r.text !== src) replace(t.from, t.from + src.length, r.text, !t.whole);
    if (t.whole) {
      goTo(0);
      if (then) setOptions(then);
    }
    toast(r.note ? `${done} · ${r.note}` : done);
  };
  const ok = (f: (s: string) => string) => (s: string): Converted => ({ ok: true, text: f(s) });

  const lines = (fn: (s: string) => string, what: string) => convert(ok(fn), what);

  const insert = (s: string, what: string) => {
    const v = view.current;
    if (!v) return;
    const sel = v.state.selection.main;
    replace(sel.from, sel.to, s, false);
    v.dispatch({ selection: { anchor: sel.from + s.length } });
    toast(what);
  };

  const sha256 = async () => {
    const t = target();
    if (!t.text) return toast("Nothing to hash");
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t.text)));
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    await copyText(hex);
    toast(`SHA-256 of ${t.whole ? "the tab" : "the selection"} copied: ${hex.slice(0, 16)}…`);
  };

  // ---------- moving and saving ----------

  /** Take the selection (or the cursor's line) out of the page and hand it to `use`. */
  const move = async (what: string, use: (taken: string) => Promise<string>) => {
    const v = view.current;
    if (!v) return;
    const sel = v.state.selection.main;
    const { taken, rest, at } = takeText(v.state.doc.toString(), sel.from, sel.to);
    if (!taken) return toast("Select some text, or put the cursor on a line, first");
    try {
      const where = await use(taken);
      setDoc(rest);
      goTo(Math.min(at, v.state.doc.length));
      await save();
      bump();
      toast(`${what} → ${where}`);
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
    if (!view.current) return;
    const t = target();
    const body = t.text.trim();
    if (!body) return toast("Nothing to save");
    try {
      let note: { title: string; body: string };
      if (looksLikeJson(body) === "valid") note = { title: tab.main ? "Scratch JSON" : tab.name, body: `\`\`\`json\n${body}\n\`\`\`` };
      else if (t.whole && !tab.main) note = { title: tab.name, body: mono ? `\`\`\`\n${body}\n\`\`\`` : body };
      else note = noteFromText(body);
      await save();
      const p = await makeNote(note.title, note.body);
      bump();
      toast(`Saved a copy as “${hold.get(p)?.title ?? note.title}”`);
      nav.go({ kind: "file", path: p }, { newTab: true });
    } catch (e) {
      reportError(e);
    }
  };

  const saveToFile = async () => {
    if (!view.current) return;
    const t = target();
    if (!t.text.trim()) return toast("Nothing to save");
    const ext = looksLikeJson(t.text) === "valid" ? "json" : mode === "markdown" ? "md" : "txt";
    const name = `${tab.main ? (space === "personal" ? "personal scratchpad" : "scratchpad") : tab.name}.${ext}`;
    try {
      if (await exportText(name, t.text)) toast("Saved to file");
    } catch (e) {
      reportError(e);
    }
  };

  const copyAll = async () => {
    if (!view.current) return;
    const t = target();
    await copyText(t.text);
    toast(t.whole ? "Copied the tab" : "Copied the selection");
  };

  /** Empty the tab, as one edit Ctrl+Z can undo (so no need to ask first). */
  const clear = () => {
    const v = view.current;
    if (!v || !v.state.doc.length) return;
    replace(0, v.state.doc.length, "", false);
    toast(`Cleared “${tab.name}”. Ctrl+Z brings it back`);
  };

  /** Ask the Claude panel about the selection (or the tab), by file and lines so it can edit it too. */
  const askClaude = async (ask: "explain" | "check" | "tidy" | "custom") => {
    const v = view.current;
    if (!v) return;
    await save();
    const t = target();
    if (!t.text.trim()) return toast("Nothing to ask about");
    const lines: [number, number] | undefined = t.whole
      ? undefined
      : [v.state.doc.lineAt(t.from).number, v.state.doc.lineAt(Math.max(t.from, t.to - 1)).number];
    nav.askClaude(scratchClaudePrompt(ask, { tab: tab.name, path, text: t.text, lines }));
  };

  // ---------- menus ----------

  const dropMenu = (e: MouseEvent<HTMLButtonElement>, entries: MenuEntry[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    // back to the text when the menu goes (before its action runs, which may move the focus itself)
    openMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => e.preventDefault() }, entries, () => view.current?.focus());
  };
  const upMenu = (e: MouseEvent<HTMLButtonElement>, entries: MenuEntry[]) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu({ clientX: r.right, clientY: r.top - 8 - entries.length * 30, alignRight: true, preventDefault: () => e.preventDefault() }, entries, () =>
      view.current?.focus(),
    );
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

  const convertMenu = (e: MouseEvent<HTMLButtonElement>) =>
    dropMenu(e, [
      { label: "Decode JWT", icon: KeyRound, hint: "Header and payload as JSON, and when it expires", onSelect: () => convert(jwtDecode, "Decoded the JWT", { mode: "json" }) },
      { label: "JSON → YAML", icon: ArrowRightLeft, onSelect: () => convert(jsonToYaml, "Converted to YAML", mode === "json" ? { mode: undefined, mono: true } : undefined) },
      { label: "YAML → JSON", icon: ArrowRightLeft, onSelect: () => convert(yamlToJson, "Converted to JSON", { mode: "json" }) },
      { label: "Timestamp ↔ date", icon: Clock, hint: "Unix seconds or milliseconds to an ISO date, or a date to Unix seconds", onSelect: () => convert(convertTime, "Converted") },
      { label: "CSV or TSV → markdown table", icon: Table, hint: "Paste from a spreadsheet, then convert", onSelect: () => convert(csvToMarkdown, "Made a table") },
      SEP,
      { label: "Escape as a JSON string", icon: Quote, onSelect: () => convert(ok(jsonEscape), "Escaped") },
      { label: "Unescape a JSON string", icon: Quote, onSelect: () => convert(jsonUnescape, "Unescaped") },
      { label: "Base64 encode", icon: Binary, hint: `Encodes ${scope} (as UTF-8)`, onSelect: () => convert(ok(base64Encode), "Encoded as Base64") },
      { label: "Base64 decode", icon: Binary, hint: "Standard or URL-safe Base64", onSelect: () => convert(base64Decode, "Decoded from Base64") },
      { label: "URL encode", icon: Link2, hint: `Percent-encodes ${scope}`, onSelect: () => convert(ok(urlEncode), "URL-encoded") },
      { label: "URL decode", icon: Link2, onSelect: () => convert(urlDecode, "URL-decoded") },
      SEP,
      { label: "Insert a UUID", icon: Hash, onSelect: () => insert(crypto.randomUUID(), "Inserted a UUID") },
      { label: "Copy SHA-256", icon: Fingerprint, hint: `Hashes ${scope} and copies the hash`, onSelect: () => void sha256().catch(reportError) },
    ]);

  const toCase = (c: TextCase, label: string) => () => convert(ok((s) => changeCase(s, c)), label);
  const toolsMenu = (e: MouseEvent<HTMLButtonElement>) =>
    dropMenu(e, [
      { label: "Find and replace", icon: Search, shortcut: "Ctrl+F", onSelect: () => view.current && openSearchPanel(view.current) },
      { label: "Go to line", icon: CornerDownLeft, shortcut: "Ctrl+G", onSelect: () => view.current && gotoLine(view.current) },
      SEP,
      { label: "Sort lines A→Z", icon: ArrowDownAZ, hint: `Sorts ${scope}`, onSelect: () => lines((s) => sortLines(s), "Sorted") },
      { label: "Sort lines Z→A", icon: ArrowUpZA, onSelect: () => lines((s) => sortLines(s, true), "Sorted") },
      { label: "Remove duplicate lines", icon: ListFilter, onSelect: () => lines(uniqueLines, "Removed duplicate lines") },
      { label: "Tidy whitespace", icon: Sparkles, hint: "Trailing spaces, and runs of blank lines", onSelect: () => lines(tidyLines, "Tidied") },
      SEP,
      { label: "camelCase", icon: CaseSensitive, hint: "Line by line", onSelect: toCase("camel", "Made camelCase") },
      { label: "snake_case", icon: CaseSensitive, onSelect: toCase("snake", "Made snake_case") },
      { label: "kebab-case", icon: CaseSensitive, onSelect: toCase("kebab", "Made kebab-case") },
      { label: "Title Case", icon: CaseUpper, onSelect: toCase("title", "Made Title Case") },
      { label: "UPPER CASE", icon: CaseUpper, onSelect: toCase("upper", "Made upper case") },
      { label: "lower case", icon: CaseLower, onSelect: toCase("lower", "Made lower case") },
    ]);

  const saveMenu = (e: MouseEvent<HTMLButtonElement>) =>
    dropMenu(e, [
      { label: "Save now", icon: Save, shortcut: "Ctrl+S", hint: "It also saves as you type", onSelect: () => void save().then(() => toast("Saved")) },
      { label: "Save a copy as a note", icon: FilePlus, hint: `Copies ${scope} into a new note`, onSelect: () => void saveAsNote() },
      { label: "Save to a file…", icon: FileDown, hint: `Saves ${scope} outside your Keel folder`, onSelect: () => void saveToFile() },
      { label: "Copy", icon: Copy, hint: `Copies ${scope}`, onSelect: () => void copyAll().catch(reportError) },
    ]);

  const claudeMenu = (e: MouseEvent<HTMLButtonElement>) =>
    dropMenu(e, [
      { label: "Explain this", icon: MessageSquareText, hint: `Asks about ${scope}`, onSelect: () => void askClaude("explain").catch(reportError) },
      { label: "Check it for problems", icon: ShieldCheck, onSelect: () => void askClaude("check").catch(reportError) },
      { label: "Tidy it up in the tab", icon: Sparkles, hint: "Claude edits the tab's file; Ctrl+Z won't undo that, but file history can", onSelect: () => void askClaude("tidy").catch(reportError) },
      { label: "Ask something else…", icon: TextCursorInput, hint: "Starts a question with the text attached", onSelect: () => void askClaude("custom").catch(reportError) },
    ]);

  const modeMenu = (e: MouseEvent<HTMLButtonElement>) =>
    upMenu(
      e,
      (["plain", "markdown", "json"] as const).map((m) => ({
        label: MODE_LABEL[m],
        icon: mode === m ? Check : m === "json" ? Braces : m === "markdown" ? Hash : Type,
        hint: m === "markdown" ? "Live preview: checkboxes, links and headings" : m === "json" ? "Colours, folding and errors underlined" : undefined,
        onSelect: () => setOptions({ mode: m === "plain" ? undefined : m }),
      })),
    );

  const moveTarget = hasSel ? "selection" : "line";
  const toggle = (k: "symbols" | "lines" | "nowrap" | "mono", on: boolean) => () => setOptions({ [k]: !on });
  const useClaudeButton = useMemo(() => claudeEnabled(), []);

  return (
    <section className={`scratch-pane${focused ? " focused" : ""}`} data-pane={pane} onFocusCapture={onFocus} onMouseDown={onFocus} aria-label={`${tab.name} tab`}>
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
        <button className="ghost" onClick={() => view.current && openSearchPanel(view.current)} title="Find and replace (Ctrl+F)">
          <Search size={14} aria-hidden="true" /> <span className="btn-label">Find</span>
        </button>
        <button className="ghost" onClick={jsonMenu} title="Format, minify or check JSON" aria-haspopup="menu">
          <Braces size={14} aria-hidden="true" /> <span className="btn-label">JSON</span> <ChevronDown size={12} aria-hidden="true" />
        </button>
        <button className="ghost" onClick={convertMenu} title="Decode a JWT, JSON ↔ YAML, timestamps, Base64, URLs, tables and more" aria-haspopup="menu">
          <ArrowRightLeft size={14} aria-hidden="true" /> <span className="btn-label">Convert</span> <ChevronDown size={12} aria-hidden="true" />
        </button>
        <button className="ghost" onClick={toolsMenu} title="Find, go to line, sort and tidy lines, change case" aria-haspopup="menu">
          <ListFilter size={14} aria-hidden="true" /> <span className="btn-label">Tools</span> <ChevronDown size={12} aria-hidden="true" />
        </button>
        {useClaudeButton && (
          <button className="ghost" onClick={claudeMenu} title={`Ask Claude about ${scope}`} aria-haspopup="menu">
            <Bot size={14} aria-hidden="true" /> <span className="btn-label">Ask Claude</span> <ChevronDown size={12} aria-hidden="true" />
          </button>
        )}
        <button className="ghost" onClick={saveMenu} title="Save now, as a note, or to a file" aria-haspopup="menu">
          <Save size={14} aria-hidden="true" /> <span className="btn-label">Save</span> <ChevronDown size={12} aria-hidden="true" />
        </button>
        <button className="ghost danger" onClick={clear} disabled={!stats.chars} title="Empty this tab (Ctrl+Z undoes it)">
          <Eraser size={14} aria-hidden="true" /> <span className="btn-label">Clear</span>
        </button>
      </div>
      <div ref={host} className={`scratch-cm${mono ? " mono" : ""} mode-${mode}`} />
      <footer className="scratch-foot muted small">
        <span className="scratch-foot-info">
          Ln {caret.line}, Col {caret.col}
          {caret.selected ? ` (${caret.selected} selected)` : ""} · {stats.lines} line{stats.lines === 1 ? "" : "s"} · {stats.words} word
          {stats.words === 1 ? "" : "s"}
          {stats.json && mode !== "markdown" && (
            <>
              {" · "}
              <span className={`scratch-json ${stats.json}`}>{stats.json === "valid" ? "Valid JSON" : "JSON with errors"}</span>
            </>
          )}
          <span className="scratch-hint">
            {" "}
            · <code>{path}</code>
          </span>
        </span>
        <span className="spacer" />
        <span className="scratch-foot-tools">
          <button className="ghost scratch-mode" onClick={modeMenu} title="Show this tab as plain text, markdown or JSON" aria-haspopup="menu">
            {MODE_LABEL[mode]} <ChevronDown size={11} aria-hidden="true" />
          </button>
          <button className={`ghost icon${tab.symbols ? " on" : ""}`} aria-pressed={!!tab.symbols} onClick={toggle("symbols", !!tab.symbols)} title="Show spaces, tabs and line ends">
            <Pilcrow size={14} aria-hidden="true" />
          </button>
          <button className={`ghost icon${tab.lines ? " on" : ""}`} aria-pressed={!!tab.lines} onClick={toggle("lines", !!tab.lines)} title="Line numbers and folding">
            <ListOrdered size={14} aria-hidden="true" />
          </button>
          <button className={`ghost icon${tab.nowrap ? "" : " on"}`} aria-pressed={!tab.nowrap} onClick={toggle("nowrap", !!tab.nowrap)} title="Wrap long lines">
            <WrapText size={14} aria-hidden="true" />
          </button>
          {mode !== "json" && (
            <button className={`ghost icon${tab.mono ? " on" : ""}`} aria-pressed={!!tab.mono} onClick={toggle("mono", !!tab.mono)} title="Monospace font (Tab indents)">
              <Type size={14} aria-hidden="true" />
            </button>
          )}
        </span>
      </footer>
    </section>
  );
}
