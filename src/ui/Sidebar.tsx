import {
  Bell,
  BookOpen,
  Package,
  Wine,
  MapPin,
  Briefcase,
  ChefHat,
  Home,
  ShoppingCart,
  CalendarDays,
  Clock,
  Compass,
  Flag,
  Hourglass,
  ListChecks,
  NotepadText,
  LucideIcon,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Send,
  Settings,
  Sun,
  X,
  Zap,
} from "lucide-react";
import { MouseEvent } from "react";
import { today } from "../core/dates";
import { ParsedFile, Space, basename, spaceOf } from "../core/parse";
import { setSpace, useSpace } from "./space";
import { ClaudeIcon } from "./ClaudePanel";
import { useClaude } from "./claudeSetting";
import { ArchiveSection, ChartsSection, LogsSection, MeetingsSection, NotesSection, PinnedSection, RecentSection } from "./SidebarSections";
import { useHold } from "./HoldContext";
import { OpenOpts, View, openOpts, useNav } from "./nav";
import { ThemePref, useTheme } from "./theme";

/** A nav row: icon + label (or just the icon with a tooltip when the sidebar is collapsed). */
function NavItem({
  icon: Icon,
  label,
  active,
  onOpen,
  badge,
  alert,
  hint,
  collapsed,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  onOpen: (o: OpenOpts) => void;
  badge?: number;
  /** The count needs attention (e.g. something overdue): coloured instead of muted */
  alert?: boolean;
  hint?: string;
  collapsed: boolean;
}) {
  return (
    <button
      className={`nav-item${active ? " active" : ""}`}
      onClick={(e) => onOpen(openOpts(e))}
      onAuxClick={(e) => e.button === 1 && onOpen({ newTab: true })}
      title={collapsed ? `${label}${hint ? ` (${hint})` : ""}` : hint}
      aria-label={label}
      aria-current={active ? "page" : undefined}
    >
      <Icon size={17} className="nav-icon" aria-hidden="true" />
      {!collapsed && <span className="nav-label">{label}</span>}
      {badge ? <span className={`badge${alert ? " badge-alert" : ""}${collapsed ? " badge-dot" : ""}`}>{collapsed ? "" : badge}</span> : null}
    </button>
  );
}

/** Focus-picker entry that opens Settings → Clients & projects instead of focusing. */
const MANAGE = "__manage";

const NEXT_PREF: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };
const PREF_LABEL: Record<ThemePref, string> = { system: "System theme", light: "Light theme", dark: "Dark theme" };
const PREF_ICON: Record<ThemePref, LucideIcon> = { system: Monitor, light: Sun, dark: Moon };

/** Cycles System → Light → Dark. */
function ThemeToggle() {
  const { pref, setPref } = useTheme();
  const Icon = PREF_ICON[pref];
  return (
    <button
      className="side-icon-btn"
      onClick={() => setPref(NEXT_PREF[pref])}
      title={`${PREF_LABEL[pref]}. Click for ${PREF_LABEL[NEXT_PREF[pref]].toLowerCase()}`}
      aria-label={`${PREF_LABEL[pref]}. Switch to ${PREF_LABEL[NEXT_PREF[pref]].toLowerCase()}`}
    >
      <Icon size={16} />
    </button>
  );
}

export function KeelLogo({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <path d="M16 3.5 L16 12.5 L24 12.5 Z" fill="currentColor" opacity="0.9" />
      <path d="M14.5 6 L14.5 12.5 L9 12.5 Z" fill="currentColor" opacity="0.6" />
      <path d="M4.5 14.5h23l-3.6 7.2a5 5 0 0 1-4.5 2.8h-6.8a5 5 0 0 1-4.5-2.8z" fill="currentColor" />
      <path d="M14.7 24.4h2.6l-.6 4.4a.7.7 0 0 1-1.4 0z" fill="currentColor" />
    </svg>
  );
}

const byDateDesc = (a: ParsedFile, b: ParsedFile) => (b.date ?? "").localeCompare(a.date ?? "") || b.mtime - a.mtime;

