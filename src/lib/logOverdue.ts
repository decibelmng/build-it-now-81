// One overdue rule for maintenance entries, shared by the Log and the Overview.

/** Today as a date-only string ("YYYY-MM-DD") in US Eastern time. */
export function todayEastern(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
}

/** Overdue = not completed, has a scheduled date, and that date is before today (US Eastern). */
export function isLogOverdue(
  log: { status?: string | null; scheduled_date?: string | null },
  today: string = todayEastern()
): boolean {
  return log.status !== "completed" && !!log.scheduled_date && log.scheduled_date.slice(0, 10) < today;
}
