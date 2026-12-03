import { describe, it, expect } from "vitest";
import { isExcludedCategory, isAllowedUnattachedCategory, selectBuyerFiles, numberRegister, defaultBuyerInclude, isAllowedContact } from "./buyerSafe";

describe("document category filter", () => {
  it("excludes private categories", () => {
    for (const c of ["deed_title", "appraisal", "mortgage_statement", "insurance_policy", "tax_records", "purchase_price"]) expect(isExcludedCategory(c)).toBe(true);
    expect(isExcludedCategory("maintenance_receipt")).toBe(false);
  });
  it("allows only listed categories when not attached to an entry", () => {
    expect(isAllowedUnattachedCategory("permit")).toBe(true);
    expect(isAllowedUnattachedCategory("home_inspection")).toBe(false);
    expect(isAllowedUnattachedCategory("other")).toBe(false);
    expect(isAllowedUnattachedCategory("deed_title")).toBe(false);
  });
});

describe("inspection reports", () => {
  it("are excluded categories", () => {
    expect(isExcludedCategory("home_inspection")).toBe(true);
  });
  it("never reach PDF receipts or the zip, even attached to an included entry", () => {
    const r = selectBuyerFiles([
      { file_path: "insp.pdf", category: "home_inspection", maintenance_log_id: "L1" },
      { file_path: "insp2.pdf", category: "home_inspection" },
    ], [{ id: "L1" }], new Set(["L1"]));
    expect([...r.receipts, ...r.unattached]).toHaveLength(0);
  });
});

describe("selectBuyerFiles", () => {
  const logs = [{ id: "L1" }, { id: "L2" }];
  it("never lets an appraisal or deed through, even attached to an included entry", () => {
    const r = selectBuyerFiles([
      { file_path: "a.pdf", category: "appraisal", maintenance_log_id: "L1" },
      { file_path: "d.pdf", category: "deed_title", maintenance_log_id: "L1" },
      { file_path: "d2.pdf", category: "deed_title" },
      { file_path: "r.pdf", category: "maintenance_receipt", maintenance_log_id: "L1" },
    ], logs, new Set(["L1", "L2"]));
    const paths = [...r.receipts, ...r.unattached].map((f) => f.path);
    expect(paths).toEqual(["r.pdf"]);
  });
  it("skips files of entries left out and shares one file across two entries", () => {
    const r = selectBuyerFiles([
      { file_path: "x.pdf", category: "receipt", maintenance_log_id: "L1" },
      { file_path: "x.pdf", category: "receipt", maintenance_log_id: "L2" },
      { file_path: "y.pdf", category: "receipt", maintenance_log_id: "L2" },
    ], logs, new Set(["L1", "L2"]));
    expect(r.receipts.find((f) => f.path === "x.pdf")!.logIds).toEqual(["L1", "L2"]);
    expect(selectBuyerFiles([{ file_path: "y.pdf", category: "receipt", maintenance_log_id: "L2" }], logs, new Set(["L1"])).receipts).toHaveLength(0);
  });
});

describe("register numbering and defaults", () => {
  it("numbers by date oldest first", () => {
    const r = numberRegister([{ id: "b", completed_date: "2025-03-01" }, { id: "a", completed_date: "2024-01-01" }]);
    expect(r.map((x) => [x.log.id, x.num])).toEqual([["a", "#01"], ["b", "#02"]]);
  });
  it("includes completed non-routine work by default", () => {
    expect(defaultBuyerInclude("completed", "improvement")).toBe(true);
    expect(defaultBuyerInclude("completed", "routine")).toBe(false);
    expect(defaultBuyerInclude("pending", "improvement")).toBe(false);
  });
  it("leaves out realtor, insurance and archived contacts", () => {
    expect(isAllowedContact({ role: "realtor" })).toBe(false);
    expect(isAllowedContact({ role: "insurance" })).toBe(false);
    expect(isAllowedContact({ role: "plumber", is_archived: true })).toBe(false);
    expect(isAllowedContact({ role: "plumber" })).toBe(true);
  });
});
