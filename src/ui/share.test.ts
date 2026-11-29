import { describe, expect, it } from "vitest";
import { parseFile } from "../core/parse";
import { bookEmail, booksEmail, fileShareText, listEmail, mailtoUrl, noteEmail, recipesEmail, starText, webmailUrl } from "./share";

describe("share links", () => {
  it("drafts a mailto link with CRLF line breaks", () => {
    expect(mailtoUrl("Recipe: Pie & tart", "a\nb")).toBe("mailto:?subject=Recipe%3A%20Pie%20%26%20tart&body=a%0D%0Ab");
    expect(mailtoUrl("Pie")).toBe("mailto:?subject=Pie");
  });

  it("drafts Gmail and Outlook.com compose links", () => {
    expect(webmailUrl("gmail", "Pie & tart", "a\nb")).toBe("https://mail.google.com/mail/?view=cm&fs=1&su=Pie%20%26%20tart&body=a%0Ab");
    expect(webmailUrl("outlook", "Pie")).toBe("https://outlook.live.com/mail/0/deeplink/compose?subject=Pie");
  });
});

describe("share text", () => {
  it("a list sends what's still on it", () => {
    const f = parseFile("personal/lists/Shopping.md", "# Shopping\n- [ ] milk\n- [x] eggs\n- [ ] bread\n");
    expect(listEmail(f)).toEqual({ subject: "Shopping", body: "Shopping\n\n- milk\n- bread\n" });
    const empty = parseFile("personal/lists/Packing.md", "# Packing\n- [x] socks\n");
    expect(listEmail(empty).body).toContain("Nothing on it");
  });

  it("a book is a recommendation: details, rating and link, notes left out", () => {
    const f = parseFile(
      "personal/books/Dune.md",
      "---\ntitle: Dune\nauthor: Frank Herbert\nyear: 1965\npages: 412\nlink: https://openlibrary.org/works/OL1\n---\n# Dune\n## Notes\n- 2026-11-01: private thought\n",
    );
    const t = bookEmail(f, 4);
    expect(t.subject).toBe("Book: Dune by Frank Herbert");
    expect(t.body).toBe("Dune\nby Frank Herbert\n1965 · 412 pages\n\nMy rating: ★★★★☆\n\nhttps://openlibrary.org/works/OL1\n");
    expect(bookEmail(f).body).not.toContain("rating");
  });

  it("several books are grouped by where they stand, ratings only on read ones", () => {
    const a = parseFile("personal/books/A.md", "---\ntitle: A\nauthor: Ann\n---\n");
    const b = parseFile("personal/books/B.md", "---\ntitle: B\n---\n");
    const status = (f: { title: string }) => (f.title === "A" ? "read" : "to-read") as "read" | "to-read";
    expect(booksEmail("Sci-fi", [a, b], status, () => 5).body).toBe("Sci-fi\n\nTO READ\n- B\n\nREAD\n- A, by Ann  ★★★★★\n");
    expect(booksEmail("Sci-fi: Read", [a], status, () => 0).body).toBe("Sci-fi: Read\n\n- A, by Ann\n");
    expect(starText(0)).toBe("");
  });

  it("a collection sends each recipe in full", () => {
    const pie = parseFile("personal/recipes/Pie.md", "---\ntitle: Pie\n---\n# Pie\n## Ingredients\n- flour\n");
    const tart = parseFile("personal/recipes/Tart.md", "---\ntitle: Tart\n---\n# Tart\n## Ingredients\n- butter\n");
    const t = recipesEmail("Desserts", [pie, tart]);
    expect(t.subject).toBe("Recipes: Desserts");
    expect(t.body).toContain("- Pie\n- Tart");
    expect(t.body).toContain("INGREDIENTS\n- flour");
    expect(t.body).toContain("INGREDIENTS\n- butter");
  });

  it("a note sends its text; a meeting adds date and attendees", () => {
    const note = parseFile("notes/Ideas.md", "# Ideas\n\n![](x.png)\n\nSome **thoughts**.\n");
    expect(noteEmail(note)).toEqual({ subject: "Ideas", body: "Ideas\n\nSome **thoughts**.\n" });
    const m = parseFile("meetings/2026-11-20 Kickoff.md", "---\ntitle: Kickoff\ndate: 2026-11-20\nattendees: [Jordan Lee, Sam]\n---\n# Kickoff\n- agreed scope\n");
    expect(noteEmail(m).body).toBe("Kickoff\n2026-11-20   Attendees: Jordan Lee, Sam\n\n- agreed scope\n");
  });

  it("logs and charts aren't shared", () => {
    expect(fileShareText(parseFile("logs/2026/2026-11-20.md", "# Thursday\n"))).toBeUndefined();
    expect(fileShareText(parseFile("clients/acme.md", "---\nname: Acme\n---\n"))).toBeUndefined();
    expect(fileShareText(parseFile("personal/lists/L.md", "# L\n"))?.subject).toBe("L");
  });
});
