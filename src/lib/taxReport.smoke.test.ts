import { it, expect, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => {
  const q: any = new Proxy({}, { get: (_t, k) => k === "then" ? (r: any) => r({ data: [], error: null }) : () => q });
  return { supabase: { from: () => q } };
});
import { generateTaxReport } from "./taxReport";
it("builds a multi-page tax report", async () => {
  const r = await generateTaxReport({
    property: { id: "x", name: "Home", address: "1 Main", residency_type: "renting_out", purchase_price: 500000, purchase_date: "2020-01-01", sale_date: "2024-06-01", sale_price: 800000, sqft: 2000, home_office_sqft: 200, slug: "home" },
    taxYear: 2024, grid: { cols: [{ provider_name: "Duke", service_type: "electric", group: "utilities", monthly: Array(12).fill(100), total: 1200 }], incomeTotal: 24000, incomeByMonth: Array(12).fill(2000) },
    entered: { mortgageInterest: "", realEstateTaxes: "5000", insurance: "", notes: "" }, fromPayments: { propertyTax: 4000, insurance: 1200 },
    officePct: 10, deductibleGroups: new Set(["utilities"]), colors: { primary: [36,45,65], accent: [245,158,11], muted: [235,233,225] },
  });
  expect(r.blob.size).toBeGreaterThan(5000);
});
