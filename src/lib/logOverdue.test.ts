import { describe, it, expect } from "vitest";
import { isLogOverdue, todayEastern } from "./logOverdue";

describe("todayEastern", () => {
  it("is still the previous day in US Eastern when UTC has rolled over", () => {
    // 02:00 UTC on Dec 16 is 9pm on Dec 15 in New York
    expect(todayEastern(new Date("2026-12-16T02:00:00Z"))).toBe("2026-12-15");
  });
});

describe("isLogOverdue", () => {
  const today = "2026-12-15";
  it("is overdue when not completed and scheduled before today", () => {
    expect(isLogOverdue({ status: "pending", scheduled_date: "2026-12-14" }, today)).toBe(true);
    expect(isLogOverdue({ status: "in_progress", scheduled_date: "2026-11-20" }, today)).toBe(true);
  });
  it("is not overdue when scheduled today or later", () => {
    expect(isLogOverdue({ status: "pending", scheduled_date: "2026-12-15" }, today)).toBe(false);
    expect(isLogOverdue({ status: "pending", scheduled_date: "2027-01-10" }, today)).toBe(false);
  });
  it("is not overdue when completed or undated", () => {
    expect(isLogOverdue({ status: "completed", scheduled_date: "2026-12-01" }, today)).toBe(false);
    expect(isLogOverdue({ status: "pending", scheduled_date: null }, today)).toBe(false);
  });
});
