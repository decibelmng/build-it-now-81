import { describe, it, expect, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage: { from: () => ({ download: async () => ({ data: new Blob(["x"]) }) }) } } }));
import { PDFDocument } from "pdf-lib";
import { buildBasisRegister, generateBasisReport, isBasisEntry, selectBasisFiles, splitEntries, type BasisData } from "./basisReport";
import { generateBuyerPacket } from "./buyerPacket";
import { computeCostBasis } from "./taxMath";
import { fixtureContacts, fixtureDocs, fixtureLogs, fixtureProperty } from "@/test/basisFixtures";

const buf = (b: Blob) => new Promise<ArrayBuffer>((r) => { const f = new FileReader(); f.onload = () => r(f.result as ArrayBuffer); f.readAsArrayBuffer(b); });
const data: BasisData = { property: fixtureProperty, logs: fixtureLogs as any, contacts: fixtureContacts, docs: fixtureDocs as any, ownerName: "Owner" };
const AS_OF = "2026-06-01";

describe("basis split", () => {
  it("uses expense_type, falling back to scope when it is null", () => {
    expect(isBasisEntry({ expense_type: "capital_improvement", scope: "routine" })).toBe(true);
    expect(isBasisEntry({ expense_type: "repair", scope: "improvement" })).toBe(false);
    expect(isBasisEntry({ expense_type: null, scope: "improvement" })).toBe(true);
    expect(isBasisEntry({ expense_type: null, scope: "major_repair" })).toBe(true);
    expect(isBasisEntry({ expense_type: null, scope: "routine" })).toBe(false);
  });
  it("puts repairs and routine only in Not in basis", () => {
    const s = splitEntries(fixtureLogs as any, AS_OF);
    expect(s.basis.map((l) => l.id).sort()).toEqual(["a", "b", "d"]);
    expect(s.notInBasis.map((l) => l.id)).toEqual(["c", "e"]);
    expect(s.afterAsOf.map((l) => l.id)).toEqual(["f"]);
  });
});

describe("register", () => {
  it("grand total equals computeCostBasis improvements for the same date", () => {
    const reg = buildBasisRegister(data, AS_OF);
    const basisLogs = fixtureLogs.filter((l) => isBasisEntry(l));
    expect(reg.total).toBe(computeCostBasis(400000, 5000, basisLogs, AS_OF).improvements);
    expect(reg.total).toBe(42000);
  });
  it("embeds a shared receipt once and points both lines to it", () => {
    const reg = buildBasisRegister(data, AS_OF);
    const shared = reg.groups.filter((g) => g.file.path === "u/shared.txt");
    expect(shared).toHaveLength(1);
    expect(shared[0].lines.map((l) => l.log.id).sort()).toEqual(["b", "d"]);
    for (const id of ["b", "d"]) expect(reg.lines.find((l) => l.log.id === id)!.groups).toContain(shared[0]);
  });
  it("never puts appraisals or inspections in an appendix, only in Other documents", () => {
    const f = selectBasisFiles(fixtureDocs as any, fixtureLogs as any, new Set(["a", "b", "d"]));
    const appendix = [...f.receipts, ...f.support].map((x) => x.name);
    for (const n of ["appraisal.txt", "inspection.txt", "kitchen-inspection.txt"]) {
      expect(appendix).not.toContain(n);
      expect(f.other.map((o) => o.name)).toContain(n);
    }
    expect(f.support.map((x) => x.name)).toEqual(["closing.txt"]);
  });
  it("the PDF has one page per receipt and support doc after the front", async () => {
    const r = await generateBasisReport(data);
    const pdf = await PDFDocument.load(await buf(r.blob));
    expect(r.reg.groups).toHaveLength(2);
    expect(pdf.getPageCount()).toBeGreaterThan(3);
    expect(r.filename).toMatch(/^test-home-cost-basis-report-\d{4}-\d{2}-\d{2}\.pdf$/);
  });
});

describe("buyer packet after the shared-engine refactor", () => {
  it("keeps the same register numbers, receipt order and page count", async () => {
    const r = await generateBuyerPacket({ property: fixtureProperty, logs: fixtureLogs as any, contacts: fixtureContacts, items: [], docs: fixtureDocs as any }, new Set(["a", "b", "c", "d"]), { includeCosts: true });
    expect(r.reg.lines.map((l) => `${l.num} ${l.log.id}`)).toEqual(["#01 a", "#02 d", "#03 b", "#04 c"]);
    expect(r.reg.groups.map((g) => g.file.path)).toEqual(["u/roof.txt", "u/shared.txt"]);
    expect((await PDFDocument.load(await buf(r.blob))).getPageCount()).toBe(10);
  });
});
