import { useCallback, useEffect, useMemo, useState } from "react";
import { Capture, CaptureKind } from "./core/capture";
import { hostOf, INBOX } from "./core/waypoints";
import { buildCommands } from "./ui/commands";
import { useWeekStart } from "./ui/weekStart";
import { useDayTarget } from "./ui/dayTarget";
import { getSpace, useSpace } from "./ui/space";
import { ListsView } from "./ui/views/ListsView";
import { RecipesView } from "./ui/views/RecipesView";
import { BooksView } from "./ui/views/BooksView";
import { CellarView } from "./ui/views/CellarView";
import { StoresView } from "./ui/views/StoresView";
import { WaypointsView } from "./ui/views/WaypointsView";
import { isJolly, JOLLY_HOIST } from "./ui/FlagBoard";
import { formatShort, today } from "./core/dates";
import { Hold } from "./core/hold";
import { basename } from "./core/parse";
import { slugify } from "./core/templates";
import { fetchLinkTitle, hideWindow, isCaptureWindow, loadSettings, onQuickCapture, onRemoteCapture, openFs, saveSettings, showMainWindow } from "./lib/platform";
import { flushEditors } from "./ui/editor/Editor";
import { CaptureWindow } from "./ui/CaptureWindow";
import { appendToScratch } from "./ui/scratchStore";
import { HoldProvider, useHold } from "./ui/HoldContext";
import { PromptModal, PromptSpec, QuickCapture } from "./ui/Modals";
import { Sidebar } from "./ui/Sidebar";
import { Nav, NavCtx, NewKind, OpenOpts, View, isView } from "./ui/nav";
import { TabBar } from "./ui/TabBar";
import { QuickSwitcher } from "./ui/QuickSwitcher";
import { Tour, tourSeen } from "./ui/Tour";
import { ContextMenuProvider } from "./ui/ContextMenu";
import { pushRecent, renameRecent } from "./ui/sidebarStore";
import {
  TabsState,
  canBack,
  canForward,
  closeTab,
  closeTabs,
  currentView,
  cycleTab,
  duplicateTab,
  go,
  initTabs,
  moveTab,
  navigate,
  reopenClosed,
  restoreTabs,
  selectTab,
  serializeTabs,
} from "./ui/tabs";
import { ChartsView } from "./ui/views/ChartsView";
import { DispatchView } from "./ui/views/DispatchView";
import { FlagsView } from "./ui/views/FlagsView";
import { ClaudePanel } from "./ui/ClaudePanel";
import { ClaudeChat } from "./ui/ClaudeChat";
import { sendToClaude } from "./ui/claudeBridge";
import { claudeEnabled, useClaude } from "./ui/claudeSetting";
import { WaitingView } from "./ui/views/WaitingView";
import { ScratchpadView } from "./ui/views/ScratchpadView";
import { useReminders } from "./ui/useReminders";
import { startCalendarSync } from "./ui/calendars";
import { startHistory } from "./ui/history";
import { AgendaView } from "./ui/views/AgendaView";
import { CalendarView } from "./ui/views/CalendarView";
import { FileView } from "./ui/views/FileView";
import { SearchView } from "./ui/views/SearchView";
import { SettingsView } from "./ui/views/SettingsView";
import { carryWorkEnabled, workCarriedStore } from "./ui/carryWork";
import { TimesheetView } from "./ui/views/TimesheetView";

/** Editors listen for this and save immediately, so other writers never race unsaved typing. */
export const FLUSH_EVENT = "keel-flush";

