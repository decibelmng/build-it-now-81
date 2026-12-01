import { supabase } from "@/integrations/supabase/client";
import { generateSaleReport } from "@/lib/saleReport";

/** Same bucket rule the document viewer uses. */
export function bucketForDocument(doc: { maintenance_log_id?: string | null; contractor_submission_id?: string | null; home_item_id?: string | null }) {
  if (doc.maintenance_log_id) return "maintenance-photos";
  if (doc.contractor_submission_id) return "contractor-uploads";
  if (doc.home_item_id) return "home-item-attachments";
  return "property-documents";
}

const clean = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 80) || "file";

/** Returns a zip path that is not already used, adding " (2)", " (3)"... before the extension. */
export function uniquePath(used: Set<string>, folder: string, name: string): string {
  const n = clean(name);
  const dot = n.lastIndexOf(".");
  const base = dot > 0 ? n.slice(0, dot) : n;
  const ext = dot > 0 ? n.slice(dot) : "";
  let p = `${folder}/${n}`;
  for (let i = 2; used.has(p.toLowerCase()); i++) p = `${folder}/${base} (${i})${ext}`;
  used.add(p.toLowerCase());
  return p;
}

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** Zip with the buyer report plus every receipt, photo, attachment and a warranty list. */
export async function generateHomePackage(propertyId: string, opts: { includeCosts: boolean; includeRoutine: boolean }) {
  const report = await generateSaleReport(propertyId, opts);
  const [{ data: docs }, { data: logs }, { data: items }, { data: subs }] = await Promise.all([
    supabase.from("documents").select("title, name, file_name, file_path, category, maintenance_log_id, contractor_submission_id, home_item_id").eq("property_id", propertyId),
    supabase.from("maintenance_logs").select("title, image_url, completed_date").eq("property_id", propertyId).not("image_url", "is", null),
    supabase.from("home_items").select("id, name, brand, model, serial_number, install_date, warranty_expiry, item_type, status, home_item_attachments(file_name, file_path)")
      .eq("property_id", propertyId).neq("item_type", "personal_item").eq("is_registry_skeleton", false),
    supabase.from("contractor_submissions").select("contractor_company_name, contractor_phone, service_date, service_description, warranty_info")
      .eq("property_id", propertyId).eq("status", "approved").not("warranty_info", "is", null),
  ]);

  type F = { bucket: string; path: string; folder: string; name: string };
  const files: F[] = [];
  for (const d of docs || []) {
    const cat = String(d.category || "other").replace(/_/g, " ");
    files.push({ bucket: bucketForDocument(d), path: d.file_path, folder: `Documents/${clean(cat)}`, name: d.file_name || d.title || d.name });
  }
  for (const l of logs || []) {
    files.push({ bucket: "maintenance-photos", path: l.image_url!, folder: "Work photos", name: `${l.completed_date || ""} ${l.title}${(l.image_url!.match(/\.[a-z0-9]+$/i) || [""])[0]}` });
  }
  for (const i of items || []) {
    for (const a of (i as any).home_item_attachments || []) {
      files.push({ bucket: "home-item-attachments", path: a.file_path, folder: `Systems and appliances/${clean(i.name)}`, name: a.file_name });
    }
  }

  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  const used = new Set<string>();
  zip.file(report.filename, report.blob);

  const seen = new Set<string>();
  const missing: string[] = [];
  const unique = files.filter((f) => f.path && !seen.has(`${f.bucket}|${f.path}`) && seen.add(`${f.bucket}|${f.path}`));
  for (let i = 0; i < unique.length; i += 6) {
    await Promise.all(unique.slice(i, i + 6).map(async (f) => {
      const { data, error } = await supabase.storage.from(f.bucket).download(f.path);
      if (error || !data) { missing.push(`${f.folder}/${f.name}`); return; }
      zip.file(uniquePath(used, f.folder, f.name), data);
    }));
  }

  const rows = [["Item", "Brand", "Model", "Serial", "Installed", "Warranty ends", "Status"].map(csvCell).join(",")];
  for (const i of items || []) rows.push([i.name, i.brand, i.model, i.serial_number, i.install_date, i.warranty_expiry, i.status].map(csvCell).join(","));
  for (const s of subs || []) rows.push([`Contractor: ${s.service_description}`, s.contractor_company_name, "", "", s.service_date, s.warranty_info, s.contractor_phone].map(csvCell).join(","));
  zip.file("Warranties.csv", rows.join("\n"));
  if (missing.length) zip.file("Files that could not be included.txt", missing.join("\n"));

  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
  return { blob, filename: report.filename.replace(/^home-history-/, "home-package-").replace(/\.pdf$/, ".zip"), fileCount: unique.length - missing.length, missingCount: missing.length };
}
