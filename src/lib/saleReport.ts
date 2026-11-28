import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";
import { getPropertyDisplayName } from "@/lib/propertyDisplay";

const fmtDate = (d?: string | null) => (d ? format(new Date(d + (d.length === 10 ? "T00:00:00" : "")), "MMM d, yyyy") : "—");
const money = (n?: number | null) => (n == null ? "—" : `$${Number(n).toLocaleString(undefined, { maximumFractionDigits: 0 })}`);

/** Warranty is "active" when its expiry date is today or later. */
export function isWarrantyActive(expiry: string | null | undefined, today = new Date()): boolean {
  if (!expiry) return false;
  const t = new Date(today); t.setHours(0, 0, 0, 0);
  return new Date(expiry + "T00:00:00") >= t;
}

/** Collapse entries with the same date and same title into one line (costs summed, descriptions/contacts combined). */
export function mergeDuplicateWork<T extends Record<string, any>>(logs: T[]): T[] {
  const map = new Map<string, any>();
  for (const l of logs) {
    const key = `${l.completed_date || l.scheduled_date || ""}|${String(l.title || "").trim().toLowerCase()}`;
    const ex = map.get(key);
    if (!ex) { map.set(key, { ...l }); continue; }
    if (l.cost != null) ex.cost = (Number(ex.cost) || 0) + Number(l.cost);
    if (l.description && !String(ex.description || "").includes(l.description))
      ex.description = ex.description ? `${ex.description}; ${l.description}` : l.description;
    if (!ex.home_contacts && l.home_contacts) ex.home_contacts = l.home_contacts;
    if (!ex.contact_name_snapshot && l.contact_name_snapshot) ex.contact_name_snapshot = l.contact_name_snapshot;
  }
  return [...map.values()];
}

/** One row per document: same title (or file name) and category counts as a duplicate. */
export function dedupeDocuments<T extends Record<string, any>>(docs: T[]): T[] {
  const seen = new Map<string, T>();
  for (const d of docs) {
    const key = `${String(d.title || d.name || "").trim().toLowerCase()}|${d.category || ""}`;
    if (!seen.has(key)) seen.set(key, d);
  }
  return [...seen.values()];
}

const SCOPE_LABEL: Record<string, string> = { improvement: "Improvement", major_repair: "Major repair", routine: "Maintenance" };

