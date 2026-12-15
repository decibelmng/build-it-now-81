import { describe, it, expect } from "vitest";
import { contactPrimary, contactSecondary, contactLabel, compareContacts, hasContactName } from "./contactDisplay";

describe("contactDisplay", () => {
  it("leads with the business name", () => {
    expect(contactPrimary({ company: " ABC Plumbing ", name: "John Smith" })).toBe("ABC Plumbing");
    expect(contactPrimary({ company: "  ", name: "John Smith" })).toBe("John Smith");
    expect(contactPrimary({ company: null, name: "" })).toBe("Unnamed contact");
  });
  it("shows the person only when both exist and differ", () => {
    expect(contactSecondary({ company: "ABC Plumbing", name: "John Smith" })).toBe("John Smith");
    expect(contactSecondary({ company: "ABC Plumbing", name: "ABC Plumbing" })).toBeNull();
    expect(contactSecondary({ company: "ABC Plumbing", name: "" })).toBeNull();
    expect(contactSecondary({ company: null, name: "John Smith" })).toBeNull();
  });
  it("builds a single-line label", () => {
    expect(contactLabel({ company: "ABC Plumbing", name: "John Smith" })).toBe("ABC Plumbing · John Smith");
    expect(contactLabel({ company: "ABC Plumbing", name: "" })).toBe("ABC Plumbing");
  });
  it("sorts by the leading name, ignoring case", () => {
    const list = [{ company: "zeta Roofing", name: "Al" }, { company: null, name: "bob" }, { company: "Acme", name: "" }];
    expect(list.sort(compareContacts).map(contactPrimary)).toEqual(["Acme", "bob", "zeta Roofing"]);
  });
  it("needs a business name or a contact person", () => {
    expect(hasContactName({ company: " ", name: "" })).toBe(false);
    expect(hasContactName({ company: "Acme", name: "" })).toBe(true);
    expect(hasContactName({ company: "", name: "John" })).toBe(true);
  });
});
