import { describe, expect, it } from "vitest";
import { htmlToLines, labeledFields, parseProductPage } from "./productPage";

describe("product pages", () => {
  it("reads a Shopify coffee roaster's product JSON", () => {
    const html = `<html><head><title>Monarch – Onyx Coffee Lab</title>
      <meta property="og:site_name" content="Onyx Coffee Lab"><meta property="og:image" content="//cdn.shopify.com/monarch.jpg">
      <script src="https://cdn.shopify.com/s/x.js"></script></head></html>`;
    const shopify = JSON.stringify({
      product: {
        title: "Monarch",
        vendor: "Onyx Coffee Lab",
        product_type: "Coffee",
        body_html: "<p>Our darkest blend, rich &amp; sweet.</p><ul><li><strong>Origin:</strong> Colombia, Ethiopia</li><li>Process: Washed</li><li>Roast: Dark</li><li>Tasting notes: Dark chocolate, molasses</li></ul>",
        tags: "Blend, Dark Roast",
        images: [{ src: "https://cdn.shopify.com/monarch-big.jpg" }],
        variants: [{ price: "21.00" }],
      },
    });
    const p = parseProductPage("https://onyxcoffeelab.com/products/monarch", html, shopify);
    expect(p).toMatchObject({
      name: "Monarch",
      maker: "Onyx Coffee Lab",
      image: "https://cdn.shopify.com/monarch-big.jpg",
      price: "$21.00",
      where: "Onyx Coffee Lab",
      kind: "coffee",
      sellerNotes: "Dark chocolate, molasses",
      about: "Our darkest blend, rich & sweet.",
    });
    expect(p.fields).toEqual({ origin: "Colombia, Ethiopia", process: "Washed", roast: "Dark" });
  });

  it("reads schema.org Product JSON-LD on a wine shop", () => {
    const html = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"Shop"},
      {"@type":"Product","name":"Domaine Vacheron Sancerre 2023","brand":{"@type":"Brand","name":"Domaine Vacheron"},
       "image":["/img/sancerre.jpg"],"description":"A crisp white wine from the Loire.\\nVarietal: Sauvignon Blanc\\nRegion: Loire Valley",
       "countryOfOrigin":"France","offers":{"@type":"Offer","price":"34.99","priceCurrency":"USD"},
       "additionalProperty":[{"@type":"PropertyValue","name":"Alcohol","value":"13%"}]}]}</script>`;
    const p = parseProductPage("https://www.wine.test/p/123", html);
    expect(p).toMatchObject({ name: "Domaine Vacheron Sancerre 2023", maker: "Domaine Vacheron", image: "https://www.wine.test/img/sancerre.jpg", price: "$34.99", where: "wine.test", kind: "wine" });
    expect(p.fields).toMatchObject({ grape: "Sauvignon Blanc", region: "Loire Valley", vintage: "2023", style: "White", abv: "13%", origin: "France" });
  });

  it("falls back to Open Graph tags and plain words", () => {
    const html = `<meta content="Ethiopia Guji natural, light roast coffee with blueberry notes" property="og:description">
      <meta property="og:title" content="Guji Natural | Little Roaster"><meta property="og:site_name" content="Little Roaster">
      <meta property="product:price:amount" content="18"><meta property="product:price:currency" content="EUR">`;
    const p = parseProductPage("https://little.test/guji", html);
    expect(p).toMatchObject({ name: "Guji Natural", where: "Little Roaster", price: "€18.00", kind: "coffee" });
    expect(p.fields).toMatchObject({ process: "Natural", roast: "Light" });
  });

  it("several sizes give the everyday one; a coffee's variety isn't a grape; a wine site means wine", () => {
    const shopify = JSON.stringify({
      product: { title: "Black Cat", vendor: "Intelligentsia", body_html: "<p>Variety: Catuai</p>", variants: [{ price: "6.00", title: "2oz" }, { price: "21.50", title: "10oz" }, { price: "122.00", title: "5lbs" }, { price: "864.00", title: "5lbs Case Pack (8)" }] },
    });
    const p = parseProductPage("https://www.intelligentsia.test/products/black-cat", "<html>coffee roasters</html>", shopify);
    expect(p.price).toBe("$21.50 (10oz)");
    expect(p.fields).toEqual({ variety: "Catuai" });
    const w = parseProductPage("https://www.vivino.test/w/1", `<meta property="og:title" content="Tribu Viognier"><meta property="og:description" content="Color: Bright yellow. Aroma: peach">`);
    expect(w.kind).toBe("wine");
    expect(w.fields.style).toBeUndefined();
  });

  it("turns HTML into lines and finds labelled pairs", () => {
    expect(htmlToLines("<p>A&nbsp;b</p><table><tr><th>Process</th><td>Honey</td></tr></table>")).toEqual(["A b", "Process: Honey"]);
    expect(labeledFields(["Origin: Kenya | Process: Washed", "Nothing here", "Roast Level - Medium"])).toEqual({ origin: "Kenya", process: "Washed" });
  });
});
