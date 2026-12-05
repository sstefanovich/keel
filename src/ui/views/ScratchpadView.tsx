import { useSpace } from "../space";
import { Space } from "../../core/parse";
import {
  ArrowDownAZ,
  ArrowUpZA,
  Braces,
  Check,
  ChevronDown,
  Copy,
  Eraser,
  FileDown,
  FilePlus,
  Flag,
  ListFilter,
  ListPlus,
  NotepadText,
  Pencil,
  Plus,
  Save,
  ScrollText,
  ShieldCheck,
  Shrink,
  SortAsc,
  Sparkles,
  Type,
  WrapText,
  X,
} from "lucide-react";
import { KeyboardEvent, MouseEvent, MutableRefObject, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { today } from "../../core/dates";
import {
  appendLine,
  cleanTabName,
  formatJson,
  lineCol,
  linesOf,
  looksLikeJson,
  MAIN_TAB_NAME,
  noteFromText,
  parseScratchTabs,
  ScratchTab,
  scratchManifestPath,
  serializeScratchTabs,
  sortLines,
  tabPath,
  takeText,
  tidyLines,
  uniqueLines,
  uniqueTabName,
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

/** What the page asks of the open tab's editor. */
interface EditorHandle {
  /** Save now; resolves to the tab's text */
  flush: () => Promise<string>;
}

/**
 * Plain-text pages for transient jottings, one set per space. The first tab is the original
 * page (scratchpad.txt, personal/scratchpad.txt), where quick capture jots; more tabs are files
 * in scratch/ (personal/scratch/), listed in order in its tabs.json. No markdown.
 * Select text, or put the cursor on a line, and move it somewhere permanent.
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
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [dragName, setDragName] = useState<string | null>(null);
  const cancelled = useRef(false);
  const editor = useRef<EditorHandle | null>(null);
  const manifest = scratchManifestPath(space);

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

  const current = tabs?.find((t) => t.name.toLowerCase() === active.toLowerCase()) ?? tabs?.[0];

  const show = (name: string) => {
    setActive(name);
    localStorage.setItem(activeKey(space), name);
  };

  const writeTabs = async (next: ScratchTab[]) => {
    setTabs(next);
    await hold.fs.write(manifest, serializeScratchTabs(next));
  };

  const setOptions = (tab: ScratchTab, patch: Partial<Pick<ScratchTab, "mono" | "nowrap">>) => {
    if (!tabs) return;
    writeTabs(tabs.map((t) => (t.path === tab.path ? { ...t, ...patch } : t))).catch(reportError);
  };

  const addTab = async () => {
    if (!tabs) return;
    const name = uniqueTabName("Tab", tabs.map((t) => t.name));
    await editor.current?.flush();
    await writeTabs([...tabs, { name, path: tabPath(space, name) }]);
    show(name);
    beginRename(name);
  };

  const beginRename = (name: string) => {
    cancelled.current = false;
    setDraft(name);
    setRenaming(name);
  };

  const closeTab = async (tab: ScratchTab) => {
    if (!tabs || tab.main) return;
    const isActive = tab.path === current?.path;
    const text = isActive
      ? ((await editor.current?.flush()) ?? "")
      : (await hold.fs.exists(tab.path))
        ? await hold.fs.read(tab.path)
        : "";
    if (text.trim() && !(await confirmDialog(`Close “${tab.name}”? Its text is deleted.`, "Close tab"))) return;
    const i = tabs.indexOf(tab);
    const next = tabs.filter((t) => t !== tab);
    if (isActive) show(next[Math.min(i, next.length - 1)].name);
    await writeTabs(next);
    if (await hold.fs.exists(tab.path)) await hold.fs.remove(tab.path);
  };

  const rename = async (tab: ScratchTab, wanted: string) => {
    setRenaming(null);
    // back to typing (a renamed tab's editor reloads and focuses itself)
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".scratch-area")?.focus());
    if (!tabs || tab.main) return;
    const name = cleanTabName(wanted);
    if (!name || name === tab.name) return;
    if (tabs.some((t) => t !== tab && t.name.toLowerCase() === name.toLowerCase())) {
      toast(`There's already a tab called “${name}”`);
      return;
    }
    const to = tabPath(space, name);
    if (tab.path === current?.path) await editor.current?.flush();
    if (await hold.fs.exists(tab.path)) {
      // a change of case only: go via another name, for file systems that ignore case
      if (to.toLowerCase() === tab.path.toLowerCase()) {
        const via = `${tab.path}.renaming`;
        await hold.fs.rename(tab.path, via);
        await hold.fs.rename(via, to);
      } else await hold.fs.rename(tab.path, to);
    }
    await writeTabs(tabs.map((t) => (t === tab ? { ...t, name, path: to } : t)));
    if (tab.path === current?.path) show(name);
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
      { label: "Rename", icon: Pencil, disabled: tab.main, hint: tab.main ? "Quick capture jots on this tab" : undefined, onSelect: () => startRename(tab) },
      { label: "Close", icon: X, danger: true, disabled: tab.main, onSelect: () => void closeTab(tab).catch(reportError) },
      SEP,
      { label: "New tab", icon: Plus, onSelect: () => void addTab().catch(reportError) },
    ];
    openMenu(e, entries);
  };

  // Alt+1…9 picks a tab, like a browser's Ctrl+1…9 (Ctrl+number is taken by the app)
  const onKey = (e: KeyboardEvent) => {
    if (!tabs || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const n = Number(e.key);
    if (n >= 1 && n <= 9) {
      e.preventDefault();
      const t = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1];
      if (t) void editor.current?.flush().then(() => show(t.name));
    }
  };

  if (!tabs || !current) return <div className="scratch-page" />;

  const strip = (
    <div className="scratch-tabs" role="tablist" aria-label="Scratchpad tabs">
      {tabs.map((t, i) =>
        renaming === t.name ? (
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
                requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".scratch-area")?.focus());
              }
            }}
            aria-label="Tab name"
            maxLength={60}
          />
        ) : (
          <div
            key={t.path}
            role="tab"
            aria-selected={t.path === current.path}
            tabIndex={t.path === current.path ? 0 : -1}
            className={`scratch-tab${t.path === current.path ? " on" : ""}${dragName === t.name ? " dragging" : ""}`}
            title={`${t.main ? "Quick capture jots here" : "Double-click to rename"}${i < 9 ? ` · Alt+${i + 1}` : ""}`}
            draggable={!t.main}
            onDragStart={() => setDragName(t.name)}
            onDragEnd={() => setDragName(null)}
            onDragOver={(e) => !t.main && dragName && e.preventDefault()}
            onDrop={() => drop(t)}
            onClick={() => t.path !== current.path && void editor.current?.flush().then(() => show(t.name))}
            onDoubleClick={() => startRename(t)}
            onAuxClick={(e) => e.button === 1 && !t.main && void closeTab(t).catch(reportError)}
            onContextMenu={(e) => tabMenu(e, t)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                show(t.name);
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
        ),
      )}
      <button className="ghost scratch-tab-add" onClick={() => void addTab().catch(reportError)} title="New tab" aria-label="New tab">
        <Plus size={15} aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <div className="scratch-page" onKeyDown={onKey}>
      <ScratchEditor key={current.path} tab={current} space={space} handle={editor} strip={strip} setOptions={(p) => setOptions(current, p)} />
    </div>
  );
}

function ScratchEditor({
  tab,
  space,
  handle,
  strip,
  setOptions,
}: {
  tab: ScratchTab;
  space: Space;
  handle: MutableRefObject<EditorHandle | null>;
  strip: ReactNode;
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
    handle.current = {
      flush: async () => {
        await save();
        return latest.current;
      },
    };
    return () => {
      handle.current = null;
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

  // ready to type, unless a tab is being named (a new tab opens with its name box)
  useEffect(() => {
    if (text !== null && !(document.activeElement instanceof HTMLInputElement)) area.current?.focus();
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

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void save().then(() => toast("Saved"));
    } else if (e.altKey && e.shiftKey && !e.ctrlKey && e.code === "KeyF") {
      e.preventDefault();
      json({ indent: 2 }, "Formatted JSON");
    } else if (e.key === "Tab" && tab.mono && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      indent(e.shiftKey);
    }
  };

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
    openMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => e.preventDefault() }, entries);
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
      { label: "Sort lines A→Z", icon: ArrowDownAZ, hint: `Sorts ${scope}`, onSelect: () => lines((s) => sortLines(s), "Sorted") },
      { label: "Sort lines Z→A", icon: ArrowUpZA, onSelect: () => lines((s) => sortLines(s, true), "Sorted") },
      { label: "Remove duplicate lines", icon: ListFilter, onSelect: () => lines(uniqueLines, "Removed duplicate lines") },
      { label: "Tidy whitespace", icon: Sparkles, hint: "Trailing spaces, and runs of blank lines", onSelect: () => lines(tidyLines, "Tidied") },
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

  return (
    <>
      <header className="scratch-head">
        <div className="scratch-title">
          <NotepadText size={18} aria-hidden="true" />
          <h1>{space === "personal" ? "Personal scratchpad" : "Scratchpad"}</h1>
          <span className={`save-status ${status}`} role="status">
            {status === "saved" ? <Check size={13} aria-hidden="true" /> : <span className="save-dot" aria-hidden="true" />}
            {status === "saved" ? "Saved" : "Edited"}
          </span>
        </div>
        {strip}
        <div className="scratch-actions" role="toolbar" aria-label="Scratchpad actions">
          <span className="muted small">Move {moveTarget} to:</span>
          <button onClick={toNote} title="New note: the first line becomes its title">
            <FilePlus size={14} aria-hidden="true" /> New note
          </button>
          <button onClick={toTasks} title="Each line becomes a task in today's log">
            <ListPlus size={14} aria-hidden="true" /> Tasks
          </button>
          <button onClick={toLog} title="Each line goes under Log in today's log">
            <ScrollText size={14} aria-hidden="true" /> Today's log
          </button>
          <button onClick={toFlag} title="Pin it as a Flag">
            <Flag size={14} aria-hidden="true" /> Flag
          </button>
          <span className="spacer" />
          <button className="ghost" onClick={jsonMenu} title="Format, minify or check JSON" aria-haspopup="menu">
            <Braces size={14} aria-hidden="true" /> JSON <ChevronDown size={12} aria-hidden="true" />
          </button>
          <button className="ghost" onClick={toolsMenu} title="Sort, de-duplicate and tidy lines; font and wrapping" aria-haspopup="menu">
            <ListFilter size={14} aria-hidden="true" /> Tools <ChevronDown size={12} aria-hidden="true" />
          </button>
          <button className="ghost" onClick={saveMenu} title="Save now, as a note, or to a file" aria-haspopup="menu">
            <Save size={14} aria-hidden="true" /> Save <ChevronDown size={12} aria-hidden="true" />
          </button>
          <button className="ghost danger" onClick={clear} disabled={!text?.trim()} title="Empty this tab">
            <Eraser size={14} aria-hidden="true" /> Clear
          </button>
        </div>
      </header>
      <textarea
        ref={area}
        className={`scratch-area${tab.mono ? " mono" : ""}${tab.nowrap ? " nowrap" : ""}`}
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
      <footer className="scratch-foot muted small">
        Ln {caret.line}, Col {caret.col} · {stats.lines} line{stats.lines === 1 ? "" : "s"} · {stats.words} word{stats.words === 1 ? "" : "s"} · {stats.chars} char
        {stats.chars === 1 ? "" : "s"}
        {stats.json && (
          <>
            {" · "}
            <span className={`scratch-json ${stats.json}`}>{stats.json === "valid" ? "Valid JSON" : "JSON with errors"}</span>
          </>
        )}{" "}
        · saved to <code>{path}</code> · <kbd>Ctrl</kbd>+<kbd>S</kbd> saves, <kbd>Alt</kbd>+<kbd>1</kbd>–<kbd>9</kbd> switches tabs
      </footer>
    </>
  );
}
