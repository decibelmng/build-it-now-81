/**
 * Cost Basis & Sale Report (owner + tax preparer only). Includes prices, payment method and tax notes.
 * Pure selection/register logic is exported for tests; PDF and ZIP builders follow.
 */
import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";
import { formatDateOnly, todayDateOnly } from "@/lib/dateOnly";
import { extractStoragePath } from "@/lib/storageUrls";
import { computeCostBasis, computeSaleSummary, EXCLUSION_JOINT, EXCLUSION_SINGLE } from "@/lib/taxMath";
import { pdfSafe } from "@/lib/buyerSafe";
import {
  assembleWithReceipts, downloadFile, layoutFront, loadReceipts, makeGroup,
  type Front, type FrontRefs, type ReceiptFile, type ReceiptGroup,
} from "@/lib/pdfReceipts";

/* ---------- types ---------- */

export type BasisLog = {
  id: string; title: string; category: string | null; scope: string | null; status?: string | null; expense_type: string | null;
  cost: number | null; completed_date: string | null; scheduled_date?: string | null; contact_id: string | null;
  contact_name_snapshot: string | null; image_url: string | null; description: string | null; tax_notes: string | null;
  paid_with: string | null; paid_with_last4?: string | null; buyer_note?: string | null;
};
export type BasisDoc = {
  id?: string; title?: string | null; name?: string | null; file_name?: string | null; file_path: string | null; category?: string | null;
  maintenance_log_id?: string | null; contractor_submission_id?: string | null; home_item_id?: string | null;
  document_date?: string | null; created_at?: string | null;
};
export type BasisData = { property: any; logs: BasisLog[]; contacts: any[]; docs: BasisDoc[]; ownerName: string };

export const SUPPORT_DOC_CATEGORIES = new Set([
  "closing_documents", "closing_document", "deed_title", "deed", "contract", "contractor_invoice", "improvement_receipt", "receipt", "invoice",
]);
/** Never embedded in an appendix; listed by name only under "Other documents on file". */
export const NAME_ONLY_RE = /apprais|inspect/;

const norm = (c: unknown) => String(c ?? "").trim().toLowerCase();
const isNameOnly = (c: unknown) => NAME_ONLY_RE.test(norm(c));
const docName = (d: BasisDoc) => d.file_name || d.title || d.name || "file";

/* ---------- load ---------- */