export function Sidebar({ onResize }: { onResize: (width: number) => void }) {
  const { hold, focus: workFocus, setFocus, reportError } = useHold();
  const nav = useNav();
  const space = useSpace();
  const personal = space === "personal";
  // a client focus only means something at work
  const focus = personal ? undefined : workFocus;
  const collapsed = nav.sidebarCollapsed;
  const claude = useClaude().enabled;
  const v: View = nav.view;
  const current = v.kind === "file" ? v.path : undefined;
  const files = hold.all().filter((f) => spaceOf(f.path) === space);
  const t = today();
  const todayPath = hold.logPath(t, space);
  const remindersPath = hold.remindersPath(space);

  const mine = (f: ParsedFile) => !focus || hold.fileClient(f) === focus;
  const logs = files.filter((f) => f.kind === "log").sort(byDateDesc);
  const live = (f: ParsedFile) => !hold.isArchived(f);
  const meetings = files.filter((f) => f.kind === "meeting" && mine(f) && live(f)).sort(byDateDesc);
  const notes = files.filter((f) => f.kind === "note" && live(f) && (!focus || !hold.fileClient(f) || mine(f))).sort((a, b) => a.title.localeCompare(b.title));
  const archived = files
    .filter((f) => (f.kind === "note" || f.kind === "meeting" || f.kind === "project") && hold.isArchived(f) && mine(f))
    .sort((a, b) => a.title.localeCompare(b.title));
  const flagCount = hold.flags(focus, space).length;
  const waitingCount = hold.waitingOn(focus, space).length;
  const agenda = hold.agenda(t, 14, focus, space);
  const listCount = personal ? hold.lists().reduce((n, l) => n + l.tasks.filter((x) => x.status === "open").length, 0) : 0;
  const readingCount = personal ? hold.books().filter((b) => hold.bookStatus(b) === "reading").length : 0;
  const restock = personal ? hold.restock() : [];
  const outCount = restock.filter((r) => r.item.status === "out").length;

  const switchTo = (s: Space) => {
    if (s === space) return;
    setSpace(s);
    nav.openToday();
  };
  // clients, each followed by its projects; projects without a known client at the end
  const clientFiles = files.filter((f) => f.kind === "client").sort((a, b) => a.title.localeCompare(b.title));
  const clientKeys = new Set(clientFiles.map((c) => basename(c.path).toLowerCase()));
  const charts = [
    ...clientFiles.filter(mine).flatMap((c) => [c, ...hold.projectsOf(basename(c.path).toLowerCase()).filter((p) => p.frontmatter.status !== "done")]),
    ...(focus ? [] : files.filter((f) => f.kind === "project" && !clientKeys.has(hold.fileClient(f) ?? ""))),
  ];
  const clients = [...hold.clients().values()].sort((a, b) => a.name.localeCompare(b.name));
  const focusName = focus ? clients.find((c) => c.key === focus)?.name ?? focus : undefined;

  const item = (icon: LucideIcon, label: string, active: boolean, onOpen: (o: OpenOpts) => void, extra: { badge?: number; alert?: boolean; hint?: string } = {}) => (
    <NavItem icon={icon} label={label} active={active} onOpen={onOpen} collapsed={collapsed} {...extra} />
  );

  const startResize = (e: MouseEvent) => {
    e.preventDefault();
    const move = (ev: globalThis.MouseEvent) => onResize(Math.min(420, Math.max(200, ev.clientX)));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.classList.remove("resizing");
    };
    document.body.classList.add("resizing");
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <aside className={`sidebar${collapsed ? " collapsed" : ""}`} aria-label="Navigation">
      <div className="brand" data-tauri-drag-region>
        {collapsed ? (
          <button className="brand-mark" onClick={nav.toggleSidebar} title="Expand sidebar (Ctrl+B)" aria-label="Expand sidebar">
            <KeelLogo />
          </button>
        ) : (
          <>
            <span className="brand-mark">
              <KeelLogo />
            </span>
            <span className="brand-name" data-tauri-drag-region>Keel</span>
            <button className="side-icon-btn" onClick={nav.toggleSidebar} title="Collapse sidebar (Ctrl+B)" aria-label="Collapse sidebar">
              <PanelLeftClose size={16} />
            </button>
          </>
        )}
      </div>

      {collapsed ? (
        <button
          className="rail-space"
          onClick={() => switchTo(personal ? "work" : "personal")}
          title={`${personal ? "Personal" : "Work"} mode. Click for ${personal ? "work" : "personal"}`}
          aria-label={`Switch to ${personal ? "work" : "personal"} mode`}
        >
          {personal ? <Home size={16} /> : <Briefcase size={16} />}
        </button>
      ) : (
        <div className="space-switch seg" role="radiogroup" aria-label="Mode">
          <button role="radio" aria-checked={!personal} className={!personal ? "on" : ""} onClick={() => switchTo("work")}>
            <Briefcase size={14} aria-hidden="true" /> Work
          </button>
          <button role="radio" aria-checked={personal} className={personal ? "on" : ""} onClick={() => switchTo("personal")}>
            <Home size={14} aria-hidden="true" /> Personal
          </button>
        </div>
      )}

      {!collapsed && !personal && (
        <div className={`focus-picker${focus ? " on" : ""}`}>
          <select
            value={focus ?? ""}
            onChange={(e) => {
              if (e.target.value === MANAGE) nav.go({ kind: "settings", section: "clients" });
              else setFocus(e.target.value || undefined);
            }}
            aria-label="Focus on a client"
            title="Focus on one client"
          >
            <option value="">All clients</option>
            {clients.map((c) => (
              <option key={c.key} value={c.key}>
                Focus: {c.name}
              </option>
            ))}
            <option value={MANAGE}>{clients.length ? "Manage clients…" : "Add a client…"}</option>
          </select>
          {focus && (
            <button className="icon-btn" onClick={() => setFocus(undefined)} aria-label="Clear focus" title="Clear focus">
              <X size={14} />
            </button>
          )}
        </div>
      )}
      {collapsed && focus && (
        <button className="rail-focus" onClick={() => setFocus(undefined)} title={`Focused on ${focusName}. Click to clear`} aria-label={`Clear focus on ${focusName}`}>
          {focusName!.slice(0, 2)}
        </button>
      )}

      {/* the two ways in: find something, or jot something down */}
      <div className="side-actions">
        <button
          className={`search-btn${v.kind === "search" ? " on" : ""}`}
          onClick={(e) => nav.go({ kind: "search" }, openOpts(e))}
          title={`Search ${personal ? "personal" : "work"} (Ctrl+Shift+F)`}
          aria-label="Search"
        >
          <Search size={16} className="nav-icon" aria-hidden="true" />
          {!collapsed && (
            <>
              <span>Search…</span>
              <kbd>Ctrl ⇧ F</kbd>
            </>
          )}
        </button>
        <button className="capture-btn" onClick={nav.capture} title="Quick capture (Ctrl+K, or Ctrl+Alt+K anywhere)" aria-label="Quick capture">
          <Zap size={16} className="nav-icon" aria-hidden="true" />
          {!collapsed && (
            <>
              <span>Capture…</span>
              <kbd>Ctrl K</kbd>
            </>
          )}
        </button>
      </div>

      <nav className="nav">
        {/* your day: what's on, when */}
        {item(Sun, "Today", current === todayPath, (o) => nav.openToday(o), { hint: "Ctrl+T" })}
        {item(ListChecks, "Agenda", v.kind === "agenda", (o) => nav.go({ kind: "agenda" }, o), { badge: agenda.overdue.length + agenda.today.length, alert: agenda.overdue.length > 0, hint: "Ctrl+J" })}
        {item(CalendarDays, "Calendar", v.kind === "calendar", (o) => nav.go({ kind: "calendar" }, o))}
        {item(Bell, "Reminders", current === remindersPath, (o) => void hold.ensureReminders(space).then((p) => nav.openFile(p, undefined, o), reportError))}
        <div className="nav-sep" />
        {/* things in flight */}
        {item(Flag, "Flags", v.kind === "flags", (o) => nav.go({ kind: "flags" }, o), { badge: flagCount })}
        {item(Hourglass, "Waiting on", v.kind === "waiting", (o) => nav.go({ kind: "waiting" }, o), { badge: waitingCount })}
        {item(NotepadText, "Scratchpad", v.kind === "scratch", (o) => nav.go({ kind: "scratch" }, o), { hint: "Ctrl+Shift+S" })}
        <div className="nav-sep" />
        {/* this space's own tools */}
        {personal ? (
          <>
            {item(ShoppingCart, "Lists", v.kind === "lists", (o) => nav.go({ kind: "lists" }, o), { badge: listCount })}
            {item(ChefHat, "Recipes", v.kind === "recipes", (o) => nav.go({ kind: "recipes" }, o))}
            {item(BookOpen, "Books", v.kind === "books", (o) => nav.go({ kind: "books" }, o), { badge: readingCount, hint: readingCount ? `Reading ${readingCount}` : undefined })}
            {item(Wine, "Cellar", v.kind === "cellar", (o) => nav.go({ kind: "cellar" }, o))}
            {item(Package, "Stores", v.kind === "stores", (o) => nav.go({ kind: "stores" }, o), { badge: restock.length, alert: outCount > 0, hint: restock.length ? `${restock.length} to reorder${outCount ? `, ${outCount} out` : ""}` : undefined })}
            {item(MapPin, "Waypoints", v.kind === "waypoints", (o) => nav.go({ kind: "waypoints" }, o))}
          </>
        ) : (
          <>
            {item(Compass, "Charts", v.kind === "charts", (o) => nav.go({ kind: "charts" }, o))}
            {item(Clock, "Timesheet", v.kind === "timesheet", (o) => nav.go({ kind: "timesheet" }, o))}
            {item(Send, "Dispatch", v.kind === "dispatch", (o) => nav.go({ kind: "dispatch" }, o))}
            {item(MapPin, "Waypoints", v.kind === "waypoints", (o) => nav.go({ kind: "waypoints" }, o))}
          </>
        )}
      </nav>

      {!collapsed ? (
        <div className="side-scroll">
          <PinnedSection current={current} space={space} />
          <RecentSection current={current} space={space} />
          {!personal && <MeetingsSection meetings={meetings} current={current} />}
          <NotesSection notes={notes} current={current} />
          <LogsSection logs={logs} current={current} />
          {!personal && <ChartsSection charts={charts} current={current} />}
          <ArchiveSection items={archived} current={current} />
        </div>
      ) : (
        <div className="side-scroll" />
      )}

      <div className="side-foot">
        {item(Settings, "Settings", v.kind === "settings", (o) => nav.go({ kind: "settings" }, o))}
        <div className="side-foot-tools">
          {claude && (
            <button
              className={`side-icon-btn claude-btn${nav.claudeOpen ? " on" : ""}`}
              onClick={nav.toggleClaude}
              title={`${nav.claudeOpen ? "Hide" : "Ask"} Claude (Ctrl+\`)`}
              aria-label={nav.claudeOpen ? "Hide Claude" : "Open Claude"}
              aria-pressed={nav.claudeOpen}
            >
              <ClaudeIcon size={17} />
            </button>
          )}
          <ThemeToggle />
          {collapsed && (
            <button className="side-icon-btn" onClick={nav.toggleSidebar} title="Expand sidebar (Ctrl+B)" aria-label="Expand sidebar">
              <PanelLeftOpen size={16} />
            </button>
          )}
        </div>
      </div>

      {!collapsed && <div className="sidebar-resize" onMouseDown={startResize} title="Drag to resize" aria-hidden="true" />}
    </aside>
  );
}
