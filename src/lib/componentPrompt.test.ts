import { describe, it, expect } from "vitest";
import { componentPromptSystem } from "./componentPrompt";
import { formatDateOnly, logActivityDate } from "./dateOnly";

const reg = { hvac: { enabled: true }, plumbing: { enabled: true }, interior: { enabled: true } };

describe("componentPromptSystem", () => {
  it("names the matching system", () => {
    expect(componentPromptSystem("plumbing", "repair", "120", reg)).toBe("Plumbing");
  });
  it("never prompts for interior", () => {
    expect(componentPromptSystem("interior", "capital_improvement", "1", reg)).toBeNull();
  });
  it("skips systems not in the registry", () => {
    expect(componentPromptSystem("roofing", "capital_improvement", "500", reg)).toBeNull();
  });
  it("skips repairs with no cost", () => {
    expect(componentPromptSystem("hvac", "repair", "", reg)).toBeNull();
  });
});

describe("dates", () => {
  it("does not shift date-only strings a day early", () => {
    expect(formatDateOnly("2024-12-31")).toBe("Dec 31, 2024");
  });
  it("uses completed date for completed work", () => {
    expect(logActivityDate({ status: "completed", completed_date: "2026-06-10", scheduled_date: "2026-06-01" })).toBe("2026-06-10");
    expect(logActivityDate({ status: "pending", completed_date: null, scheduled_date: "2026-07-01" })).toBe("2026-07-01");
  });
});