export async function loadBasisData(propertyId: string): Promise<BasisData> {
  const { data: auth } = await supabase.auth.getUser();
  const [p, l, c, d, prof] = await Promise.all([
    supabase.from("properties").select("*").eq("id", propertyId).single(),
    supabase.from("maintenance_logs")
      .select("id, title, category, scope, status, expense_type, cost, completed_date, scheduled_date, contact_id, contact_name_snapshot, image_url, description, tax_notes, paid_with, paid_with_last4, buyer_note")
      .eq("property_id", propertyId).eq("status", "completed"),
    supabase.from("home_contacts").select("id, name, company, phone, email, website_url, role, is_archived").eq("property_id", propertyId),
    supabase.from("documents").select("id, title, name, file_name, file_path, category, maintenance_log_id, contractor_submission_id, home_item_id, document_date, created_at").eq("property_id", propertyId),
    auth.user ? supabase.from("profiles").select("display_name").eq("user_id", auth.user.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  for (const r of [p, l, c, d]) if (r.error) throw r.error;
  return {
    property: p.data, logs: (l.data || []) as BasisLog[], contacts: c.data || [], docs: (d.data || []) as BasisDoc[],
    ownerName: (prof as any).data?.display_name || auth.user?.email || "",
  };
}

/* ---------- pure rules ---------- */

export function isBasisEntry(l: { expense_type?: string | null; scope?: string | null }) {
  if (l.expense_type) return l.expense_type === "capital_improvement";
  return l.scope === "improvement" || l.scope === "major_repair";
}

export const entryDate = (l: { completed_date?: string | null; scheduled_date?: string | null }) => l.completed_date || l.scheduled_date || "";

/** Basis entries (as of the sale date or today), entries after that date, and everything not in basis. */
export function splitEntries<T extends BasisLog>(logs: T[], asOf: string) {
  const basisAll = logs.filter(isBasisEntry);
  const basis = basisAll.filter((l) => !l.completed_date || l.completed_date <= asOf);
  const afterAsOf = basisAll.filter((l) => !basis.includes(l));
  const notInBasis = logs.filter((l) => !isBasisEntry(l)).sort((a, b) => entryDate(a).localeCompare(entryDate(b)));
  return { basis, afterAsOf, notInBasis };
}

export function areaOf(category: string | null | undefined) {
  const c = norm(category);
  if (["kitchen", "appliances", "appliance"].includes(c)) return "Kitchen & appliances";
  if (["bathrooms", "bathroom"].includes(c)) return "Bathrooms";
  if (["roofing", "roof", "exterior", "outdoor", "landscaping"].includes(c)) return "Roof & exterior";
  if (["hvac", "plumbing", "electrical"].includes(c)) return "Systems";
  if (["interior", "general", ""].includes(c)) return "Interior";
  if (c === "specialty") return "Specialty";
  return c.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const bucketFor = (d: BasisDoc) =>
  d.maintenance_log_id ? "maintenance-photos" : d.contractor_submission_id ? "contractor-uploads" : d.home_item_id ? "home-item-attachments" : "property-documents";

export type BasisFile = ReceiptFile & { logIds: string[]; category: string; support?: boolean };
export type OtherDoc = { name: string; category: string; date: string };

/** Receipts for basis entries (deduped), purchase/sale support docs, and name-only documents. */
export function selectBasisFiles(docs: BasisDoc[], logs: BasisLog[], basisIds: Set<string>) {
  const map = new Map<string, BasisFile>();
  const other: OtherDoc[] = [];
  const add = (bucket: string, path: string, name: string, logId: string, category: string) => {
    const key = `${bucket}|${path}`;
    const ex = map.get(key);
    if (ex) { if (!ex.logIds.includes(logId)) ex.logIds.push(logId); return; }
    map.set(key, { bucket, path, name, logIds: [logId], category });
  };
  const otherOf = (d: BasisDoc): OtherDoc => ({ name: docName(d), category: norm(d.category), date: d.document_date || (d.created_at || "").slice(0, 10) });
  for (const l of logs) {
    if (!basisIds.has(l.id)) continue;
    for (const d of docs) {
      if (d.maintenance_log_id !== l.id || !d.file_path) continue;
      if (isNameOnly(d.category)) { other.push(otherOf(d)); continue; }
      add(bucketFor(d), d.file_path, docName(d), l.id, norm(d.category));
    }
    if (l.image_url) {
      const path = extractStoragePath(l.image_url, "maintenance-photos");
      if (path) add("maintenance-photos", path, path.split("/").pop() || "photo.jpg", l.id, "photo");
    }
  }
  const support: BasisFile[] = [];
  const seen = new Set<string>();
  for (const d of docs) {
    if (d.maintenance_log_id || !d.file_path) continue;
    const cat = norm(d.category);
    if (!isNameOnly(cat) && SUPPORT_DOC_CATEGORIES.has(cat)) {
      const key = `${bucketFor(d)}|${d.file_path}`;
      if (seen.has(key) || map.has(key)) continue;
      seen.add(key);
      support.push({ bucket: bucketFor(d), path: d.file_path, name: docName(d), logIds: [], category: cat, support: true });
    } else other.push(otherOf(d));
  }
  return { receipts: [...map.values()], support, other };
}

export type BasisLine = { log: BasisLog; n: number; num: string; area: string; vendor: string; phone: string; contact: any | null; groups: BasisGroup[] };
export type BasisGroup = ReceiptGroup<BasisLine, BasisFile>;

const ATTENTION_RE = /estimate|quote|pending|requested/i;

export function buildBasisRegister(data: BasisData, asOf: string) {
  const { basis, afterAsOf, notInBasis } = splitEntries(data.logs, asOf);
  const contacts = new Map(data.contacts.map((c) => [c.id, c]));
  const sorted = [...basis].sort((a, b) => entryDate(a).localeCompare(entryDate(b)) || String(a.title).localeCompare(String(b.title)) || a.id.localeCompare(b.id));
  const lines: BasisLine[] = sorted.map((log, i) => {
    const contact = log.contact_id ? contacts.get(log.contact_id) || null : null;
    return {
      log, n: i + 1, num: `#${String(i + 1).padStart(2, "0")}`, area: areaOf(log.category),
      vendor: contact?.company || contact?.name || log.contact_name_snapshot || "Owner / not recorded",
      phone: contact?.phone || "", contact, groups: [],
    };
  });
  const byId = new Map(lines.map((l) => [l.log.id, l]));
  const files = selectBasisFiles(data.docs, data.logs, new Set(basis.map((l) => l.id)));
  const groups: BasisGroup[] = files.receipts.map((f) => makeGroup(f, f.logIds.map((id) => byId.get(id)!).filter(Boolean))).sort((a, b) => a.lines[0].n - b.lines[0].n);
  for (const g of groups) for (const l of g.lines) l.groups.push(g);
  const supportGroups: BasisGroup[] = files.support.map((f) => makeGroup(f, []));
  const total = lines.reduce((s, l) => s + (Number(l.log.cost) || 0), 0);
  const attention: { num: string; title: string; issue: string }[] = [];
  for (const l of lines) {
    if (!l.groups.length) attention.push({ num: l.num, title: l.log.title, issue: "No receipt attached (documentation pending)" });
    if (!Number(l.log.cost)) attention.push({ num: l.num, title: l.log.title, issue: "Cost is $0 or missing" });
    if (ATTENTION_RE.test(l.log.description || "")) attention.push({ num: l.num, title: l.log.title, issue: "Description mentions an estimate, quote or pending item" });
  }
  const contactIds = new Set(lines.map((l) => l.contact?.id).filter(Boolean));
  const directory = data.contacts.filter((c) => contactIds.has(c.id))
    .map((c) => ({ ...c, work: lines.filter((l) => l.contact?.id === c.id).map((l) => l.num) }))
    .sort((a, b) => String(a.company || a.name).localeCompare(String(b.company || b.name)));
  return { lines, groups, supportGroups, other: files.other, notInBasis, afterAsOf, total, attention, directory, contacts };
}

/* ---------- PDF ---------- */

type RGB = [number, number, number];
const NAVY: RGB = [30, 41, 59];
const AMBER: RGB = [217, 151, 38];
const FOOTER = "Prepared by the homeowner with HomeLog for tax records. Not tax advice - review with your tax preparer. See IRS Publication 523.";
const CONFIDENTIAL = "CONFIDENTIAL - Owner & tax preparer only";
const money = (n?: number | null) => (n == null ? "-" : `${n < 0 ? "-" : ""}$${Math.abs(Number(n)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const moneyRound = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const d8 = (s?: string | null) => (s ? formatDateOnly(s) : "-");
const pretty = (s: unknown) => String(s ?? "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export const basisDividerText = (g: BasisGroup) => {
  if (g.file.support) return pdfSafe(`Purchase & sale document · ${g.file.name}${g.file.category ? ` · ${pretty(g.file.category)}` : ""}`);
  const l = g.lines[0];
  const nums = g.lines.map((x) => x.num);
  const numText = nums.length > 1 ? `${nums.slice(0, -1).join(", ")} and ${nums[nums.length - 1]}` : nums[0];
  return pdfSafe([`Receipt for ${numText}`, l.vendor, l.log.title, l.log.cost != null ? money(l.log.cost) : null, d8(entryDate(l.log))].filter(Boolean).join(" · "));
};

type Reg = ReturnType<typeof buildBasisRegister>;
const paidWith = (l: BasisLog) => {
  const p = l.paid_with && l.paid_with !== "unknown" ? pretty(l.paid_with) : "-";
  return l.paid_with_last4 ? `${p} ··${l.paid_with_last4}`.replace("··", "...") : p;
};

async function buildFront(data: BasisData, reg: Reg, asOf: string, refs: FrontRefs): Promise<Front> {
  const { default: jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default;
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 44;
  const sections: Record<string, number> = {};
  const links: Front["links"] = [];
  const pg = () => doc.getCurrentPageInfo().pageNumber;
  const t = (s: unknown) => pdfSafe(s);
  const p = data.property;
  const tableBase = {
    headStyles: { fillColor: NAVY, fontSize: 8, textColor: [255, 255, 255] as RGB },
    styles: { fontSize: 8, cellPadding: 3.5, valign: "top" as const, overflow: "linebreak" as const },
    margin: { left: M, right: M, top: 50, bottom: 56 },
  };
  let y = 0;
  const lastY = () => (doc as any).lastAutoTable.finalY as number;
  const sectionPage = (key: string, title: string) => {
    doc.addPage(); sections[key] = pg(); y = 66;
    doc.setFont("times", "bold"); doc.setFontSize(20); doc.setTextColor(...NAVY); doc.text(title, M, y);
    doc.setDrawColor(...AMBER); doc.setLineWidth(2); doc.line(M, y + 8, M + 60, y + 8); y += 30;
  };
  const sub = (title: string) => { doc.setFont("times", "bold"); doc.setFontSize(13); doc.setTextColor(...NAVY); doc.text(title, M, y); y += 10; };
  const ensure = (h: number) => { if (y + h > H - 60) { doc.addPage(); y = 66; } };
  const isSale = !!(p.sale_date || p.sale_price);
  const cb = computeCostBasis(p.purchase_price, p.purchase_closing_costs, reg.lines.map((l) => l.log), asOf);

  // 1. Cover
  doc.setFillColor(...NAVY); doc.rect(0, 0, W, H * 0.55, "F");
  doc.setTextColor(...AMBER); doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text("HOMELOG", M, 70);
  doc.text(CONFIDENTIAL.toUpperCase(), W - M, 70, { align: "right" });
  doc.setTextColor(255, 255, 255); doc.setFont("times", "bold"); doc.setFontSize(32);
  doc.text(doc.splitTextToSize("Cost Basis & Capital Improvements Report", W - 2 * M), M, H * 0.55 - 150);
  const addr = [p.address, [p.city, p.state].filter(Boolean).join(", "), p.zip].filter(Boolean).join(" ");
  doc.setFont("helvetica", "normal"); doc.setFontSize(14); doc.text(t(addr || p.name), M, H * 0.55 - 50);
  doc.setTextColor(...NAVY); doc.setFont("helvetica", "bold"); doc.setFontSize(13);
  doc.text(isSale ? "For the sale of this home" : "Basis to date", M, H * 0.55 + 50);
  doc.setFont("helvetica", "normal"); doc.setTextColor(100, 100, 100); doc.setFontSize(10);
  doc.text(t(`Prepared ${format(new Date(), "MMMM d, yyyy")}${data.ownerName ? ` · Owner: ${data.ownerName}` : ""}`), M, H * 0.55 + 72);
  doc.text(t(`Basis as of ${d8(asOf)}`), M, H * 0.55 + 88);

  // 2. Contents
  sectionPage("toc", "Contents");
  const toc: [string, string][] = [
    ["summary", "Basis summary"], ["glance", "Improvements at a glance"], ["register", "Capital improvement register"],
    ["notbasis", "Not included in basis"], ...(reg.attention.length ? [["attention", "Needs attention"] as [string, string]] : []),
    ["directory", "Contractor & vendor directory"], ["other", "Other documents on file"],
    ...(reg.groups.length ? [["receipts", "Receipts appendix"] as [string, string]] : []),
    ...(reg.supportGroups.length ? [["support", "Purchase & sale documents appendix"] as [string, string]] : []),
  ];
  doc.setFont("helvetica", "normal"); doc.setFontSize(12);
  for (const [key, label] of toc) {
    const target = refs.sections?.[key] ?? 0;
    doc.setTextColor(40, 40, 40); doc.text(label, M, y);
    doc.text(refs.sections ? String(target).padStart(3, " ") : "000", W - M, y, { align: "right" });
    doc.setDrawColor(220, 220, 220); doc.setLineWidth(0.5); doc.line(M, y + 6, W - M, y + 6);
    if (refs.final && target) links.push({ page: pg(), x: M, y: y - 12, w: W - 2 * M, h: 18, target });
    y += 26;
  }

  // 3. Basis summary
  sectionPage("summary", "Basis summary");
  const ledger = (rows: [string, string, boolean?][]) => {
    autoTable(doc, {
      startY: y, ...tableBase, theme: "plain", head: [], body: rows.map(([a, b, strong]) => [
        { content: t(a), styles: strong ? { fontStyle: "bold", fillColor: [245, 243, 238] } : {} },
        { content: b, styles: { halign: "right", ...(strong ? { fontStyle: "bold", fillColor: [245, 243, 238] } : {}) } },
      ]) as any,
      styles: { fontSize: 10, cellPadding: 6 }, columnStyles: { 1: { cellWidth: 160 } },
      didDrawCell: (d: any) => { doc.setDrawColor(225, 225, 225); doc.setLineWidth(0.5); doc.line(d.cell.x, d.cell.y + d.cell.height, d.cell.x + d.cell.width, d.cell.y + d.cell.height); },
    });
    y = lastY() + 22;
  };
  sub("Adjusted cost basis"); y += 4;
  ledger([
    ["Purchase price", money(p.purchase_price)],
    ["Purchase closing costs", money(p.purchase_closing_costs)],
    [`Capital improvements (${reg.lines.length}, as of ${d8(asOf)})`, money(cb.improvements)],
    ["Adjusted cost basis", money(cb.total), true],
  ]);
  if (p.sale_price != null) {
    const primary = p.residency_type === "owned" || !p.residency_type;
    const s = computeSaleSummary({
      salePrice: p.sale_price, saleClosingCosts: p.sale_closing_costs, commissions: p.agent_commissions,
      adjustedBasis: cb.total, purchaseDate: p.purchase_date, saleDate: p.sale_date, primaryResidence: primary,
    });
    sub("Sale"); y += 4;
    ledger([
      ["Sale price", money(p.sale_price)],
      ["Selling costs (closing costs + agent commissions)", money(s.sellingCosts)],
      ["Amount realized", money(s.amountRealized), true],
      ["Adjusted cost basis", money(cb.total)],
      ["Gain on sale", money(s.gain), true],
      ["Years owned", s.yearsOwned == null ? "-" : String(s.yearsOwned)],
      ["2-of-5-year ownership & use test", primary ? (s.meetsTest ? "Met" : "Not met") : "Not a primary home"],
      [`Taxable gain after ${moneyRound(EXCLUSION_SINGLE)} exclusion (single)`, money(s.taxableSingle)],
      [`Taxable gain after ${moneyRound(EXCLUSION_JOINT)} exclusion (married filing jointly)`, money(s.taxableJoint)],
    ]);
  }
  const checks: string[] = [];
  if (p.purchase_price == null) checks.push("Purchase price is missing.");
  if (p.purchase_closing_costs == null) checks.push("Purchase closing costs are missing.");
  if (p.sale_date && (p.sale_price == null || p.sale_closing_costs == null || p.agent_commissions == null)) checks.push("A sale date is set but sale price, sale closing costs or agent commissions are missing.");
  const noReceipt = reg.lines.filter((l) => !l.groups.length).length;
  if (noReceipt) checks.push(`${noReceipt} capital improvement${noReceipt === 1 ? " has" : "s have"} no receipt attached.`);
  const zero = reg.lines.filter((l) => !Number(l.log.cost)).length;
  if (zero) checks.push(`${zero} capital improvement${zero === 1 ? " has" : "s have"} a cost of $0.`);
  if (reg.afterAsOf.length) checks.push(`${reg.afterAsOf.length} improvement${reg.afterAsOf.length === 1 ? " was" : "s were"} completed after ${d8(asOf)} and ${reg.afterAsOf.length === 1 ? "is" : "are"} not counted.`);
  if (checks.length) {
    ensure(30 + checks.length * 15);
    const h = 26 + checks.length * 15;
    doc.setFillColor(253, 243, 224); doc.setDrawColor(...AMBER); doc.setLineWidth(1); doc.roundedRect(M, y, W - 2 * M, h, 5, 5, "FD");
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(140, 90, 10); doc.text("Data checks", M + 12, y + 17);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(70, 50, 10);
    checks.forEach((c, i) => doc.text(t(`• ${c}`), M + 12, y + 33 + i * 15));
    y += h + 16;
  }

  // 4. At a glance
  sectionPage("glance", "Improvements at a glance");
  const dates = reg.lines.map((l) => entryDate(l.log)).filter(Boolean).sort();
  const tiles: [string, string][] = [
    [moneyRound(reg.total), "Total improvements"], [String(reg.lines.length), "Projects"],
    [dates.length ? `${dates[0].slice(0, 4)}-${dates[dates.length - 1].slice(0, 4)}` : "-", "First - last"],
    [`${reg.lines.filter((l) => l.groups.length).length} / ${reg.lines.length}`, "With receipts"],
  ];
  const tw = (W - 2 * M - 30) / 4;
  tiles.forEach(([v, label], i) => {
    const x = M + i * (tw + 10);
    doc.setFillColor(245, 243, 238); doc.roundedRect(x, y, tw, 66, 6, 6, "F");
    doc.setTextColor(...NAVY); doc.setFont("times", "bold"); doc.setFontSize(18); doc.text(v, x + 10, y + 30);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(110, 110, 110); doc.text(label, x + 10, y + 50);
  });
  y += 92;
  const byYear = new Map<string, { n: number; v: number }>();
  for (const l of reg.lines) { const k = entryDate(l.log).slice(0, 4) || "Undated"; const e = byYear.get(k) || { n: 0, v: 0 }; e.n++; e.v += Number(l.log.cost) || 0; byYear.set(k, e); }
  sub("Improvements by year");
  autoTable(doc, { startY: y, ...tableBase, head: [["Year", "Projects", "Total"]],
    body: [...byYear.entries()].sort().map(([k, e]) => [k, String(e.n), money(e.v)]), columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } }, tableWidth: 300 });
  y = lastY() + 24;
  const spend = new Map<string, number>();
  for (const l of reg.lines) spend.set(l.area, (spend.get(l.area) || 0) + (Number(l.log.cost) || 0));
  const bars = [...spend.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  ensure(30 + bars.length * 20); sub("By area"); y += 4;
  const maxV = bars[0]?.[1] || 1;
  for (const [area, v] of bars) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(60, 60, 60); doc.text(t(area), M, y + 9);
    const bw = (W - 2 * M - 210) * (v / maxV);
    doc.setFillColor(...AMBER); doc.rect(M + 120, y, Math.max(2, bw), 12, "F");
    doc.text(moneyRound(v), M + 126 + bw, y + 9); y += 20;
  }
  y += 14;
  ensure(140); sub("Largest improvements");
  autoTable(doc, { startY: y, ...tableBase, head: [["#", "Project", "Date", "Cost"]],
    body: [...reg.lines].sort((a, b) => (Number(b.log.cost) || 0) - (Number(a.log.cost) || 0)).slice(0, 8).map((l) => [l.num, t(l.log.title), d8(entryDate(l.log)), money(l.log.cost)]),
    columnStyles: { 0: { cellWidth: 30 }, 2: { cellWidth: 80 }, 3: { cellWidth: 80, halign: "right" } } });

  // 5. Register
  sectionPage("register", "Capital improvement register");
  const RI = 7;
  const widths = { 0: 26, 1: 54, 3: 56, 4: 84, 5: 50, 6: 60, 7: 38 } as Record<number, number>;
  const projW = W - 2 * M - Object.values(widths).reduce((a, b) => a + b, 0);
  const inner = projW - 7;
  type Seg = { text: string; style: "bold" | "normal" | "italic" };
  const segs: Seg[][] = [];
  const rowLine: (BasisLine | null)[] = [];
  const projectText = (l: BasisLine) => {
    const out: Seg[] = [];
    doc.setFontSize(8);
    doc.setFont("helvetica", "bold"); for (const s of doc.splitTextToSize(t(l.log.title), inner)) out.push({ text: s, style: "bold" });
    doc.setFont("helvetica", "normal"); if (l.log.description) for (const s of doc.splitTextToSize(t(l.log.description), inner)) out.push({ text: s, style: "normal" });
    doc.setFont("helvetica", "italic"); if (l.log.tax_notes) for (const s of doc.splitTextToSize(t(`Tax note: ${l.log.tax_notes}`), inner)) out.push({ text: s, style: "italic" });
    return out;
  };
  const receiptRef = (l: BasisLine) => (!l.groups.length ? "Pending" : refs.sections ? `p. ${l.groups[0].startPage}` : "p. 000");
  const body: any[] = [];
  const years = [...new Set(reg.lines.map((l) => entryDate(l.log).slice(0, 4) || "Undated"))];
  for (const yr of years) {
    const ls = reg.lines.filter((l) => (entryDate(l.log).slice(0, 4) || "Undated") === yr);
    for (const l of ls) {
      const s = projectText(l); segs[body.length] = s; rowLine[body.length] = l;
      body.push([l.num, d8(entryDate(l.log)), s.map((x) => x.text).join("\n"), l.area, t([l.vendor, l.phone].filter(Boolean).join("\n")), t(paidWith(l.log)), money(l.log.cost), receiptRef(l)]);
    }
    rowLine[body.length] = null;
    body.push([{ content: `${yr} subtotal (${ls.length})`, colSpan: 6, styles: { fontStyle: "bold", halign: "right", fillColor: [245, 243, 238] } },
      { content: money(ls.reduce((a, l) => a + (Number(l.log.cost) || 0), 0)), styles: { fontStyle: "bold", halign: "right", fillColor: [245, 243, 238] } }, { content: "", styles: { fillColor: [245, 243, 238] } }]);
  }
  rowLine[body.length] = null;
  body.push([{ content: `Total capital improvements (${reg.lines.length})`, colSpan: 6, styles: { fontStyle: "bold", halign: "right", fillColor: NAVY, textColor: [255, 255, 255] } },
    { content: money(reg.total), styles: { fontStyle: "bold", halign: "right", fillColor: NAVY, textColor: [255, 255, 255] } }, { content: "", styles: { fillColor: NAVY } }]);
  let drawLines: string[] = [];
  autoTable(doc, {
    startY: y, ...tableBase, rowPageBreak: "avoid",
    head: [["#", "Date", "Project", "Area", "Vendor", "Paid with", "Cost", "Receipt"]], body,
    columnStyles: Object.fromEntries([...Object.entries(widths).map(([k, v]) => [k, { cellWidth: v }]), ["2", { cellWidth: projW }]]) as any,
    didParseCell: (d: any) => {
      if (d.section === "body" && d.column.index === 6) d.cell.styles.halign = "right";
      if (d.section === "body" && d.cell.raw === "Pending") { d.cell.styles.textColor = [180, 110, 20]; d.cell.styles.fontStyle = "bold"; }
    },
    willDrawCell: (d: any) => { if (d.section === "body" && d.column.index === 2 && rowLine[d.row.index]) { drawLines = d.cell.text; d.cell.text = []; } },
    didDrawCell: (d: any) => {
      const l = d.section === "body" ? rowLine[d.row.index] : null;
      if (!l) return;
      if (d.column.index === 2) {
        const s = segs[d.row.index] || [];
        let ty = d.cell.y + d.cell.padding("top");
        drawLines.forEach((line, i) => {
          const st = s[i]?.style || "normal";
          doc.setFont("helvetica", st); doc.setFontSize(8);
          const c = st === "bold" ? 20 : st === "italic" ? 120 : 80; doc.setTextColor(c, c, st === "italic" ? 60 : c);
          doc.text(line, d.cell.x + d.cell.padding("left"), ty, { baseline: "top" }); ty += 8 * 1.15;
        });
      }
      if (refs.final && d.column.index === RI && l.groups.length) links.push({ page: pg(), x: d.cell.x, y: d.cell.y, w: d.cell.width, h: d.cell.height, target: l.groups[0].startPage });
    },
  });

  // 6. Not in basis
  sectionPage("notbasis", "Not included in basis");
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(60, 60, 60);
  const expl = doc.splitTextToSize("Repairs and routine maintenance keep the home in working order and are not added to cost basis. They are listed here so your preparer can see the complete record.", W - 2 * M);
  doc.text(expl, M, y); y += expl.length * 12 + 6;
  const nbTotal = reg.notInBasis.reduce((s, l) => s + (Number(l.cost) || 0), 0);
  const vendorOf = (l: BasisLog) => { const c = l.contact_id ? reg.contacts.get(l.contact_id) : null; return c?.company || c?.name || l.contact_name_snapshot || "-"; };
  autoTable(doc, { startY: y, ...tableBase, head: [["Date", "Title", "Type", "Vendor", "Cost"]],
    body: [
      ...reg.notInBasis.map((l) => [d8(entryDate(l)), t(l.title), l.scope === "routine" ? "Routine" : "Repair", t(vendorOf(l)), money(l.cost)]),
      [{ content: `Total (${reg.notInBasis.length})`, colSpan: 4, styles: { fontStyle: "bold", halign: "right" } }, { content: money(nbTotal), styles: { fontStyle: "bold" } }],
    ] as any,
    columnStyles: { 0: { cellWidth: 64 }, 2: { cellWidth: 52 }, 3: { cellWidth: 110 }, 4: { cellWidth: 70, halign: "right" } } });

  // 7. Needs attention
  if (reg.attention.length) {
    sectionPage("attention", "Needs attention");
    autoTable(doc, { startY: y, ...tableBase, head: [["#", "Project", "Issue"]],
      body: reg.attention.map((a) => [a.num, t(a.title), a.issue]), columnStyles: { 0: { cellWidth: 30 }, 2: { cellWidth: 220 } } });
  }

  // 8. Directory (no notes)
  sectionPage("directory", "Contractor & vendor directory");
  autoTable(doc, { startY: y, ...tableBase, head: [["Company", "Name", "Role", "Phone", "Email", "Register #"]],
    body: reg.directory.length ? reg.directory.map((c: any) => [c.company || "-", c.name || "-", pretty(c.role) || "-", c.phone || "-", c.email || "-", c.work.join(", ")].map(t))
      : [[{ content: "No contractors linked to capital improvements.", colSpan: 6 }]] as any,
    columnStyles: { 5: { cellWidth: 80 } } });

  // 9. Other documents
  sectionPage("other", "Other documents on file");
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(60, 60, 60);
  doc.text("Listed for reference only; these files are not included in this report.", M, y); y += 12;
  autoTable(doc, { startY: y, ...tableBase, head: [["Name", "Category", "Date"]],
    body: reg.other.length ? [...reg.other].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)).map((o) => [t(o.name), pretty(o.category) || "-", d8(o.date)])
      : [[{ content: "No other documents.", colSpan: 3 }]] as any,
    columnStyles: { 1: { cellWidth: 130 }, 2: { cellWidth: 80 } } });

  // Header on every page after the cover
  const n = doc.getNumberOfPages();
  for (let i = 2; i <= n; i++) {
    doc.setPage(i); doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.setTextColor(...AMBER);
    doc.text(CONFIDENTIAL, W - M, 30, { align: "right" });
    doc.setTextColor(150, 150, 150); doc.setFont("helvetica", "normal"); doc.text(t(addr || p.name), M, 30);
    doc.setDrawColor(230, 230, 230); doc.setLineWidth(0.5); doc.line(M, 36, W - M, 36);
  }
  sections.receipts = n + 1;
  if (reg.supportGroups.length) sections.support = reg.supportGroups[0].startPage || n + 1 + reg.groups.reduce((s, g) => s + g.pages, 0);
  return { bytes: doc.output("arraybuffer"), pages: n, sections, links };
}

export type BasisReportResult = { blob: Blob; filename: string; reg: Reg; slug: string };

export async function generateBasisReport(data: BasisData, opts: { keepRawFiles?: boolean } = {}, onProgress?: (m: string) => void): Promise<BasisReportResult> {
  const asOf = data.property.sale_date || todayDateOnly();
  const reg = buildBasisRegister(data, asOf);
  const all = [...reg.groups, ...reg.supportGroups];
  onProgress?.(`Adding receipts 0 / ${all.length}`);
  await loadReceipts(all, !!opts.keepRawFiles, onProgress);
  onProgress?.("Laying out pages");
  const front = await layoutFront((refs) => buildFront(data, reg, asOf, refs), all);
  const bytes = await assembleWithReceipts({
    front, groups: all, divider: (g) => basisDividerText(g as BasisGroup), footer: FOOTER, bandRight: CONFIDENTIAL,
    placeholder: (name) => `Original file '${name}' is included in the report zip.`,
  });
  const slug = data.property.slug || "home";
  return { blob: new Blob([bytes as BlobPart], { type: "application/pdf" }), filename: `${slug}-cost-basis-report-${format(new Date(), "yyyy-MM-dd")}.pdf`, reg, slug };
}

/* ---------- ZIP ---------- */

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

export async function generateBasisPackage(data: BasisData, onProgress?: (m: string) => void) {
  const { uniquePath } = await import("@/lib/homePackage");
  const r = await generateBasisReport(data, { keepRawFiles: true }, onProgress);
  const { reg } = r;
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  const used = new Set<string>();
  const missing: string[] = [];
  zip.file("00 Cost Basis Report.pdf", r.blob);
  const names = new Map<string, string>();
  for (const g of reg.groups) {
    const l = g.lines[0];
    const ext = g.ext ? "." + g.ext : "";
    const label = `${l.vendor && !l.log.title.toLowerCase().startsWith(l.vendor.toLowerCase()) ? `${l.vendor} - ` : ""}${l.log.title}`;
    if (!g.raw) { missing.push(`Receipts/${g.file.name}`); continue; }
    const path = uniquePath(used, "Receipts", `${l.num.slice(1)} ${label.slice(0, 85 - ext.length).trim()}${ext}`);
    zip.file(path, g.raw); names.set(g.key, path.slice("Receipts/".length)); g.raw = undefined;
  }
  for (const g of reg.supportGroups) {
    if (!g.raw) { missing.push(`Purchase and sale documents/${g.file.name}`); continue; }
    zip.file(uniquePath(used, "Purchase and sale documents", g.file.name), g.raw); g.raw = undefined;
  }
  const rows = [["#", "Date", "Project", "Area", "Type", "Vendor", "Phone", "Paid with", "Cost", "Tax notes", "Description", "Receipt file(s)"].map(csvCell).join(",")];
  for (const l of reg.lines) rows.push([l.num, entryDate(l.log), l.log.title, l.area, "Capital improvement", l.vendor, l.phone, paidWith(l.log), l.log.cost ?? "",
    l.log.tax_notes || "", l.log.description || "", l.groups.map((g) => names.get(g.key)).filter(Boolean).join("; ") || "Pending"].map(csvCell).join(","));
  zip.file("Improvement register.csv", rows.join("\n"));
  const nb = [["Date", "Title", "Type", "Vendor", "Cost"].map(csvCell).join(",")];
  for (const l of reg.notInBasis) {
    const c = l.contact_id ? reg.contacts.get(l.contact_id) : null;
    nb.push([entryDate(l), l.title, l.scope === "routine" ? "Routine" : "Repair", c?.company || c?.name || l.contact_name_snapshot || "", l.cost ?? ""].map(csvCell).join(","));
  }
  zip.file("Not in basis.csv", nb.join("\n"));
  const allMissing = [...new Set(missing)].map(pdfSafe);
  if (allMissing.length) zip.file("Files that could not be included.txt", allMissing.join("\n"));
  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
  return { blob, filename: `${r.slug}-cost-basis-package-${format(new Date(), "yyyy-MM-dd")}.zip`, receipts: reg.groups.length, missingCount: allMissing.length };
}
