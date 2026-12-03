import { describe, it, expect } from "vitest";
import { uniquePath, bucketForDocument } from "./homePackage";

describe("uniquePath", () => {
  it("keeps two files with the same name instead of overwriting", () => {
    const used = new Set<string>();
    expect(uniquePath(used, "Documents", "receipt.pdf")).toBe("Documents/receipt.pdf");
    expect(uniquePath(used, "Documents", "receipt.pdf")).toBe("Documents/receipt (2).pdf");
    expect(uniquePath(used, "Documents", "Receipt.pdf")).toBe("Documents/Receipt (3).pdf");
  });
});

describe("bucketForDocument", () => {
  it("uses the work-photo storage for files tied to a log entry", () => {
    expect(bucketForDocument({ file_path: "", maintenance_log_id: "x" })).toBe("maintenance-photos");
    expect(bucketForDocument({ file_path: "" })).toBe("property-documents");
  });
});
