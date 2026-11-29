import { MouseEvent, useEffect, useRef, useState } from "react";
import { addDays, formatLong, today } from "../../core/dates";
import { copyText, isTauri, openUrl } from "../../lib/platform";
import { SEP, useContextMenu } from "../ContextMenu";
import { fileMenu } from "../SidebarSections";
import { spaceOf } from "../../core/parse";
import { MAILTO_MAX, WEBMAIL_MAX, Webmail, factorLabel, mailtoUrl, recipeEmail, shopForRecipe, webmailUrl } from "../recipes";
import { Stars } from "../Stars";
import { HistoryPanel } from "../HistoryPanel";
import { OPEN_HISTORY_EVENT } from "../commands";
import { FlagBoard } from "../FlagBoard";
import { WorkPanel } from "../WorkPanel";
import { Briefing } from "../Briefing";
import { Outline } from "../Outline";
import { Glance } from "../Glance";
import { useHold } from "../HoldContext";
import { Editor, SaveStatus, flushEditors } from "../editor/Editor";
import { Check, Copy, ExternalLink, FileX, Globe, History, Mail, MoreHorizontal, Share2, ShoppingCart } from "lucide-react";
import { EmptyState } from "../EmptyState";
import { useNav } from "../nav";
import { ChartView } from "./ChartView";
import { RecipeView } from "./RecipeView";
import { BookView } from "./BookView";

