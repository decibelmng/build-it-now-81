import { describe, it, expect } from "vitest";
import { isWarrantyActive, mergeDuplicateWork, dedupeDocuments } from "./saleReport";

describe("isWarrantyActive", () => {
  const today = new Date("2026-11-28T12:00:00");
  it("is active when expiry is in the future", () => expect(isWarrantyActive("2027-01-01", today)).toBe(true));
  it("is active on the expiry day itself", () => expect(isWarrantyActive("2026-11-28", today)).toBe(true));
  it("is expired when the date has passed", () => expect(isWarrantyActive("2026-11-27", today)).toBe(false));
  it("is not active without a date", () => expect(isWarrantyActive(null, today)).toBe(false));
});

describe("mergeDuplicateWork", () => {
  it("combines same date + same title into one line", () => {
    const r = mergeDuplicateWork([
      { title: "Upstairs AC not working", completed_date: "2025-06-01", cost: 100 },
      { title: "upstairs ac not working ", completed_date: "2025-06-01", cost: 50 },
      { title: "Upstairs AC not working", completed_date: "2025-07-01", cost: 10 },
    ]);
    expect(r).toHaveLength(2);
    expect(r[0].cost).toBe(150);
  });
});

describe("dedupeDocuments", () => {
  it("keeps one row per title + type", () => {
    const r = dedupeDocuments([
      { title: "Water heater receipt", category: "receipt" },
      { title: "water heater receipt ", category: "receipt" },
      { title: "Water heater receipt", category: "warranty" },
    ]);
    expect(r).toHaveLength(2);
  });
});
