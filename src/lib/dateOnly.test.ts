process.env.TZ = "America/New_York";

import { describe, it, expect } from "vitest";
import { formatDateOnly, parseDateOnly } from "./dateOnly";

describe("date-only columns in a US time zone", () => {
  it("runs in Eastern time", () => {
    expect(new Date("2001-03-01").getDate()).toBe(28); // the bug: UTC midnight is Feb 28 locally
  });
  it("shows the 1st of a month in that month", () => {
    expect(formatDateOnly("2001-03-01", "MMM yyyy")).toBe("Mar 2001");
  });
  it("shows the stored day", () => {
    expect(formatDateOnly("2022-07-12", "MMM d, yyyy")).toBe("Jul 12, 2022");
  });
  it("keeps Jan 1 in its own year", () => {
    expect(parseDateOnly("2023-01-01").getFullYear()).toBe(2023);
  });
});
