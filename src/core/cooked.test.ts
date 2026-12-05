import { describe, expect, it } from "vitest";
import { agoText, cookedDates, cookedSummary, daysBetween, withCooked, withoutCooked } from "./cooked";

describe("cooked history", () => {
  it("reads a list or a comma string, keeping valid dates once, oldest first", () => {
    expect(cookedDates(["2026-11-20", "2026-11-02", "2026-11-20", "soon", ""])).toEqual(["2026-11-02", "2026-11-20"]);
    expect(cookedDates("2026-12-01, 2026-10-05")).toEqual(["2026-10-05", "2026-12-01"]);
    expect(cookedDates(undefined)).toEqual([]);
    expect(cookedDates(4)).toEqual([]);
  });

  it("adds and removes dates", () => {
    expect(withCooked(["2026-11-20"], "2026-11-02")).toEqual(["2026-11-02", "2026-11-20"]);
    expect(withCooked(["2026-11-20"], "2026-11-20")).toEqual(["2026-11-20"]);
    expect(withoutCooked(["2026-11-02", "2026-11-20"], "2026-11-02")).toEqual(["2026-11-20"]);
  });

  it("says how long ago", () => {
    const today = "2026-12-05";
    expect(daysBetween("2026-11-28", today)).toBe(7);
    expect(agoText(today, today)).toBe("today");
    expect(agoText("2026-12-04", today)).toBe("yesterday");
    expect(agoText("2026-11-30", today)).toBe("5 days ago");
    expect(agoText("2026-11-20", today)).toBe("2 weeks ago");
    expect(agoText("2026-09-01", today)).toBe("3 months ago");
    expect(agoText("2025-10-01", today)).toBe("over a year ago");
    expect(agoText("2023-10-01", today)).toBe("3 years ago");
  });

  it("sums up the history", () => {
    const today = "2026-12-05";
    expect(cookedSummary([], today)).toBe("Not made yet");
    expect(cookedSummary(["2026-12-04"], today)).toBe("Made once · yesterday");
    expect(cookedSummary(["2026-10-01", "2026-11-20"], today)).toBe("Made twice · last made 2 weeks ago");
    expect(cookedSummary(["2026-09-01", "2026-10-01", "2026-12-05"], today)).toBe("Made 3 times · last made today");
  });
});

describe("meal planning helpers", () => {
  it("plans from the coming Monday", async () => {
    const { planWeekStart } = await import("./meals");
    expect(planWeekStart("2026-12-07")).toBe("2026-12-07"); // Monday
    expect(planWeekStart("2026-12-05")).toBe("2026-12-07"); // Saturday
    expect(planWeekStart("2026-12-06")).toBe("2026-12-07"); // Sunday
    expect(planWeekStart("2026-12-08")).toBe("2026-12-14"); // Tuesday
  });

  it("finds links in a list item", async () => {
    const { linkParts, linkTargets } = await import("./meals");
    expect(linkTargets("Mon 7 Dec: [[Chicken Tacos]] and [[Rice|rice]]")).toEqual(["Chicken Tacos", "Rice"]);
    expect(linkParts("Mon: [[Chicken Tacos]]!")).toEqual([{ text: "Mon: " }, { link: "Chicken Tacos", label: "Chicken Tacos" }, { text: "!" }]);
    expect(linkParts("Fri: [[Pie|dessert]]")).toEqual([{ text: "Fri: " }, { link: "Pie", label: "dessert" }]);
    expect(linkParts("takeaway")).toEqual([{ text: "takeaway" }]);
  });
});
