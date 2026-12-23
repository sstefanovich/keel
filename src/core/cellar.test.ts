import { describe, expect, it } from "vitest";
import { cellarCategory, formatStockLine, insertStockLine, newStoresFile, parseStockLine, parseStores, verdictOf } from "./cellar";
import { MemoryFs } from "./fs";
import { Hold } from "./hold";

async function makeHold(files: Record<string, string> = {}) {
  const hold = new Hold(new MemoryFs({ "notes/seed.md": "# Seed\n", ...files }));
  await hold.init();
  return hold;
}

describe("cellar", () => {
  it("categories and verdicts read loosely", () => {
    expect(cellarCategory("Wine").key).toBe("wine");
    expect(cellarCategory("kombucha").key).toBe("other");
    expect(verdictOf("yes")).toBe("yes");
    expect(verdictOf(true)).toBe("yes");
    expect(verdictOf("nope")).toBeUndefined();
  });

  it("an entry keeps its category, maker and fields; tasting notes stamp when it was tried", async () => {
    const hold = await makeHold();
    const path = await hold.createCellar({
      title: "Yirgacheffe Kochere",
      category: "coffee",
      maker: "Onyx",
      fields: { origin: "Ethiopia", roast: "Light", process: " " },
      again: "yes",
      date: "2026-12-01",
    });
    const f = hold.get(path)!;
    expect(path).toBe("personal/cellar/Yirgacheffe Kochere (Onyx).md");
    expect(f.kind).toBe("cellar");
    expect(f.title).toBe("Yirgacheffe Kochere");
    expect(f.frontmatter).toMatchObject({ category: "coffee", maker: "Onyx", origin: "Ethiopia", roast: "Light", again: "yes", added: "2026-12-01" });
    expect(f.frontmatter.process).toBeUndefined();
    expect(hold.verdict(f)).toBe("yes");
    expect(hold.findCellar("yirgacheffe kochere", "onyx")?.path).toBe(path);
    expect(hold.findCellar("Yirgacheffe Kochere", "Stumptown")).toBeUndefined();

    await hold.addTasting(path, "Blueberry, best as pour-over", "2026-12-05");
    await hold.addTasting(path, "older note", "2026-12-02");
    const g = hold.get(path)!;
    expect(g.frontmatter.tried).toBe("2026-12-05");
    expect(g.content).toContain("## Notes\n- 2026-12-05: Blueberry, best as pour-over\n- 2026-12-02: older note");
    expect(hold.tasks().length).toBe(0);
  });

  it("a barcode is kept as text and finds the entry again (UPC-A or EAN-13)", async () => {
    const hold = await makeHold();
    const path = await hold.createCellar({ title: "Meiomi", category: "wine", barcode: "012345678905" });
    expect(hold.get(path)!.frontmatter.barcode).toBe("012345678905");
    expect(hold.cellarByBarcode("0012345678905")?.path).toBe(path);
    expect(hold.cellarByBarcode("999")).toBeUndefined();
  });

  it("renaming changes the title and heading, and the file keeps its maker", async () => {
    const hold = await makeHold();
    const path = await hold.createCellar({ title: "Monarc", category: "coffee", maker: "Onyx", rating: 4 });
    const to = await hold.renameFile(path, "Monarch");
    expect(to).toBe("personal/cellar/Monarch (Onyx).md");
    expect(hold.get(path)).toBeUndefined();
    const f = hold.get(to)!;
    expect(f.title).toBe("Monarch");
    expect(f.frontmatter).toMatchObject({ title: "Monarch", maker: "Onyx", rating: 4 });
    expect(f.content).toContain("# Monarch\n");
    const plain = await hold.createCellar({ title: "Mystery", category: "tea" });
    expect(await hold.renameFile(plain, "Genmaicha")).toBe("personal/cellar/Genmaicha.md");
  });

  it("an entry from a shop page keeps the link and the seller's words; filling in later only fills gaps", async () => {
    const hold = await makeHold();
    const path = await hold.createCellar({ title: "Monarch", category: "coffee", link: "https://onyx.test/products/monarch", about: "Rich and sweet." });
    expect(hold.get(path)!.frontmatter.link).toBe("https://onyx.test/products/monarch");
    expect(hold.get(path)!.content).toContain("## Notes\n\n## From the seller\nRich and sweet.\n");
    await hold.addTasting(path, "Great in the press", "2026-12-23");
    expect(hold.get(path)!.content).toContain("## Notes\n- 2026-12-23: Great in the press\n\n## From the seller\n");

    const other = await hold.createCellar({ title: "Kochere", category: "coffee", fields: { roast: "Light" } });
    const filled = await hold.fillCellar(other, { maker: "Stumptown", price: "$19.00", about: "Floral.", fields: { roast: "Medium", process: "Washed" } });
    expect(filled).toEqual(["maker", "price", "process", "description"]);
    const f = hold.get(other)!;
    expect(f.frontmatter).toMatchObject({ maker: "Stumptown", price: "$19.00", roast: "Light", process: "Washed" });
    expect(f.content).toContain("## From the seller\nFloral.");
    expect(await hold.fillCellar(other, { about: "Again" })).toEqual([]);
  });

  it("most recently tried comes first", async () => {
    const hold = await makeHold();
    const a = await hold.createCellar({ title: "A", category: "wine", date: "2026-01-01" });
    await hold.createCellar({ title: "B", category: "wine", date: "2026-06-01" });
    await hold.addTasting(a, "again", "2026-12-01");
    expect(hold.cellar().map((f) => f.title)).toEqual(["A", "B"]);
  });
});