export default function App() {
  const [state, setState] = useState<{ hold: Hold; dir: string } | { error: string } | null>(null);

  useEffect(() => {
    (async () => {
      const { fs, dir } = await openFs();
      const hold = new Hold(fs);
      hold.carryWorkProjects = carryWorkEnabled;
      hold.workCarriedOn = workCarriedStore;
      // the capture window only reads; the main window seeds and writes
      await hold.init(!isCaptureWindow);
      setState({ hold, dir });
    })().catch((e) => setState({ error: e instanceof Error ? e.message : String(e) }));
  }, []);

  if (!state) return <div className="splash">Opening the hold…</div>;
  if ("error" in state) {
    return (
      <div className="splash">
        <div>
          <h1>Couldn't open the hold</h1>
          <p className="muted">{state.error}</p>
          <button
            onClick={() => {
              saveSettings({ ...loadSettings(), holdDir: undefined });
              window.location.reload();
            }}
          >
            Use the default folder
          </button>
        </div>
      </div>
    );
  }
  return (
    <HoldProvider hold={state.hold} dir={state.dir}>
      {isCaptureWindow ? <CaptureWindow /> : <Shell />}
    </HoldProvider>
  );
}

function Shell() {
  const { hold, dir, bump, reportError, toast, focus, setFocus } = useHold();
  const weekStart = useWeekStart();
  const dayTarget = useDayTarget();
  // re-render everything on a mode switch (views read the mode as they draw)
  const space = useSpace();
  useEffect(() => startCalendarSync(), []);
  useEffect(() => startHistory(dir), [dir]);
  // tabs, each with its own history; restored from the last session
  const [tabs, setTabs] = useState<TabsState<View>>(() => {
    try {
      return restoreTabs(localStorage.getItem(TABS_KEY), isView) ?? initTabs<View>({ kind: "agenda" });
    } catch {
      return initTabs<View>({ kind: "agenda" });
    }
  });
  const [hadSavedTabs] = useState(() => {
    try {
      return !!localStorage.getItem(TABS_KEY);
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(TABS_KEY, serializeTabs(tabs));
    } catch {
      // tabs just won't be restored
    }
  }, [tabs]);
  const view = currentView(tabs);
  const show = useCallback((v: View, o?: OpenOpts) => setTabs((s) => navigate(s, v, o?.newTab)), []);

  const [capture, setCapture] = useState<{ hideAfter: boolean; kind?: CaptureKind } | null>(null);
  const [prompt, setPrompt] = useState<PromptSpec | null>(null);
  /** The switcher's starting text: "" to go to a file, ">" for commands; null when closed */
  const [switcher, setSwitcher] = useState<string | null>(null);
  const [tour, setTour] = useState(() => !tourSeen());

  // sidebar: collapsible to an icon rail, and resizable
  const [sidebar, setSidebar] = useState(loadSidebar);
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, JSON.stringify(sidebar));
    } catch {
      // ignore
    }
  }, [sidebar]);
  const toggleSidebar = useCallback(() => setSidebar((s) => ({ ...s, collapsed: !s.collapsed })), []);

  const openFile = useCallback((path: string, line?: number, o?: OpenOpts) => show({ kind: "file", path, line }, o), [show]);
  useReminders(hold, openFile);

  const openLog = useCallback(
    async (date: string, o?: OpenOpts) => {
      try {
        // the log of whichever mode Keel is in: work, or personal
        const path = await hold.ensureLog(date, today(), getSpace());
        bump();
        openFile(path, undefined, o);
      } catch (e) {
        reportError(e);
      }
    },
    [hold, bump, openFile, reportError],
  );
  const openToday = useCallback((o?: OpenOpts) => openLog(today(), o), [openLog]);

  const openLink = useCallback(
    async (target: string, o?: OpenOpts) => {
      const found = hold.resolveLink(target);
      if (found) return openFile(found, undefined, o);
      try {
        const name = target.split("/").pop()!;
        const folder = target.includes("/") ? target.split("/").slice(0, -1).join("/") : "notes";
        const path = await hold.createNote(name, folder);
        bump();
        openFile(path, undefined, o);
      } catch (e) {
        reportError(e);
      }
    },
    [hold, bump, openFile, reportError],
  );

  const startCapture = useCallback((hideAfter = false, kind?: CaptureKind) => {
    window.dispatchEvent(new Event(FLUSH_EVENT));
    setCapture({ hideAfter, kind });
  }, []);

  /** Save a capture (from either capture box); returns the confirmation to show. */
  const saveCapture = useCallback(
    async (c: Capture): Promise<string> => {
      const day = c.date ?? today();
      // a "p:" / "w:" prefix wins; otherwise the mode Keel is in (hours are always work)
      const space = c.kind === "work" ? "work" : (c.space ?? getSpace());
      const onDay = (c.date ? ` (${formatShort(c.date)})` : "") + (space !== getSpace() ? ` · ${space}` : "");
      let message: string;
      if (c.kind === "ask") {
        if (!claudeEnabled()) throw new Error("Claude is turned off (Settings → Claude)");
        setClaudeMounted(true);
        setClaudeOpen(true);
        sendToClaude(c.ask!);
        message = "Sent to Claude";
      } else if (c.kind === "flag") {
        await hold.hoistFlag(c.line, "yellow", space === "work" ? focus : undefined, space);
        message = isJolly(c.line) ? JOLLY_HOIST : `Flag hoisted${onDay}`;
      } else if (c.kind === "list") {
        const n = await hold.addToList(c.list!.name, c.list!.items);
        message = n ? `Added ${n} to ${c.list!.name}` : `Already on ${c.list!.name}`;
      } else if (c.kind === "note") {
        const path = await hold.appendToNote(c.note!, c.line, space);
        message = `Added to ${hold.get(path)?.title ?? c.note}`;
      } else if (c.kind === "waypoint") {
        const w = c.waypoint!;
        const kept = hold.findWaypoint(space, w.url);
        if (kept) message = `Already in Waypoints (${kept.collection})`;
        else {
          const title = (await fetchLinkTitle(w.url)) ?? hostOf(w.url);
          await hold.addWaypoint(space, INBOX, { ...w, title });
          message = `Added to Waypoints${space !== getSpace() ? ` · ${space}` : ""}`;
        }
      } else if (c.kind === "scratch") {
        await appendToScratch(hold, c.line, space);
        message = `Added to the ${space === getSpace() ? "" : `${space} `}scratchpad`;
      } else {
        if (c.work) await hold.logWork(day, c.work.key, c.work);
        else await hold.appendTo(await hold.ensureLog(day, today(), space), c.heading, c.line);
        const what: Record<string, string> = { log: "Added to the log", task: "Task added", work: c.work?.hours ? "Hours logged" : "Added to work", waiting: "Added to waiting on", reminder: "Reminder set" };
        message = (what[c.kind] ?? "Saved") + onDay;
      }
      bump();
      return message;
    },
    [hold, bump, focus],
  );

  // from the standalone capture window: it parses, this window saves (one writer, after editors flush)
  useEffect(
    () =>
      onRemoteCapture<Capture>(async (c) => {
        await flushEditors();
        const message = await saveCapture(c);
        if (c.kind === "ask") await showMainWindow();
        return message;
      }),
    [saveCapture],
  );

  const submitCapture = async (c: Capture) => {
    try {
      const message = await saveCapture(c);
      toast(message);
      // from the global hotkey with Keel hidden: hide again, unless Claude's answer is coming
      const hide = capture?.hideAfter && c.kind !== "ask";
      setCapture(null);
      if (hide) await hideWindow();
    } catch (e) {
      reportError(e);
    }
  };

  const newItem = useCallback(
    (kind: NewKind, client?: string, project?: string) => {
      const make = async (fn: () => Promise<string>) => {
        try {
          const path = await fn();
          bump();
          setPrompt(null);
          openFile(path);
        } catch (e) {
          reportError(e);
        }
      };
      // personal notes live in personal/notes and belong to no client or project
      if (kind === "note" && getSpace() === "personal") {
        setPrompt({
          title: "New personal note",
          label: "Title",
          submitLabel: "Create",
          onSubmit: (v) => make(() => hold.createNote(v, "personal/notes")),
        });
        return;
      }
      const specs: Record<typeof kind, PromptSpec> = {
        note: {
          title: "New note",
          label: "Title",
          submitLabel: "Create",
          choice: {
            label: "Project (optional)",
            initial: project ?? "",
            options: [
              { value: "", label: focus ? `(none, just ${hold.clients().get(focus)?.name ?? focus})` : "(none)" },
              ...hold
                .all()
                .filter((f) => f.kind === "project" && f.frontmatter.status !== "done" && (!focus || hold.fileClient(f) === focus))
                .map((p) => {
                  const c = hold.fileClient(p);
                  return { value: slugify(basename(p.path)), label: `${p.title}${c ? ` · ${hold.clients().get(c)?.name ?? c}` : ""}` };
                })
                .sort((a, b) => a.label.localeCompare(b.label)),
            ],
          },
          onSubmit: (v, _d, proj) => make(() => hold.createNote(v, "notes", proj ? undefined : focus, proj || undefined)),
        },
        meeting: {
          title: "New meeting",
          label: "Meeting title",
          placeholder: "Acme kickoff",
          withDate: true,
          submitLabel: "Create",
          onSubmit: (v, d) => make(() => hold.createMeeting(v, d, focus)),
        },
        client: {
          title: "New client",
          label: "Client name",
          placeholder: "Acme Corp",
          submitLabel: "Create",
          onSubmit: (v) => make(() => hold.createClient(v)),
        },
        project: {
          title: "New project",
          label: "Project name",
          placeholder: "Portal rebuild",
          choice: {
            label: "Client",
            initial: client,
            options: [
              ...[...hold.clients().values()].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.key, label: c.name })),
              { value: "", label: "(no client)" },
            ],
          },
          submitLabel: "Create",
          onSubmit: (v, _d, c) => make(() => hold.createProject(v, c)),
        },
      };
      setPrompt(specs[kind]);
    },
    [hold, bump, openFile, reportError, focus],
  );

  // Claude chat sidebar (and the terminal, for what chat can't do): mounted on first open,
  // then only hidden, so their sessions survive toggling
  const [claudeOpen, setClaudeOpen] = useState(false);
  const [claudeMounted, setClaudeMounted] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const [termMounted, setTermMounted] = useState(false);
  // with Claude turned off (Settings → Claude, or not installed), none of these do anything
  const claude = useClaude().enabled;
  const toggleClaude = useCallback(() => {
    if (!claudeEnabled()) return;
    setClaudeMounted(true);
    setClaudeOpen((o) => !o);
  }, []);
  const toggleClaudeTerminal = useCallback(() => {
    if (!claudeEnabled()) return;
    setTermMounted(true);
    setTermOpen((o) => !o);
  }, []);
  const askClaude = useCallback((prompt: string) => {
    if (!claudeEnabled()) return;
    setClaudeMounted(true);
    setClaudeOpen(true);
    sendToClaude(prompt);
  }, []);

  const newTab = useCallback(() => openToday({ newTab: true }), [openToday]);

  // generic "ask for a name" dialog for the sidebar (rename, new folder, …)
  const askFor = useCallback(
    (spec: PromptSpec) =>
      setPrompt({
        ...spec,
        onSubmit: async (v, d, c) => {
          try {
            await spec.onSubmit(v, d, c);
            setPrompt(null);
          } catch (e) {
            reportError(e);
          }
        },
      }),
    [reportError],
  );

  // remember recently opened files
  useEffect(() => {
    if (view.kind === "file") pushRecent(view.path);
  }, [view]);

  // tabs and recents follow files that are renamed or moved
  useEffect(
    () =>
      hold.onRename((from, to) => {
        renameRecent(from, to);
        setTabs((s) => ({
          ...s,
          tabs: s.tabs.map((t) => ({
            ...t,
            history: t.history.map((v) => (v.kind === "file" && v.path === from ? { ...v, path: to } : v)),
          })),
        }));
      }),
    [hold],
  );
  const closeTabById = useCallback((id: string) => setTabs((s) => closeTab(s, id, { kind: "agenda" })), []);

  const nav: Nav = useMemo(
    () => ({
      view,
      go: show,
      openFile,
      openToday,
      openLog,
      openLink,
      capture: () => startCapture(),
      newItem,
      openSwitcher: () => setSwitcher(""),
      openTour: () => setTour(true),
      prompt: askFor,
      claudeOpen: claude && claudeOpen,
      toggleClaude,
      askClaude,
      claudeTerminalOpen: claude && termOpen,
      toggleClaudeTerminal,
      tabs: tabs.tabs.map((t) => ({ id: t.id, view: t.history[t.index] })),
      activeTab: tabs.active,
      selectTab: (id) => setTabs((s) => selectTab(s, id)),
      closeTab: closeTabById,
      closeTabs: (ids) => setTabs((s) => closeTabs(s, ids, { kind: "agenda" })),
      duplicateTab: (id) => setTabs((s) => duplicateTab(s, id)),
      reopenClosedTab: () => setTabs((s) => reopenClosed(s)),
      canReopenTab: tabs.closed.length > 0,
      newTab,
      moveTab: (id, to) => setTabs((s) => moveTab(s, id, to)),
      back: () => setTabs((s) => go(s, -1)),
      forward: () => setTabs((s) => go(s, 1)),
      canBack: canBack(tabs),
      canForward: canForward(tabs),
      sidebarCollapsed: sidebar.collapsed,
      toggleSidebar,
    }),
    [view, show, openFile, openToday, openLog, openLink, startCapture, newItem, claude, claudeOpen, toggleClaude, askClaude, termOpen, toggleClaudeTerminal, tabs, closeTabById, newTab, sidebar.collapsed, toggleSidebar, askFor],
  );

  // start on today's log, unless tabs were restored (then just make sure today's log exists and has its carry-over)
  useEffect(() => {
    if (hadSavedTabs) {
      hold
        .ensureLog(today())
        .then(bump)
        .catch(reportError);
    } else openToday();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // mouse back/forward buttons
  useEffect(() => {
    const onUp = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        setTabs((s) => go(s, e.button === 3 ? -1 : 1));
      }
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, []);

  // global hotkey / tray → capture
  useEffect(() => onQuickCapture((wasHidden) => startCapture(wasHidden)), [startCapture]);

  // A file dropped where nothing takes it mustn't open in the window (the webview would show the
  // file instead of Keel). Editors (notes, the scratchpad) handle their own drops first.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const editable = (e.target as Element | null)?.closest?.(".cm-editor");
      if (e.dataTransfer) e.dataTransfer.dropEffect = editable ? "copy" : "none";
    };
    const drop = (e: DragEvent) => {
      if (hasFiles(e) && !e.defaultPrevented) e.preventDefault();
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

  // in-app shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === "`" || e.code === "Backquote") {
        e.preventDefault();
        if (e.shiftKey) toggleClaudeTerminal();
        else toggleClaude();
        return;
      }
      // inside the Claude terminal, its own keys (Ctrl+T, Ctrl+J, …) win
      if ((e.target as Element | null)?.closest?.(".claude-panel")) return;
      // physical keys for punctuation, since e.key varies with layout and Ctrl
      const k = e.code === "BracketLeft" ? "[" : e.code === "BracketRight" ? "]" : e.key.toLowerCase();
      const act: Record<string, () => void> = e.shiftKey
        ? {
            f: () => show({ kind: "search" }),
            m: () => newItem("meeting"),
            p: () => setSwitcher(">"),
            s: () => show({ kind: "scratch" }),
            t: () => setTabs((s) => reopenClosed(s)),
            tab: () => setTabs((s) => cycleTab(s, -1)),
          }
        : {
            k: () => startCapture(),
            t: () => openToday(),
            j: () => show({ kind: "agenda" }),
            n: () => newItem("note"),
            p: () => setSwitcher(""),
            o: () => setSwitcher(""),
            w: () => setTabs((s) => closeTab(s, s.active, { kind: "agenda" })),
            tab: () => setTabs((s) => cycleTab(s, 1)),
            "[": () => setTabs((s) => go(s, -1)),
            "]": () => setTabs((s) => go(s, 1)),
            // Ctrl+B like VS Code/Obsidian (Ctrl+\ is 1Password's global shortcut)
            b: toggleSidebar,
          };
      if (act[k]) {
        e.preventDefault();
        act[k]();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [startCapture, openToday, newItem, toggleClaude, toggleClaudeTerminal, show, toggleSidebar]);

  return (
    <NavCtx.Provider value={nav}>
      <ContextMenuProvider>
      <div className={`app${sidebar.collapsed ? " sidebar-collapsed" : ""}`} style={{ gridTemplateColumns: `${sidebar.collapsed ? 56 : sidebar.width}px minmax(0, 1fr) auto` }}>
        <Sidebar onResize={(width) => setSidebar((s) => ({ ...s, width }))} />
        <main className="main">
          <TabBar />
          {/* keyed by what is shown, so switching views fades the new one in (and starts it at the top) */}
          <div className="main-content" key={`${space}:${view.kind === "file" ? view.path : view.kind}`}>
            {view.kind === "file" && <FileView path={view.path} line={view.line} />}
            {view.kind === "agenda" && <AgendaView />}
            {view.kind === "scratch" && <ScratchpadView />}
            {view.kind === "flags" && <FlagsView />}
            {view.kind === "waiting" && <WaitingView />}
            {view.kind === "dispatch" && <DispatchView />}
            {view.kind === "charts" && <ChartsView />}
            {view.kind === "timesheet" && <TimesheetView />}
            {view.kind === "calendar" && <CalendarView date={view.date} mode={view.mode} />}
            {view.kind === "search" && <SearchView initial={view.q} />}
            {view.kind === "settings" && <SettingsView section={view.section} />}
            {view.kind === "lists" && <ListsView />}
            {view.kind === "recipes" && <RecipesView initial={view.q} />}
            {view.kind === "books" && <BooksView initial={view.q} />}
            {view.kind === "cellar" && <CellarView initial={view.q} />}
            {view.kind === "stores" && <StoresView />}
            {view.kind === "waypoints" && <WaypointsView key={`${view.q ?? ""}|${view.tag ?? ""}`} initial={view.q} initialTag={view.tag} />}
          </div>
          {claude && termMounted && <ClaudePanel open={termOpen} onClose={() => setTermOpen(false)} />}
        </main>
        {claude && claudeMounted && <ClaudeChat open={claudeOpen} onClose={() => setClaudeOpen(false)} onTerminal={toggleClaudeTerminal} />}
      </div>
      {capture && <QuickCapture onSubmit={submitCapture} onClose={() => setCapture(null)} focus={focus} initialKind={capture.kind} />}
      {prompt && <PromptModal spec={prompt} onClose={() => setPrompt(null)} />}
      {switcher !== null && (
        <QuickSwitcher
          initial={switcher}
          onClose={() => setSwitcher(null)}
          commands={buildCommands({ hold, nav, view, focus, setFocus, weekStart, dayTarget, toast, capture: (kind) => startCapture(false, kind) })}
        />
      )}
      {tour && <Tour onClose={() => setTour(false)} />}
      </ContextMenuProvider>
    </NavCtx.Provider>
  );
}

const TABS_KEY = "keel.tabs";
const SIDEBAR_KEY = "keel.sidebar";

function loadSidebar(): { collapsed: boolean; width: number } {
  try {
    const s = JSON.parse(localStorage.getItem(SIDEBAR_KEY) ?? "{}");
    return { collapsed: !!s.collapsed, width: Math.min(420, Math.max(200, Number(s.width) || 248)) };
  } catch {
    return { collapsed: false, width: 248 };
  }
}
