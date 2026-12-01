/** Pure tax helpers for the Annual Tax Report. Informational only, not tax advice. */

export const RESIDENTIAL_RECOVERY_YEARS = 27.5;
export const EXCLUSION_SINGLE = 250_000;
export const EXCLUSION_JOINT = 500_000;

const n = (v: unknown) => (v == null || v === "" || Number.isNaN(Number(v)) ? 0 : Number(v));

/** Purchase price + purchase closing costs + capital improvements completed on or before `asOf`. */
export function computeCostBasis(
  purchasePrice: unknown,
  closingCosts: unknown,
  improvements: { cost?: unknown; completed_date?: string | null }[],
  asOf?: string,
) {
  const imp = improvements
    .filter((i) => !asOf || !i.completed_date || i.completed_date <= asOf)
    .reduce((s, i) => s + n(i.cost), 0);
  const purchase = n(purchasePrice) + n(closingCosts);
  return { purchase, improvements: imp, total: purchase + imp };
}

/** Whole years between two ISO dates. */
export function yearsBetween(from?: string | null, to?: string | null) {
  if (!from || !to) return null;
  const a = new Date(from + "T00:00:00"), b = new Date(to + "T00:00:00");
  let y = b.getFullYear() - a.getFullYear();
  if (b.getMonth() < a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() < a.getDate())) y--;
  return y;
}

/** Sale gain estimate with the Section 121 two-of-five-years ownership check. */
export function computeSaleSummary(p: {
  salePrice: unknown; saleClosingCosts: unknown; commissions: unknown;
  adjustedBasis: number; purchaseDate?: string | null; saleDate?: string | null; primaryResidence: boolean;
}) {
  const sellingCosts = n(p.saleClosingCosts) + n(p.commissions);
  const amountRealized = n(p.salePrice) - sellingCosts;
  const gain = amountRealized - p.adjustedBasis;
  const yearsOwned = yearsBetween(p.purchaseDate, p.saleDate);
  const meetsTest = p.primaryResidence && yearsOwned != null && yearsOwned >= 2;
  const taxable = (cap: number) => Math.max(0, gain - (meetsTest ? cap : 0));
  return {
    sellingCosts, amountRealized, gain, yearsOwned, meetsTest,
    taxableSingle: taxable(EXCLUSION_SINGLE), taxableJoint: taxable(EXCLUSION_JOINT),
  };
}

/**
 * Straight-line residential rental depreciation for one tax year, mid-month convention.
 * `landShare` is the part of the basis that is land (not depreciable).
 */
export function estimateDepreciation(basis: number, placedInService: string | null | undefined, taxYear: number, landShare = 0.2) {
  if (!placedInService || basis <= 0) return 0;
  const d = new Date(placedInService + "T00:00:00");
  const startYear = d.getFullYear();
  if (taxYear < startYear) return 0;
  const annual = (basis * (1 - landShare)) / RESIDENTIAL_RECOVERY_YEARS;
  if (taxYear === startYear) return (annual * (12 - d.getMonth() - 0.5)) / 12;
  return annual;
}

/** Compare a number the owner typed with the total of logged payments. */
export function reconcile(entered: unknown, fromPayments: number) {
  const e = entered == null || entered === "" ? null : n(entered);
  if (e == null) return { value: fromPayments, source: fromPayments > 0 ? "logged payments" : "not entered", mismatch: false };
  const mismatch = fromPayments > 0 && Math.abs(e - fromPayments) > 1;
  return { value: e, source: "entered", mismatch };
}