export async function generateSaleReport(propertyId: string, opts: { includeCosts: boolean; includeRoutine: boolean }) {
  const [{ data: property, error: pErr }, { data: logs, error: lErr }, { data: items, error: iErr }, { data: subs }, { data: docs }] =
    await Promise.all([
      supabase.from("properties").select("*").eq("id", propertyId).single(),
      supabase.from("maintenance_logs")
        .select("title, description, category, scope, status, cost, completed_date, scheduled_date, contact_name_snapshot, home_contacts(name, company, phone, email)")
        .eq("property_id", propertyId).eq("status", "completed"),
      supabase.from("home_items")
        .select("name, category, item_type, brand, model, install_date, warranty_expiry, status, is_active, is_registry_skeleton")
        .eq("property_id", propertyId).eq("is_active", true).eq("is_registry_skeleton", false).neq("item_type", "personal_item").eq("status", "active"),
      supabase.from("contractor_submissions")
        .select("contractor_company_name, contractor_contact_name, contractor_phone, contractor_email, service_date, service_description, warranty_info")
        .eq("property_id", propertyId).eq("status", "approved").not("warranty_info", "is", null),
      supabase.from("documents").select("title, name, category, document_date, created_at").eq("property_id", propertyId),
    ]);
  if (pErr || !property) throw pErr || new Error("Home not found");
  if (lErr) throw lErr;
  if (iErr) throw iErr;

  const work = mergeDuplicateWork((logs || [])
    .filter((l: any) => opts.includeRoutine || l.scope !== "routine"))
    .sort((a: any, b: any) => (b.completed_date || b.scheduled_date || "").localeCompare(a.completed_date || a.scheduled_date || ""));

  const { default: jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default;
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth();
  const NAVY: [number, number, number] = [30, 41, 59];
  const AMBER: [number, number, number] = [217, 151, 38];

  doc.setFillColor(...NAVY); doc.rect(0, 0, W, 90, "F");
  doc.setTextColor(255, 255, 255); doc.setFont("times", "bold"); doc.setFontSize(22);
  doc.text("Home History Report", 40, 45);
  doc.setFont("helvetica", "normal"); doc.setFontSize(11);
  const addr = [property.address, property.city, property.state, property.zip].filter(Boolean).join(", ");
  doc.text(addr || getPropertyDisplayName(property as any), 40, 68);
  doc.setTextColor(...AMBER); doc.setFontSize(9);
  doc.text(`Prepared with HomeLog · ${format(new Date(), "MMMM d, yyyy")}`, W - 40, 68, { align: "right" });

  doc.setTextColor(40, 40, 40); doc.setFontSize(10);
  const facts = [
    property.year_built && `Built ${property.year_built}`,
    property.sqft && `${property.sqft.toLocaleString()} sq ft`,
    property.bedrooms && `${property.bedrooms} bed`,
    property.bathrooms && `${property.bathrooms} bath`,
  ].filter(Boolean).join("  ·  ");
  let y = 115;
  if (facts) { doc.text(facts, 40, y); y += 10; }

  const activeCount = (items || []).filter((i: any) => isWarrantyActive(i.warranty_expiry)).length;
  const total = work.reduce((s: number, l: any) => s + (Number(l.cost) || 0), 0);
  const summary = [`${work.length} completed project${work.length === 1 ? "" : "s"}`, `${activeCount} active warrant${activeCount === 1 ? "y" : "ies"}`];
  if (opts.includeCosts) summary.push(`${money(total)} invested`);
  doc.setFont("helvetica", "bold"); doc.text(summary.join("  ·  "), 40, y + 8); y += 30;

  const heading = (t: string) => {
    if (y > 700) { doc.addPage(); y = 50; }
    doc.setFont("times", "bold"); doc.setFontSize(14); doc.setTextColor(...NAVY); doc.text(t, 40, y); y += 8;
  };
  const after = () => { y = (doc as any).lastAutoTable.finalY + 28; };
  const tableStyle = { headStyles: { fillColor: NAVY, fontSize: 9 }, styles: { fontSize: 8.5, cellPadding: 4, valign: "top" as const }, margin: { left: 40, right: 40 } };

  heading("Improvements & Work Completed");
  const who = (l: any) => {
    const c = l.home_contacts;
    if (!c) return l.contact_name_snapshot || "Owner / not recorded";
    return [c.company || c.name, c.company && c.name !== c.company ? c.name : null, c.phone, c.email].filter(Boolean).join("\n");
  };
  autoTable(doc, {
    startY: y, ...tableStyle,
    head: [["Date", "Project", "Type", "Done by", ...(opts.includeCosts ? ["Cost"] : [])]],
    body: work.length ? work.map((l: any) => [
      fmtDate(l.completed_date || l.scheduled_date),
      l.title + (l.description ? `\n${l.description.slice(0, 200)}` : ""),
      SCOPE_LABEL[l.scope] || l.scope,
      who(l),
      ...(opts.includeCosts ? [money(l.cost)] : []),
    ]) : [[{ content: "No completed work recorded yet.", colSpan: opts.includeCosts ? 5 : 4 }]],
    columnStyles: { 0: { cellWidth: 70 }, 2: { cellWidth: 70 }, 3: { cellWidth: 130 } },
  });
  after();

  heading("Systems, Appliances & Warranties");
  const sortedItems = [...(items || [])].sort((a: any, b: any) => (a.category + a.name).localeCompare(b.category + b.name));
  autoTable(doc, {
    startY: y, ...tableStyle,
    head: [["Item", "Brand / Model", "Installed", "Warranty"]],
    body: sortedItems.length ? sortedItems.map((i: any) => [
      i.name,
      [i.brand, i.model].filter(Boolean).join(" ") || "—",
      fmtDate(i.install_date),
      i.warranty_expiry ? `${isWarrantyActive(i.warranty_expiry) ? "ACTIVE until" : "Expired"} ${fmtDate(i.warranty_expiry)}` : "—",
    ]) : [[{ content: "No systems or appliances recorded yet.", colSpan: 4 }]],
    didParseCell: (d: any) => {
      if (d.section === "body" && d.column.index === 3 && String(d.cell.raw).startsWith("ACTIVE")) {
        d.cell.styles.textColor = [34, 120, 70]; d.cell.styles.fontStyle = "bold";
      }
    },
  });
  after();

  if ((subs || []).length) {
    heading("Contractor Warranties");
    autoTable(doc, {
      startY: y, ...tableStyle,
      head: [["Date", "Contractor", "Work", "Warranty details"]],
      body: (subs || []).map((s: any) => [
        fmtDate(s.service_date),
        [s.contractor_company_name, s.contractor_contact_name, s.contractor_phone, s.contractor_email].filter(Boolean).join("\n"),
        s.service_description.slice(0, 200),
        s.warranty_info,
      ]),
    });
    after();
  }

  const uniqueDocs = dedupeDocuments(docs || []);
  heading("Documents Available on Request");
  autoTable(doc, {
    startY: y, ...tableStyle,
    head: [["Document", "Type", "Date"]],
    body: uniqueDocs.length ? uniqueDocs.map((d: any) => [d.title || d.name, String(d.category).replace(/_/g, " "), fmtDate(d.document_date || d.created_at?.slice(0, 10))])
      : [[{ content: "No documents uploaded.", colSpan: 3 }]],
  });

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setFontSize(8); doc.setTextColor(130, 130, 130); doc.setFont("helvetica", "normal");
    doc.text("Information provided by the homeowner. Buyers should verify warranties with the issuer.", 40, 770);
    doc.text(`Page ${p} of ${pages}`, W - 40, 770, { align: "right" });
  }

  const slug = (property as any).slug || "home";
  return { blob: doc.output("blob"), filename: `home-history-${slug}-${format(new Date(), "yyyy-MM-dd")}.pdf` };
}
