import { format } from "date-fns";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse a date-only string ("YYYY-MM-DD") as a local date; other strings fall back to Date parsing. */
export function parseDateOnly(value: string): Date {
  const m = DATE_ONLY.exec(value);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(value);
}

/** Format a date-only column for display without the UTC one-day shift. */
export function formatDateOnly(value: string | null | undefined, pattern = "MMM d, yyyy"): string {
  if (!value) return "";
  const d = parseDateOnly(value);
  return isNaN(d.getTime()) ? "" : format(d, pattern);
}

/** Date a log entry happened: completed_date when completed, otherwise scheduled_date. */
export function logActivityDate(log: { status?: string | null; completed_date?: string | null; scheduled_date?: string | null }): string | null {
  return log.status === "completed" ? log.completed_date || log.scheduled_date || null : log.scheduled_date || null;
}

/** Local today as "YYYY-MM-DD". */
export function todayDateOnly(): string {
  return format(new Date(), "yyyy-MM-dd");
}
