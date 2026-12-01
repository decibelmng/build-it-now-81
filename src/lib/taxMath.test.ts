import { describe, it, expect } from "vitest";
import { computeCostBasis, computeSaleSummary, estimateDepreciation, reconcile } from "./taxMath";

describe("taxMath", () => {
  it("cost basis is purchase + closing + improvements up to the date", () => {
    const r = computeCostBasis(500000, 10000, [{ cost: 20000, completed_date: "2020-05-01" }, { cost: 5000, completed_date: "2025-01-01" }], "2024-12-31");
    expect(r.total).toBe(530000);
  });
  it("sale exclusion applies only after 2+ years as primary home", () => {
    const base = { salePrice: 1_000_000, saleClosingCosts: 10_000, commissions: 50_000, adjustedBasis: 540_000, purchaseDate: "2020-01-01", saleDate: "2026-03-01" };
    const s = computeSaleSummary({ ...base, primaryResidence: true });
    expect(s.gain).toBe(400_000);
    expect(s.taxableSingle).toBe(150_000);
    expect(s.taxableJoint).toBe(0);
    expect(computeSaleSummary({ ...base, saleDate: "2021-06-01", primaryResidence: true }).taxableJoint).toBe(400_000);
  });
  it("depreciation uses 27.5 years, land excluded, mid-month first year", () => {
    expect(estimateDepreciation(275000, "2020-01-15", 2024, 0)).toBe(10000);
    expect(estimateDepreciation(275000, "2024-01-15", 2024, 0)).toBeCloseTo(10000 * 11.5 / 12);
    expect(estimateDepreciation(275000, "2025-01-15", 2024, 0)).toBe(0);
  });
  it("reconcile flags entered values that differ from payments", () => {
    expect(reconcile("5000", 4000).mismatch).toBe(true);
    expect(reconcile("", 4000).value).toBe(4000);
  });
});