describe("stores", () => {
  it("a line has a name (maybe a link), how much is left, and a vendor", () => {
    expect(parseStockLine("- Cumin")).toEqual({ name: "Cumin", status: "stocked" });
    expect(parseStockLine("- Smoked paprika · low · Penzeys")).toEqual({ name: "Smoked paprika", status: "low", vendor: "Penzeys" });
    expect(parseStockLine("- [Sumac](https://x.test/sumac) · Burlap & Barrel · OUT")).toEqual({
      name: "Sumac",
      link: "https://x.test/sumac",
      status: "out",
      vendor: "Burlap & Barrel",
    });
    expect(parseStockLine("- [ ] a task")).toBeNull();
    expect(parseStockLine("Just text")).toBeNull();
    expect(formatStockLine({ name: "Cumin", status: "stocked", vendor: "Penzeys" })).toBe("- Cumin · Penzeys");
    expect(formatStockLine({ name: "Sumac", link: "https://x.test/s", status: "out" })).toBe("- [Sumac](https://x.test/s) · out");
  });

  it("items are everything but the Vendors section, with their groups", () => {
    const { items, vendors } = parseStores(
      ["# Spices", "", "- Cumin · low", "", "## Whole", "- Cloves", "", "## Vendors", "- [Penzeys](https://penzeys.com)", "- Costco"].join("\n"),
    );
    expect(items.map((i) => [i.name, i.status, i.group, i.line])).toEqual([
      ["Cumin", "low", undefined, 2],
      ["Cloves", "stocked", "Whole", 5],
    ]);
    expect(vendors).toEqual([{ name: "Penzeys", url: "https://penzeys.com" }, { name: "Costco", url: undefined }]);
  });

  it("new items go after the last one (or under the title), before Vendors", () => {
    let c = newStoresFile("Spices");
    c = insertStockLine(c, { name: "Cumin", status: "stocked" });
    expect(c).toBe("# Spices\n\n- Cumin\n\n## Vendors\n");
    c = insertStockLine(c, { name: "Sumac", status: "out" });
    expect(c).toBe("# Spices\n\n- Cumin\n- Sumac · out\n\n## Vendors\n");
    c = insertStockLine(c, { name: "Cloves", status: "stocked" }, "Whole");
    expect(c).toBe("# Spices\n\n- Cumin\n- Sumac · out\n\n## Whole\n- Cloves\n\n## Vendors\n");
    expect(insertStockLine("# Spices", { name: "Cumin", status: "stocked" })).toBe("# Spices\n\n- Cumin");
  });

  it("what's low or out makes the restock list; marking the order in stocks it again", async () => {
    const hold = await makeHold();
    expect(await hold.addStock("Spices", { name: "Cumin", status: "low", vendor: "Penzeys" })).toBe(true);
    expect(await hold.addStock("Spices", { name: "cumin!", status: "stocked" })).toBe(false);
    await hold.addStock("Spices", { name: "Bay leaves", status: "stocked" });
    await hold.addStock("Baking", { name: "Vanilla", status: "out" });
    await hold.setVendor(hold.storesPath("Spices"), "Penzeys", "https://penzeys.com");
    await hold.setVendor(hold.storesPath("Spices"), "Penzeys", "https://www.penzeys.com");

    const spices = hold.get("personal/stores/Spices.md")!;
    expect(spices.kind).toBe("stores");
    expect(spices.content).toBe("# Spices\n\n- Cumin · low · Penzeys\n- Bay leaves\n\n## Vendors\n- [Penzeys](https://www.penzeys.com)\n");
    expect(hold.vendors().get("penzeys")?.url).toBe("https://www.penzeys.com");
    expect(hold.restock().map((r) => r.item.name)).toEqual(["Cumin", "Vanilla"]); // Spices first

    const bay = hold.stockOf(spices).find((i) => i.name === "Bay leaves")!;
    await hold.updateStock(spices.path, bay, { status: "out", vendor: "Costco" });
    expect(hold.get(spices.path)!.content).toContain("- Bay leaves · out · Costco\n");

    expect(await hold.markStocked(hold.restock().filter((r) => r.file.path === spices.path))).toBe(2);
    expect(hold.restock().map((r) => r.item.name)).toEqual(["Vanilla"]);
    expect(hold.tasks().length).toBe(0);

    const cumin = hold.stockOf(hold.get(spices.path)!)[0];
    await hold.removeStock(spices.path, cumin);
    expect(hold.stockOf(hold.get(spices.path)!).map((i) => i.name)).toEqual(["Bay leaves"]);
  });
});
