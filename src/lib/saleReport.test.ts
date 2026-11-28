import { describe, it, expect } from "vitest";
import { isWarrantyActive } from "./saleReport";

describe("isWarrantyActive", () => {
  const today = new Date("2026-11-28T12:00:00");
  it("is active when expiry is in the future", () => expect(isWarrantyActive("2027-01-01", today)).toBe(true));
  it("is active on the expiry day itself", () => expect(isWarrantyActive("2026-11-28", today)).toBe(true));
  it("is expired when the date has passed", () => expect(isWarrantyActive("2026-11-27", today)).toBe(false));
  it("is not active without a date", () => expect(isWarrantyActive(null, today)).toBe(false));
});
