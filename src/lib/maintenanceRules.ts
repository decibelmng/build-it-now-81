// Pure rules for maintenance entries (selects, split, recurring, paid-with, duplicates).

export type Option = { value: string; label: string };

/** Never let a select fall back to its first option: unknown stored values show as "(legacy) <value>". */
export function withLegacyOption(options: Option[], value: string | null | undefined): Option[] {
  if (!value || options.some((o) => o.value === value)) return options;
  return [...options, { value, label: `(legacy) ${value}` }];
}

/** Completion date pre-fill: scheduled date if any, otherwise blank (never created_at / today). */
export function prefillCompletedDate(current: string | null | undefined, scheduled: string | null | undefined): string {
  return current || scheduled || "";
}

export type SplitLine = { title: string; cost: string; completed_date: string; expense_type: "capital_improvement" | "repair" };

export function splitError(lines: SplitLine[], originalCost: number): string | null {
  if (lines.length < 2) return "Add at least 2 lines.";
  if (lines.some((l) => !l.title.trim())) return "Every line needs a title.";
  if (lines.some((l) => l.cost === "" || isNaN(Number(l.cost)) || Number(l.cost) < 0)) return "Every line needs a cost.";
  const sum = Math.round(lines.reduce((s, l) => s + Number(l.cost), 0) * 100);
  const orig = Math.round((originalCost || 0) * 100);
  if (sum !== orig) return `Lines add up to $${(sum / 100).toFixed(2)}; they must equal $${(orig / 100).toFixed(2)}.`;
  return null;
}

export type Frequency = "monthly" | "quarterly" | "yearly";

/** Dates of each period from start through min(today, end). Mirrors generate_recurring_entries. */
export function recurringDates(start: string, frequency: Frequency, today: string, end?: string | null): string[] {
  const step = frequency === "monthly" ? 1 : frequency === "quarterly" ? 3 : 12;
  const stop = end && end < today ? end : today;
  const [y, m, d] = start.split("-").map(Number);
  const out: string[] = [];
  for (let k = 0; k < 600; k++) {
    const total = m - 1 + step * k;
    const yy = y + Math.floor(total / 12);
    const mm = (total % 12) + 1;
    const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    const iso = `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
    if (iso > stop) break;
    out.push(iso);
  }
  return out;
}

export const PAID_WITH: Option[] = [
  { value: "unknown", label: "Unknown" },
  { value: "personal", label: "Personal" },
  { value: "business", label: "Business" },
  { value: "mixed", label: "Mixed" },
];

/** Keep only the last 4 digits of whatever the user typed. */
export function sanitizeLast4(input: string): string | null {
  const digits = (input || "").replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

export const isBusinessFunded = (paidWith: string | null | undefined) => paidWith === "business" || paidWith === "mixed";

export function businessFundsSubtotal(logs: { paid_with?: string | null; cost?: number | string | null }[]): number {
  return logs.filter((l) => isBusinessFunded(l.paid_with)).reduce((s, l) => s + Number(l.cost || 0), 0);
}

export type ContactLike = { id: string; name: string; company?: string | null; phone?: string | null; email?: string | null };

export function findDuplicateContact(candidate: Omit<ContactLike, "id">, existing: ContactLike[], ignoreId?: string): ContactLike | null {
  const name = candidate.name.trim().toLowerCase();
  const phone = (candidate.phone || "").replace(/\D/g, "");
  const email = (candidate.email || "").trim().toLowerCase();
  return existing.find((c) => {
    if (c.id === ignoreId) return false;
    if (name && c.name.trim().toLowerCase() === name) return true;
    if (phone.length >= 7 && (c.phone || "").replace(/\D/g, "") === phone) return true;
    if (email && (c.email || "").trim().toLowerCase() === email) return true;
    return false;
  }) ?? null;
}
