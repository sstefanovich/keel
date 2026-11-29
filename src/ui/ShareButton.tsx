import { Copy, Globe, Mail, Share2 } from "lucide-react";
import { MouseEvent, useRef } from "react";
import { copyText, openUrl } from "../lib/platform";
import { SEP, useContextMenu } from "./ContextMenu";
import { useHold } from "./HoldContext";
import { MAILTO_MAX, ShareText, WEBMAIL_MAX, Webmail, mailtoUrl, webmailUrl } from "./share";

type How = "app" | Webmail | "copy";

/**
 * A Share button: a menu to draft an email (mail app, Gmail, Outlook.com) or copy the text.
 * Every choice puts the text on the clipboard; text too long for a compose link opens an empty
 * draft to paste it into. `getText` runs on the pick, so it sees the latest saved file.
 */
export function ShareButton({
  getText,
  title = "Send by email, or copy the text",
  small = false,
  label = "Share",
}: {
  getText: () => ShareText | undefined | Promise<ShareText | undefined>;
  title?: string;
  small?: boolean;
  label?: string;
}) {
  const openMenu = useContextMenu();
  const { toast, reportError } = useHold();
  const closedAt = useRef(0);

  const share = async (how: How) => {
    try {
      const t = await getText();
      if (!t) return;
      await copyText(t.body);
      if (how === "copy") {
        toast("Copied to the clipboard");
        return;
      }
      const link = (b?: string) => (how === "app" ? mailtoUrl(t.subject, b) : webmailUrl(how, t.subject, b));
      const full = link(t.body);
      if (full.length <= (how === "app" ? MAILTO_MAX : WEBMAIL_MAX)) {
        await openUrl(full);
        toast("Email drafted (it's on your clipboard too)");
      } else {
        await openUrl(link());
        toast("Email drafted: the text's on your clipboard, paste it in");
      }
    } catch (e) {
      reportError(e);
    }
  };

  const open = (e: MouseEvent<HTMLButtonElement>) => {
    if (performance.now() - closedAt.current < 300) return; // a second click closes it
    const r = e.currentTarget.getBoundingClientRect();
    openMenu(
      { clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {} },
      [
        { label: "Email app", icon: Mail, hint: "Your default mail app", onSelect: () => void share("app") },
        { label: "Gmail", icon: Globe, hint: "In the browser", onSelect: () => void share("gmail") },
        { label: "Outlook.com", icon: Globe, hint: "In the browser", onSelect: () => void share("outlook") },
        SEP,
        { label: "Copy text", icon: Copy, hint: "Paste it into a message or chat", onSelect: () => void share("copy") },
      ],
      () => (closedAt.current = performance.now()),
    );
  };

  return (
    <button className={`ghost icon-text${small ? " small" : ""}`} onClick={open} aria-haspopup="menu" aria-label={label || "Share"} title={title}>
      <Share2 size={small ? 13 : 14} aria-hidden="true" />
      {label}
    </button>
  );
}
