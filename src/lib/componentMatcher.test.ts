import { describe, it, expect } from "vitest";
import { matchLogToComponent } from "./componentMatcher";

const match = (title: string, description = "", category = "other") =>
  matchLogToComponent(title, description, category, []);

describe("matchLogToComponent whole-word matching", () => {
  it("does not offer HVAC for the Arhaus chandelier", () => {
    const r = match("Arhaus - Leyland 56-Light Round Chandelier, Bronze");
    expect(r.componentType).not.toBe("HVAC System");
    expect(r.componentType).toBeNull();
    expect(r.confidence).toBe(0);
  });

  it("matches Replace kitchen faucet to Plumbing, not HVAC", () => {
    expect(match("Replace kitchen faucet").componentType).toBe("Plumbing");
  });

  it("matches AC service to HVAC System", () => {
    expect(match("AC service").componentType).toBe("HVAC System");
  });

  it("matches A/C tune-up to HVAC System", () => {
    expect(match("A/C tune-up").componentType).toBe("HVAC System");
  });

  it("matches A.C. repair to HVAC System", () => {
    expect(match("A.C. repair").componentType).toBe("HVAC System");
  });

  it("matches heat pump install to HVAC System", () => {
    expect(match("heat pump install").componentType).toBe("HVAC System");
  });

  it("does not match outdoor lighting to Doors", () => {
    expect(match("outdoor lighting").componentType).not.toBe("Doors");
  });

  it("does not match stainless sink to Exterior Paint", () => {
    expect(match("stainless sink").componentType).not.toBe("Exterior Paint");
  });

  it("matches new garage door to Doors", () => {
    expect(match("new garage door").componentType).toBe("Doors");
  });

  it("does not match utilities to Flooring or panel to Windows", () => {
    expect(match("utilities setup").componentType).not.toBe("Flooring");
    expect(match("panel upgrade").componentType).toBe("Electrical");
  });

  it("accepts plural endings", () => {
    expect(match("Clean gutters").componentType).toBe("Roof");
    expect(match("Replace two windows").componentType).toBe("Windows");
    expect(match("new pipes under sink").componentType).toBe("Plumbing");
  });

  it("still has no HVAC match for the chandelier or Replace surface sealant", () => {
    expect(match("Arhaus - Leyland 56-Light Round Chandelier, Bronze").componentType).toBeNull();
    const sealant = match("Replace surface sealant");
    expect(sealant.componentType).not.toBe("HVAC System");
    expect(sealant.componentType).toBeNull();
  });

  it("matches an existing component's name only as a whole word", () => {
    const comps = [{ id: "c1", name: "Deck", category: "exterior", item_type: "home_component" }];
    expect(matchLogToComponent("Decking order", "", "other", comps).componentId).toBeNull();
    expect(matchLogToComponent("Stained the deck", "", "other", comps).componentId).toBe("c1");
  });
});
