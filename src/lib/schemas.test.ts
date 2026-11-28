import { describe, it, expect } from "vitest";
import { propertySchema } from "./schemas";

describe("propertySchema numeric fields", () => {
  it("accepts sqft as a number or a typed string", () => {
    expect(propertySchema.safeParse({ name: "H", address: "1 St", sqft: 4200 }).success).toBe(true);
    expect(propertySchema.safeParse({ name: "H", address: "1 St", sqft: "4200" }).success).toBe(true);
  });
  it("still rejects out-of-range sqft", () => {
    expect(propertySchema.safeParse({ name: "H", address: "1 St", sqft: 0 }).success).toBe(false);
  });
});