export function FileView({ path, line }: { path: string; line?: number }) {
  const { hold, bump, reportError, toast } = useHold();
  const nav = useNav();
  const openMenu = useContextMenu();
  const moreClosedAt = useRef(0);
  const file = hold.get(path);
  const backlinks = hold.backlinks(path);
  const isLog = file?.kind === "log" && !!file.date;
  const hasChart = file?.kind === "client" || file?.kind === "project";
  // notes and meetings tied to a project show it in the header
  const ownerKey = file && file.kind !== "project" ? hold.fileProject(file) : undefined;
  const ownerProject = ownerKey ? { name: hold.projectName(ownerKey), path: hold.projectByKey(ownerKey)?.path } : undefined;
  // charts open on the Chart tab unless we're jumping to a specific line
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  useEffect(() => setSaveStatus("saved"), [path]);
  const [history, setHistory] = useState(false);
  useEffect(() => setHistory(false), [path]);
  // a recipe's portions (×½, ×2…): shown in the Recipe view and used by Shop; the note keeps the original
  const [factor, setFactor] = useState(1);
  useEffect(() => setFactor(1), [path]);
  useEffect(() => {
    const open = () => setHistory(true);
    window.addEventListener(OPEN_HISTORY_EVENT, open);
    return () => window.removeEventListener(OPEN_HISTORY_EVENT, open);
  }, []);
  const isRecipe = file?.kind === "recipe";
  const isBook = file?.kind === "book";
  // charts, recipes and books open on their laid-out view unless we're jumping to a specific line
  const viewMode = hasChart ? "chart" : isRecipe ? "recipe" : isBook ? "book" : null;
  const [mode, setMode] = useState<"chart" | "recipe" | "book" | "edit">(viewMode && line == null ? viewMode : "edit");
  useEffect(() => setMode(viewMode && line == null ? viewMode : "edit"), [path, viewMode, line]);
  const rate = async (s: number) => {
    try {
      await flushEditors();
      await hold.rateRecipe(path, s);
      bump();
    } catch (e) {
      reportError(e);
    }
  };
  // Share: pick how. Every choice puts the recipe on the clipboard; a recipe too long for the
  // compose link opens an empty draft to paste it into.
  const shareRecipe = async (how: "app" | Webmail | "copy") => {
    try {
      await flushEditors();
      const f = hold.get(path);
      if (!f) return;
      const { subject, body } = recipeEmail(f);
      await copyText(body);
      if (how === "copy") {
        toast("Recipe copied to the clipboard");
        return;
      }
      const link = (b?: string) => (how === "app" ? mailtoUrl(subject, b) : webmailUrl(how, subject, b));
      const full = link(body);
      if (full.length <= (how === "app" ? MAILTO_MAX : WEBMAIL_MAX)) {
        await openUrl(full);
        toast("Email drafted (the recipe's on your clipboard too)");
      } else {
        await openUrl(link());
        toast("Email drafted: the recipe's on your clipboard, paste it in");
      }
    } catch (e) {
      reportError(e);
    }
  };
  const shareClosedAt = useRef(0);
  const openShareMenu = (e: MouseEvent<HTMLButtonElement>) => {
    if (performance.now() - shareClosedAt.current < 300) return; // a second click closes it
    const r = e.currentTarget.getBoundingClientRect();
    openMenu(
      { clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {} },
      [
        { label: "Email app", icon: Mail, hint: "Your default mail app", onSelect: () => void shareRecipe("app") },
        { label: "Gmail", icon: Globe, hint: "In the browser", onSelect: () => void shareRecipe("gmail") },
        { label: "Outlook.com", icon: Globe, hint: "In the browser", onSelect: () => void shareRecipe("outlook") },
        SEP,
        { label: "Copy recipe text", icon: Copy, hint: "Paste it into a message or chat", onSelect: () => void shareRecipe("copy") },
      ],
      () => (shareClosedAt.current = performance.now()),
    );
  };

  // Alt+←/→ steps between days in a log
  useEffect(() => {
    if (!isLog) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      if ((e.target as Element | null)?.closest?.(".claude-panel")) return; // word-jumps in the terminal
      e.preventDefault();
      nav.openLog(addDays(file!.date!, e.key === "ArrowLeft" ? -1 : 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isLog, file, nav]);

  if (!file) {
    return (
      <div className="page">
        <EmptyState icon={FileX} title="This file no longer exists" actions={<button onClick={() => nav.openToday()}>Go to today</button>}>
          <p>
            <code>{path}</code> was moved or deleted outside Keel.
          </p>
        </EmptyState>
      </div>
    );
  }

  const backlinkList =
    backlinks.length > 0 ? (
      <footer className="backlinks">
        <h4>Linked from</h4>
        <ul>
          {backlinks.map((b) => (
            <li key={b.path}>
              <button className="link" onClick={() => nav.openFile(b.path)}>
                {b.kind === "log" && b.date ? formatLong(b.date) : b.title}
              </button>
            </li>
          ))}
        </ul>
      </footer>
    ) : null;

  return (
    <div className="file-view">
      {history && <HistoryPanel path={path} onClose={() => setHistory(false)} />}
      <header className="file-head">
        {isLog ? (
          <div className="day-nav">
            <button onClick={() => nav.openLog(addDays(file.date!, -1))} aria-label="Previous day" title="Previous day (Alt+←)">
              ‹
            </button>
            <span className="file-title" title={path}>
              {formatLong(file.date!)}
              {file.date === today() && <span className="chip chip-accent">Today</span>}
            </span>
            <button onClick={() => nav.openLog(addDays(file.date!, 1))} aria-label="Next day" title="Next day (Alt+→)">
              ›
            </button>
          </div>
        ) : (
          <span className="file-title" title={path}>{file.title}</span>
        )}
        {ownerProject && (
          <button
            className="project-chip small"
            onClick={() => ownerProject.path && nav.openFile(ownerProject.path)}
            title={`Part of project ${ownerProject.name}. Set by "project:" in the frontmatter`}
          >
            ↳ {ownerProject.name}
          </button>
        )}
        {viewMode && (
          <div className="seg" role="tablist">
            <button role="tab" aria-selected={mode === viewMode} className={mode === viewMode ? "on" : ""} onClick={() => setMode(viewMode)}>
              {viewMode === "chart" ? "Chart" : viewMode === "book" ? "Book" : "Recipe"}
            </button>
            <button role="tab" aria-selected={mode === "edit"} className={mode === "edit" ? "on" : ""} onClick={() => setMode("edit")}>
              Edit
            </button>
          </div>
        )}
        <span className="file-path muted" title={path}>
          {path}
        </span>
        {(mode === "edit" || !viewMode) && (
          <span className={`save-status ${saveStatus}`} role="status" aria-live="polite">
            {saveStatus === "saved" ? <Check size={13} aria-hidden="true" /> : <span className="save-dot" aria-hidden="true" />}
            {saveStatus === "saved" ? "Saved" : saveStatus === "saving" ? "Saving…" : "Edited"}
          </span>
        )}
        {file.kind === "recipe" && (
          <>
            {mode === "edit" && <Stars value={hold.recipeRating(file)} onChange={rate} />}
            <button
              className="ghost icon-text"
              onClick={async () => {
                try {
                  await flushEditors();
                  toast(await shopForRecipe(hold, hold.get(path) ?? file, mode === "recipe" ? factor : 1));
                  bump();
                } catch (e) {
                  reportError(e);
                }
              }}
              title={mode === "recipe" && factor !== 1 ? `Put the ingredients (${factorLabel(factor)}) on the Shopping list` : "Put this recipe's ingredients on the Shopping list"}
            >
              <ShoppingCart size={14} aria-hidden="true" />
              {mode === "recipe" && factor !== 1 ? `Shop ${factorLabel(factor)}` : "Shop"}
            </button>
            {typeof file.frontmatter.source === "string" && (
              <button className="ghost icon-text" onClick={() => void openUrl(String(file.frontmatter.source)).catch(reportError)} title={String(file.frontmatter.source)}>
                <ExternalLink size={14} aria-hidden="true" />
                Source
              </button>
            )}
            <button className="ghost icon-text" onClick={openShareMenu} aria-haspopup="menu" title="Send this recipe by email, or copy it">
              <Share2 size={14} aria-hidden="true" />
              Share
            </button>
          </>
        )}
        {(mode === "edit" || !viewMode) && <Outline content={file.content} onJump={(l) => nav.openFile(path, l)} />}
        {isTauri && (
          <button className="ghost icon-text" onClick={() => setHistory(true)} title="Earlier versions of this file">
            <History size={14} aria-hidden="true" />
            History
          </button>
        )}
        {/* rarer and destructive actions (rename, move, archive, delete…) live in a menu, the same one as the sidebar's right-click */}
        <button
          className="ghost icon-btn file-more"
          title="More actions"
          aria-label="More actions"
          aria-haspopup="menu"
          onClick={(e) => {
            // a click while the menu is open closes it (the press already did) rather than reopening it
            if (performance.now() - moreClosedAt.current < 300) return;
            const r = e.currentTarget.getBoundingClientRect();
            const entries = fileMenu(file, hold, nav, bump, reportError, { inView: true, afterDelete: () => nav.go({ kind: "agenda" }) });
            openMenu({ clientX: r.right, clientY: r.bottom + 4, alignRight: true, preventDefault: () => {} }, entries, () => (moreClosedAt.current = performance.now()));
          }}
        >
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="file-body">
        {isLog ? (
          // Work panel beside the editor (below it when narrow): it re-renders as you type
          // work lines, so it must never sit above the text and shift it under the cursor
          <div className="log-layout">
            <div className="log-main">
              <Glance file={file} />
              {file.date === today() && <FlagBoard compact />}
              <Editor key={path} path={path} line={line} isLog onOpenLink={(t, newTab) => nav.openLink(t, { newTab })} onStatus={setSaveStatus} />
              {backlinkList}
            </div>
            <aside className="log-side">
              {file.date === today() && <Briefing file={file} />}
              {spaceOf(path) === "work" && <WorkPanel file={file} />}
            </aside>
          </div>
        ) : (
          <>
            {mode === "chart" && hasChart ? (
              <ChartView path={path} />
            ) : mode === "recipe" && isRecipe ? (
              <RecipeView path={path} onRate={rate} factor={factor} onFactor={setFactor} />
            ) : mode === "book" && isBook ? (
              <BookView path={path} />
            ) : (
              <Editor key={path} path={path} line={line} onOpenLink={(t, newTab) => nav.openLink(t, { newTab })} onStatus={setSaveStatus} />
            )}
            {backlinkList}
          </>
        )}
      </div>
    </div>
  );
}
