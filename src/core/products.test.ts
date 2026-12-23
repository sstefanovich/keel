import { describe, expect, it } from "vitest";
import { guessKind, nameWithoutBrand, parseProduct } from "./products";

describe("product lookup", () => {
  it("reads Open Food Facts", () => {
    const body = JSON.stringify({
      status: 1,
      product: {
        product_name: "Onyx Coffee Lab Monarch",
        brands: "Onyx Coffee Lab, Onyx",
        categories: "Beverages, Coffees, Coffee beans",
        image_front_url: "https://images.openfoodfacts.org/x.jpg",
        origins: "Colombia",
        quantity: "340 g",
      },
    });
    const p = parseProduct("0123", "openfoodfacts", body)!;
    expect(p).toMatchObject({ name: "Onyx Coffee Lab Monarch", brand: "Onyx Coffee Lab", origin: "Colombia", quantity: "340 g", kind: "coffee" });
    expect(nameWithoutBrand(p)).toBe("Monarch");
  });

  it("reads UPCitemdb", () => {
    const body = JSON.stringify({
      items: [{ title: "Meiomi Pinot Noir 750ml", brand: "Meiomi", category: "Food, Beverages & Tobacco > Beverages > Alcoholic Beverages > Wine", images: ["http://a/x.jpg", "https://b/y.jpg"] }],
    });
    expect(parseProduct("1", "upcitemdb", body)).toMatchObject({ name: "Meiomi Pinot Noir 750ml", brand: "Meiomi", image: "https://b/y.jpg", kind: "wine" });
  });

  it("nothing useful is nothing", () => {
    expect(parseProduct("1", "openfoodfacts", '{"status":1,"product":{}}')).toBeUndefined();
    expect(parseProduct("1", "upcitemdb", "not json")).toBeUndefined();
  });

  it("guesses what it is", () => {
    expect(guessKind("Spices, Ground paprika")).toBe("spice");
    expect(guessKind("Green teas")).toBe("tea");
    expect(guessKind("Kentucky straight bourbon")).toBe("spirits");
    expect(guessKind("India pale ale IPA")).toBe("beer");
    expect(guessKind("Crackers")).toBe("other");
  });
});
