import { describe, it, expect } from "vitest";
import { withLegacyOption, prefillCompletedDate, splitError, recurringDates, sanitizeLast4, businessFundsSubtotal, findDuplicateContact } from "./maintenanceRules";

describe("maintenance rules", () => {
  it("unknown category keeps its value as a legacy option", () => {
    const o = withLegacyOption([{ value: "roofing", label: "Roofing" }], "landscaping");
    expect(o[o.length - 1]).toEqual({ value: "landscaping", label: "(legacy) landscaping" });
  });
  it("completed date pre-fills from scheduled date, else blank", () => {
    expect(prefillCompletedDate("", "2026-02-01")).toBe("2026-02-01");
    expect(prefillCompletedDate("", "")).toBe("");
  });
  it("split lines must add up to the original cost", () => {
    const lines = [
      { title: "Tree removal", cost: "1475", completed_date: "", expense_type: "capital_improvement" as const },
      { title: "Plant health", cost: "990", completed_date: "", expense_type: "repair" as const },
    ];
    expect(splitError(lines, 2465)).toBeNull();
    expect(splitError(lines, 2500)).not.toBeNull();
  });
  it("monthly series from 2026-04-07 to 2026-12-03 makes 8 entries", () => {
    const d = recurringDates("2026-04-07", "monthly", "2026-12-03");
    expect(d.length).toBe(8);
    expect(d[7]).toBe("2026-11-07");
  });
  it("stores only the last 4 digits", () => {
    expect(sanitizeLast4("4111 1111 1111 1234")).toBe("1234");
    expect(sanitizeLast4("12")).toBeNull();
  });
  it("business subtotal counts business and mixed only", () => {
    expect(businessFundsSubtotal([{ paid_with: "business", cost: 100 }, { paid_with: "mixed", cost: 50 }, { paid_with: "personal", cost: 999 }])).toBe(150);
  });
  it("duplicate contact matched by name, phone digits or email", () => {
    const ex = [{ id: "1", name: "Mark", phone: "(919) 692-1222", email: null }];
    expect(findDuplicateContact({ name: "x", phone: "919-692-1222" }, ex)?.id).toBe("1");
    expect(findDuplicateContact({ name: "MARK" }, ex)?.id).toBe("1");
    expect(findDuplicateContact({ name: "Other", phone: "555" }, ex)).toBeNull();
  });
});
