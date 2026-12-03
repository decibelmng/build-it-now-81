/**
 * Buyer-safe rules shared by the Buyer Packet PDF and the buyer zip.
 * Pure functions only, so every rule is unit-tested.
 */
import { extractStoragePath } from "@/lib/storageUrls";

export const EXCLUDED_DOC_CATEGORIES = new Set([
  "deed_title", "deed", "closing_documents", "appraisal", "tax_records", "tax_assessment", "mortgage_lien", "mortgage",
  "mortgage_statement", "property_tax_bill", "utility_bill", "insurance_policy", "supplemental_insurance", "insurance_claim",
  "insurance", "purchase_price", "home_inspection", "inspection", "pest_inspection", "well_septic_inspection",
  "pool_inspection", "code_compliance", "survey_plat",
]);

export const ALLOWED_UNATTACHED_CATEGORIES = new Set([
  "permits", "permit", "warranty", "warranty_card", "home_warranty", "appliance_manual", "system_manual", "manual",
  "architectural_plans", "renovation_plans", "as_built_drawings", "landscaping_plans",
  "improvement_receipt", "contractor_invoice", "maintenance_receipt", "receipt", "invoice",
]);

export const EXCLUDED_CONTACT_ROLES = new Set(["realtor", "insurance"]);

const norm = (c: string | null | undefined) => String(c || "").trim().toLowerCase();

export const isExcludedCategory = (c: string | null | undefined) => EXCLUDED_DOC_CATEGORIES.has(norm(c));
export const isAllowedUnattachedCategory = (c: string | null | undefined) =>
  !isExcludedCategory(c) && ALLOWED_UNATTACHED_CATEGORIES.has(norm(c));

/** Default when include_in_buyer_packet is null: completed and not routine. */
export function defaultBuyerInclude(status: string | null | undefined, scope: string | null | undefined): boolean {
  return status === "completed" && scope !== "routine";
}

export function isIncludedByDefault(log: { status?: string | null; scope?: string | null; include_in_buyer_packet?: boolean | null }) {
  if (log.status !== "completed") return false;
  return log.include_in_buyer_packet ?? defaultBuyerInclude(log.status, log.scope);
}

export function isAllowedContact(c: { role?: string | null; is_archived?: boolean | null } | null | undefined): boolean {
  return !!c && !c.is_archived && !EXCLUDED_CONTACT_ROLES.has(norm(c.role));
}

export type BuyerDoc = {
  id?: string; title?: string | null; name?: string | null; file_name?: string | null; file_path: string; file_type?: string | null;
  category?: string | null; maintenance_log_id?: string | null; contractor_submission_id?: string | null; home_item_id?: string | null;
};
export type BuyerFile = { bucket: string; path: string; name: string; logIds: string[] };

export function bucketFor(doc: BuyerDoc) {
  if (doc.maintenance_log_id) return "maintenance-photos";
  if (doc.contractor_submission_id) return "contractor-uploads";
  if (doc.home_item_id) return "home-item-attachments";
  return "property-documents";
}

export const FILE_BUCKETS = ["maintenance-photos", "property-documents", "home-item-attachments", "contractor-uploads"];

/**
 * The only way documents reach a buyer export.
 * receipts: files attached to included entries (deduped by bucket|path; one file can serve several entries).
 * unattached: documents not tied to an entry, only in allowed categories.
 */
export function selectBuyerFiles(
  docs: BuyerDoc[],
  logs: { id: string; image_url?: string | null; title?: string | null }[],
  includedLogIds: Set<string>,
): { receipts: BuyerFile[]; unattached: (BuyerFile & { category: string })[] } {
  const map = new Map<string, BuyerFile>();
  const add = (bucket: string, path: string, name: string, logId: string) => {
    const key = `${bucket}|${path}`;
    const ex = map.get(key);
    if (ex) { if (!ex.logIds.includes(logId)) ex.logIds.push(logId); return; }
    map.set(key, { bucket, path, name, logIds: [logId] });
  };
  for (const l of logs) {
    if (!includedLogIds.has(l.id)) continue;
    for (const d of docs) {
      if (d.maintenance_log_id !== l.id || !d.file_path || isExcludedCategory(d.category)) continue;
      add(bucketFor(d), d.file_path, d.file_name || d.title || d.name || "file", l.id);
    }
    if (l.image_url) {
      const path = extractStoragePath(l.image_url, "maintenance-photos");
      if (path) add("maintenance-photos", path, path.split("/").pop() || "photo.jpg", l.id);
    }
  }
  const unattached = docs
    .filter((d) => !d.maintenance_log_id && d.file_path && isAllowedUnattachedCategory(d.category))
    .map((d) => ({ bucket: bucketFor(d), path: d.file_path, name: d.file_name || d.title || d.name || "file", logIds: [], category: norm(d.category) }));
  return { receipts: [...map.values()], unattached };
}

export const entryDate = (l: { completed_date?: string | null; scheduled_date?: string | null }) => l.completed_date || l.scheduled_date || "";

/** Number included entries #01, #02… by date (oldest first). Same numbers in PDF, zip names and CSV. */
export function numberRegister<T extends { id: string; completed_date?: string | null; scheduled_date?: string | null; title?: string | null }>(logs: T[]) {
  return [...logs]
    .sort((a, b) => entryDate(a).localeCompare(entryDate(b)) || String(a.title || "").localeCompare(String(b.title || "")) || a.id.localeCompare(b.id))
    .map((log, i) => ({ log, n: i + 1, num: `#${String(i + 1).padStart(2, "0")}` }));
}

export function buyerArea(category: string | null | undefined): string {
  const c = norm(category);
  if (["kitchen", "appliances", "appliance"].includes(c)) return "Kitchen & appliances";
  if (["bathrooms", "bathroom"].includes(c)) return "Bathrooms";
  if (["roofing", "roof", "exterior", "outdoor", "landscaping"].includes(c)) return "Roof & exterior";
  if (["hvac", "plumbing", "electrical"].includes(c)) return "Systems";
  if (["interior", "general", ""].includes(c)) return "Interior";
  if (c === "specialty") return "Specialty";
  return c.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/** Keep text printable by the standard PDF fonts (drops emoji and other unsupported characters). */
export const pdfSafe = (s: unknown) =>
  String(s ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF]/g, "");
