import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";
import { formatDateOnly } from "@/lib/dateOnly";
import { isWarrantyActive } from "@/lib/saleReport";
import {
  FILE_BUCKETS, buyerArea, entryDate, isAllowedContact, numberRegister, pdfSafe, selectBuyerFiles, type BuyerDoc, type BuyerFile,
} from "@/lib/buyerSafe";

/* ---------- data ---------- */

export type BuyerLog = {
  id: string; title: string; category: string; scope: string | null; status: string; expense_type: string | null; cost: number | null;
  completed_date: string | null; scheduled_date: string | null; contact_id: string | null; contact_name_snapshot: string | null;
  image_url: string | null; system_key: string | null; buyer_note: string | null; include_in_buyer_packet: boolean | null;
};
export type BuyerData = {
  property: any; logs: BuyerLog[]; contacts: any[]; items: any[]; docs: BuyerDoc[];
};

/** Loads only buyer-safe columns (no price, valuation, paid-with, tax notes, descriptions or contact notes). */
export async function loadBuyerData(propertyId: string): Promise<BuyerData> {
  const [p, l, c, i, d] = await Promise.all([
    supabase.from("properties").select("id, slug, name, address, city, state, zip, year_built, sqft, bedrooms, bathrooms").eq("id", propertyId).single(),
    supabase.from("maintenance_logs")
      .select("id, title, category, scope, status, expense_type, cost, completed_date, scheduled_date, contact_id, contact_name_snapshot, image_url, system_key, buyer_note, include_in_buyer_packet")
      .eq("property_id", propertyId).eq("status", "completed"),
    supabase.from("home_contacts").select("id, name, company, phone, email, website_url, role, is_archived, is_preferred").eq("property_id", propertyId),
    supabase.from("home_items")
      .select("id, name, category, item_type, brand, model, serial_number, install_date, warranty_expiry, status, system_key, home_item_attachments(file_name, file_path)")
      .eq("property_id", propertyId).eq("is_active", true).eq("is_registry_skeleton", false).neq("item_type", "personal_item").eq("status", "active"),
    supabase.from("documents").select("id, title, name, file_name, file_path, file_type, category, maintenance_log_id, contractor_submission_id, home_item_id").eq("property_id", propertyId),
  ]);
  for (const r of [p, l, c, i, d]) if (r.error) throw r.error;
  return { property: p.data, logs: (l.data || []) as BuyerLog[], contacts: c.data || [], items: i.data || [], docs: (d.data || []) as BuyerDoc[] };
}

/** Receipt count per entry, for the preview. */
export function receiptCounts(data: BuyerData): Map<string, number> {
  const all = new Set(data.logs.map((l) => l.id));
  const { receipts } = selectBuyerFiles(data.docs, data.logs, all);
  const m = new Map<string, number>();
  for (const f of receipts) for (const id of f.logIds) m.set(id, (m.get(id) || 0) + 1);
  return m;
}

/* ---------- register ---------- */

export type RegLine = { log: BuyerLog; n: number; num: string; area: string; doneBy: string; contact: any | null; groups: ReceiptGroup[] };
export type ReceiptGroup = {
  key: string; file: BuyerFile; ext: string; lines: RegLine[];
  kind: "pdf" | "image" | "other"; pages: number; startPage: number;
  src?: any; jpg?: { bytes: Uint8Array; w: number; h: number }; raw?: Blob; failed?: boolean;
};

const extOf = (name: string) => (name.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
const money = (n?: number | null) => (n == null ? "-" : `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const moneyRound = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const d8 = (s?: string | null) => (s ? formatDateOnly(s) : "-");

export function buildRegister(data: BuyerData, includedIds: Set<string>) {
  const contacts = new Map(data.contacts.map((c) => [c.id, c]));
  const included = data.logs.filter((l) => includedIds.has(l.id));
  const lines: RegLine[] = numberRegister(included).map(({ log, n, num }) => {
    const raw = log.contact_id ? contacts.get(log.contact_id) : null;
    const contact = isAllowedContact(raw) ? raw : null;
    const doneBy = contact
      ? [contact.company || contact.name, contact.phone].filter(Boolean).join(", ")
      : (raw?.company || log.contact_name_snapshot || "Owner / not recorded");
    return { log, n, num, area: buyerArea(log.category), doneBy, contact, groups: [] };
  });
  const byId = new Map(lines.map((r) => [r.log.id, r]));
  const { receipts, unattached } = selectBuyerFiles(data.docs, data.logs, includedIds);
  const groups: ReceiptGroup[] = receipts.map((file) => {
    const ls = file.logIds.map((id) => byId.get(id)!).filter(Boolean).sort((a, b) => a.n - b.n);
    const ext = extOf(file.name) || extOf(file.path);
    const kind: ReceiptGroup["kind"] = ext === "pdf" ? "pdf" : ["jpg", "jpeg", "png", "webp", "gif"].includes(ext) ? "image" : "other";
    return { key: `${file.bucket}|${file.path}`, file, ext, lines: ls, kind, pages: 1, startPage: 0 };
  }).sort((a, b) => a.lines[0].n - b.lines[0].n);
  for (const g of groups) for (const l of g.lines) l.groups.push(g);
  const contactIds = new Set(lines.map((l) => l.contact?.id).filter(Boolean));
  const directory = data.contacts.filter((c) => isAllowedContact(c) && (contactIds.has(c.id) || c.is_preferred))
    .map((c) => ({ ...c, work: lines.filter((l) => l.contact?.id === c.id).map((l) => l.num) }))
    .sort((a, b) => String(a.company || a.name).localeCompare(String(b.company || b.name)));
  return { lines, groups, unattached, directory };
}

const isMajor = (l: BuyerLog) => l.scope !== "routine";
export const dividerText = (g: ReceiptGroup) => {
  const l = g.lines[0];
  const nums = g.lines.map((x) => x.num);
  const numText = nums.length > 1 ? `${nums.slice(0, -1).join(", ")} and ${nums[nums.length - 1]}` : nums[0];
  return pdfSafe([`Receipt for ${numText}`, l.contact?.company || l.contact?.name || l.log.contact_name_snapshot, l.log.title, l.log.cost != null ? money(l.log.cost) : null, d8(entryDate(l.log))].filter(Boolean).join(" · "));
};

/* ---------- receipts ---------- */

/** Some older files sit in a different bucket than their row suggests; try the expected one first. */
export async function downloadFile(bucket: string, path: string): Promise<Blob | null> {
  for (const b of [bucket, ...FILE_BUCKETS.filter((x) => x !== bucket)]) {
    const { data } = await supabase.storage.from(b).download(path);
    if (data) return data;
  }
  return null;
}

async function toJpeg(blob: Blob) {
  const bmp = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(bmp, 0, 0, w, h);
    const out: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", 0.8));
    return { bytes: new Uint8Array(await out.arrayBuffer()), w, h };
  } finally { bmp.close(); }
}

async function loadReceipts(groups: ReceiptGroup[], keepRaw: boolean, onProgress?: (m: string) => void) {
  const { PDFDocument } = await import("pdf-lib");
  let done = 0;
  for (let i = 0; i < groups.length; i += 6) {
    await Promise.all(groups.slice(i, i + 6).map(async (g) => {
      const data = await downloadFile(g.file.bucket, g.file.path);
      if (!data) { g.failed = true; g.kind = "other"; g.pages = 1; return; }
      if (keepRaw) g.raw = data;
      try {
        if (g.kind === "pdf") {
          g.src = await PDFDocument.load(await data.arrayBuffer(), { ignoreEncryption: true });
          g.pages = Math.max(1, g.src.getPageCount());
        } else if (g.kind === "image") {
          g.jpg = await toJpeg(data); g.pages = 1;
        }
      } catch { g.kind = "other"; g.pages = 1; }
    }));
    done = Math.min(groups.length, i + 6);
    onProgress?.(`Adding receipts ${done} / ${groups.length}`);
  }
}

/* ---------- front section (jsPDF) ---------- */

type RGB = [number, number, number];
const NAVY: RGB = [30, 41, 59];
const AMBER: RGB = [217, 151, 38];
const SYSTEMS: { label: string; re: RegExp }[] = [
  { label: "Roof", re: /roof/i },
  { label: "HVAC", re: /hvac|furnace|air condition|\bac\b|heat pump|mini.?split/i },
  { label: "Water heater", re: /water.?heater/i },
  { label: "Gutters", re: /gutter/i },
  { label: "Electrical", re: /electric|panel|wiring/i },
  { label: "Plumbing", re: /plumb|pipe|sewer/i },
  { label: "Windows/treatments", re: /window|blind|shade|shutter|treatment|curtain/i },
  { label: "Security", re: /security|alarm|camera|doorbell|lock/i },
];

type Front = { bytes: ArrayBuffer; pages: number; sections: Record<string, number>; links: { page: number; x: number; y: number; w: number; h: number; target: number }[] };

async function buildFront(data: BuyerData, reg: ReturnType<typeof buildRegister>, opts: { includeCosts: boolean }, refs: { sections: Record<string, number> | null; final: boolean }): Promise<Front> {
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
  const { property } = data;
  const tableBase = {
    headStyles: { fillColor: NAVY, fontSize: 8.5, textColor: [255, 255, 255] as RGB },
    styles: { fontSize: 8.5, cellPadding: 4, valign: "top" as const, overflow: "linebreak" as const },
    margin: { left: M, right: M, top: 50, bottom: 56 },
  };
  let y = 0;
  const sectionPage = (key: string, title: string) => {
    doc.addPage(); sections[key] = pg(); y = 60;
    doc.setFont("times", "bold"); doc.setFontSize(20); doc.setTextColor(...NAVY); doc.text(title, M, y);
    doc.setDrawColor(...AMBER); doc.setLineWidth(2); doc.line(M, y + 8, M + 60, y + 8); y += 30;
  };
  const lastY = () => (doc as any).lastAutoTable.finalY as number;

  // 1. Cover
  doc.setFillColor(...NAVY); doc.rect(0, 0, W, H * 0.55, "F");
  doc.setTextColor(...AMBER); doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text("HOMELOG", M, 70);
  doc.setTextColor(255, 255, 255); doc.setFont("times", "bold"); doc.setFontSize(34);
  doc.text(doc.splitTextToSize("Home Improvement & Maintenance Record", W - 2 * M), M, H * 0.55 - 150);
  const addr = [property.address, [property.city, property.state].filter(Boolean).join(", "), property.zip].filter(Boolean).join(" ");
  doc.setFont("helvetica", "normal"); doc.setFontSize(14); doc.text(t(addr || property.name), M, H * 0.55 - 50);
  const facts = [
    property.year_built && `Built ${property.year_built}`,
    property.sqft && `${Number(property.sqft).toLocaleString("en-US")} sq ft`,
    property.bedrooms && `${property.bedrooms} beds`,
    property.bathrooms && `${property.bathrooms} baths`,
  ].filter(Boolean).join("   ·   ");
  doc.setTextColor(...NAVY); doc.setFontSize(12); if (facts) doc.text(t(facts), M, H * 0.55 + 50);
  doc.setTextColor(100, 100, 100); doc.setFontSize(10);
  doc.text(`Prepared by the homeowner with HomeLog · ${format(new Date(), "MMMM d, yyyy")}`, M, H * 0.55 + 74);

  // 2. Contents
  sectionPage("toc", "Contents");
  const tocEntries: [string, string][] = [
    ["glance", "At a glance"], ["systems", "Major systems snapshot"], ["register", "Improvement register"],
    ["appliances", "Appliances & warranties"], ["directory", "Contractor & vendor directory"],
    ...(reg.lines.some((l) => !l.groups.length) ? [["pending", "Pending items"] as [string, string]] : []),
    ...(reg.groups.length ? [["receipts", "Receipts appendix"] as [string, string]] : []),
  ];
  doc.setFont("helvetica", "normal"); doc.setFontSize(12);
  for (const [key, label] of tocEntries) {
    const target = refs.sections?.[key] ?? 0;
    doc.setTextColor(40, 40, 40); doc.text(label, M, y);
    doc.text(refs.sections ? String(target).padStart(3, " ") : "000", W - M, y, { align: "right" });
    doc.setDrawColor(220, 220, 220); doc.setLineWidth(0.5); doc.line(M, y + 6, W - M, y + 6);
    if (refs.final && target) links.push({ page: pg(), x: M, y: y - 12, w: W - 2 * M, h: 18, target });
    y += 26;
  }

  // 3. At a glance
  sectionPage("glance", "At a glance");
  const capital = reg.lines.filter((l) => l.log.expense_type === "capital_improvement");
  const invested = capital.reduce((s, l) => s + (Number(l.log.cost) || 0), 0);
  const dates = reg.lines.map((l) => entryDate(l.log)).filter(Boolean).sort();
  const years = dates.length ? `${dates[0].slice(0, 4)}–${dates[dates.length - 1].slice(0, 4)}`.replace("–", "-") : "-";
  const tiles: [string, string][] = [
    ...(opts.includeCosts ? [[moneyRound(invested), "Invested in improvements"] as [string, string]] : []),
    [String(reg.lines.length), "Projects documented"], [years, "Years covered"], [String(reg.groups.length), "Receipts included"],
  ];
  const tw = (W - 2 * M - (tiles.length - 1) * 10) / tiles.length;
  tiles.forEach(([v, label], i) => {
    const x = M + i * (tw + 10);
    doc.setFillColor(245, 243, 238); doc.roundedRect(x, y, tw, 70, 6, 6, "F");
    doc.setTextColor(...NAVY); doc.setFont("times", "bold"); doc.setFontSize(20); doc.text(v, x + 12, y + 32);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(110, 110, 110); doc.text(label, x + 12, y + 52);
  });
  y += 100;
  const spend = new Map<string, number>();
  for (const l of capital) spend.set(l.area, (spend.get(l.area) || 0) + (Number(l.log.cost) || 0));
  const bars = [...spend.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 8);
  doc.setFont("times", "bold"); doc.setFontSize(13); doc.setTextColor(...NAVY); doc.text("Improvements by area", M, y); y += 16;
  const maxV = bars[0]?.[1] || 1;
  for (const [area, v] of bars) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(60, 60, 60); doc.text(t(area), M, y + 9);
    const bw = (W - 2 * M - 210) * (v / maxV);
    doc.setFillColor(...AMBER); doc.rect(M + 120, y, Math.max(2, bw), 12, "F");
    if (opts.includeCosts) doc.text(moneyRound(v), M + 126 + bw, y + 9);
    y += 20;
  }
  if (!bars.length) { doc.setFontSize(9); doc.text("No capital improvements recorded.", M, y + 9); y += 20; }
  y += 18;
  doc.setFont("times", "bold"); doc.setFontSize(13); doc.setTextColor(...NAVY); doc.text("Key upgrades", M, y); y += 16;
  const top = [...capital].sort((a, b) => (Number(b.log.cost) || 0) - (Number(a.log.cost) || 0)).slice(0, 6);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(40, 40, 40);
  for (const l of top) {
    const line = t(`${l.num}  ${l.log.title} · ${d8(entryDate(l.log))}${opts.includeCosts && l.log.cost != null ? ` · ${moneyRound(Number(l.log.cost))}` : ""}`);
    doc.text(doc.splitTextToSize(line, W - 2 * M)[0], M, y); y += 16;
  }

  // 4. Systems snapshot (one page)
  sectionPage("systems", "Major systems snapshot");
  const allLines = reg.lines;
  const sysRows = SYSTEMS.map(({ label, re }) => {
    const ls = allLines.filter((l) => re.test(`${l.log.category} ${l.log.system_key || ""} ${l.log.title}`) && !(label === "Plumbing" && /water.?heater/i.test(l.log.title)));
    const last = ls.sort((a, b) => entryDate(b.log).localeCompare(entryDate(a.log)))[0];
    const item = data.items.find((i) => re.test(`${i.category} ${i.system_key || ""} ${i.name}`));
    if (!last && !item) return [label, "No record", "", "", "", ""];
    const since = item?.install_date || (last && entryDate(last.log));
    const age = since ? Math.max(0, (Date.now() - new Date(since + "T00:00:00").getTime()) / 31557600000).toFixed(1) : "-";
    const warranty = item?.warranty_expiry ? `${isWarrantyActive(item.warranty_expiry) ? "Active until" : "Expired"} ${d8(item.warranty_expiry)}` : "-";
    return [label, last ? `${last.num} ${last.log.title}` : (item?.name || "-"), last ? d8(entryDate(last.log)) : d8(item?.install_date), last?.doneBy || "-", age, warranty].map(t);
  });
  autoTable(doc, {
    startY: y, ...tableBase, pageBreak: "avoid", rowPageBreak: "avoid",
    head: [["System", "Last work", "Date", "Done by", "Age (yrs)", "Warranty"]],
    body: sysRows,
    columnStyles: { 0: { cellWidth: 82, fontStyle: "bold" }, 2: { cellWidth: 66 }, 4: { cellWidth: 44 }, 5: { cellWidth: 92 } },
    didParseCell: (d: any) => { if (d.section === "body" && d.cell.raw === "No record") d.cell.styles.textColor = [150, 150, 150]; },
  });

  // 5. Register
  sectionPage("register", "Improvement register");
  const regTable = (rows: RegLine[], title: string) => {
    doc.setFont("times", "bold"); doc.setFontSize(13); doc.setTextColor(...NAVY); doc.text(title, M, y); y += 8;
    const total = rows.reduce((s, l) => s + (Number(l.log.cost) || 0), 0);
    const receiptRef = (l: RegLine) => (!l.groups.length ? "Pending" : refs.sections ? `p. ${l.groups[0].startPage}` : "p. 000");
    const projW = W - 2 * M - (28 + 60 + 62 + 92 + 46 + (opts.includeCosts ? 62 : 0));
    const inner = projW - 8;
    const boldCount: number[] = [];
    const projectText = (l: RegLine, i: number) => {
      doc.setFont("helvetica", "bold"); doc.setFontSize(8.5);
      const tl: string[] = doc.splitTextToSize(t(l.log.title), inner);
      doc.setFont("helvetica", "normal");
      const nl: string[] = l.log.buyer_note ? doc.splitTextToSize(t(l.log.buyer_note), inner) : [];
      boldCount[i] = tl.length;
      return [...tl, ...nl].join("\n");
    };
    const ri = opts.includeCosts ? 6 : 5;
    let drawLines: string[] = [];
    autoTable(doc, {
      startY: y, ...tableBase, rowPageBreak: "avoid",
      head: [["#", "Date", "Project", "Area", "Done by", ...(opts.includeCosts ? ["Cost"] : []), "Receipt"]],
      body: [
        ...rows.map((l, i) => [l.num, d8(entryDate(l.log)), projectText(l, i), l.area, t(l.doneBy), ...(opts.includeCosts ? [money(l.log.cost)] : []), receiptRef(l)]),
        ...(opts.includeCosts ? [[{ content: `Total (${rows.length} entries)`, colSpan: 5, styles: { fontStyle: "bold", halign: "right" } }, { content: money(total), styles: { fontStyle: "bold" } }, ""]]
          : [[{ content: `${rows.length} entries`, colSpan: 6, styles: { fontStyle: "bold", halign: "right" } }]]),
      ] as any,
      columnStyles: { 0: { cellWidth: 28 }, 1: { cellWidth: 60 }, 2: { cellWidth: projW }, 3: { cellWidth: 62 }, 4: { cellWidth: 92 }, ...(opts.includeCosts ? { 5: { cellWidth: 62, halign: "right" } } : {}), [ri]: { cellWidth: 46 } } as any,
      didParseCell: (d: any) => {
        if (d.section === "body" && d.cell.raw === "Pending") d.cell.styles.textColor = [180, 110, 20];
      },
      willDrawCell: (d: any) => {
        if (d.section === "body" && d.column.index === 2 && d.row.index < rows.length) { drawLines = d.cell.text; d.cell.text = []; }
      },
      didDrawCell: (d: any) => {
        if (d.section === "body" && d.column.index === 2 && d.row.index < rows.length) {
          const k = boldCount[d.row.index] || 1;
          let ty = d.cell.y + d.cell.padding("top");
          drawLines.forEach((line, i) => {
            doc.setFont("helvetica", i < k ? "bold" : "normal"); doc.setFontSize(8.5); doc.setTextColor(i < k ? 20 : 80, i < k ? 20 : 80, i < k ? 20 : 80);
            doc.text(line, d.cell.x + d.cell.padding("left"), ty, { baseline: "top" });
            ty += 8.5 * 1.15;
          });
        }
        if (refs.final && d.section === "body" && d.column.index === ri && d.row.index < rows.length) {
          const l = rows[d.row.index];
          if (l.groups.length) links.push({ page: pg(), x: d.cell.x, y: d.cell.y, w: d.cell.width, h: d.cell.height, target: l.groups[0].startPage });
        }
      },
    });
    y = lastY() + 28;
  };
  const major = allLines.filter((l) => isMajor(l.log));
  const routine = allLines.filter((l) => !isMajor(l.log));
  regTable(major, "Capital improvements & major repairs");
  if (routine.length) { if (y > H - 140) { doc.addPage(); y = 60; } regTable(routine, "Maintenance & service"); }

  // 6. Appliances
  sectionPage("appliances", "Appliances & warranties");
  const items = [...data.items].sort((a, b) => `${a.category}${a.name}`.localeCompare(`${b.category}${b.name}`));
  autoTable(doc, {
    startY: y, ...tableBase,
    head: [["Item", "Brand", "Model", "Serial", "Installed", "Warranty"]],
    body: items.length ? items.map((i) => [i.name, i.brand || "-", i.model || "-", i.serial_number || "-", d8(i.install_date),
      i.warranty_expiry ? `${isWarrantyActive(i.warranty_expiry) ? "ACTIVE until" : "Expired"} ${d8(i.warranty_expiry)}` : "-"].map(t))
      : [[{ content: "No appliances recorded.", colSpan: 6 }]],
    didParseCell: (d: any) => { if (d.section === "body" && d.column.index === 5 && String(d.cell.raw).startsWith("ACTIVE")) { d.cell.styles.textColor = [34, 120, 70]; d.cell.styles.fontStyle = "bold"; } },
  });

  // 7. Directory (never notes)
  sectionPage("directory", "Contractor & vendor directory");
  autoTable(doc, {
    startY: y, ...tableBase,
    head: [["Company", "Name", "Trade", "Phone", "Email / website", "Work at this home"]],
    body: reg.directory.length ? reg.directory.map((c: any) => [c.company || "-", c.name, String(c.role || "").replace(/_/g, " "), c.phone || "-",
      [c.email, c.website_url].filter(Boolean).join("\n") || "-", c.work.join(", ") || "Preferred vendor"].map(t))
      : [[{ content: "No contractors recorded.", colSpan: 6 }]],
    columnStyles: { 5: { cellWidth: 80 } },
  });

  // 8. Pending
  const pending = allLines.filter((l) => !l.groups.length);
  if (pending.length) {
    sectionPage("pending", "Pending items");
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(60, 60, 60);
    doc.text("Documentation pending from the contractor and available on request.", M, y); y += 14;
    autoTable(doc, { startY: y, ...tableBase, head: [["#", "Date", "Project", "Done by"]],
      body: pending.map((l) => [l.num, d8(entryDate(l.log)), t(l.log.title), t(l.doneBy)]), columnStyles: { 0: { cellWidth: 30 }, 1: { cellWidth: 70 } } });
  }

  sections.receipts = doc.getNumberOfPages() + 1;
  return { bytes: doc.output("arraybuffer"), pages: doc.getNumberOfPages(), sections, links };
}

/* ---------- assemble ---------- */

export type BuyerPacketResult = { blob: Blob; filename: string; reg: ReturnType<typeof buildRegister>; slug: string };

export async function generateBuyerPacket(
  data: BuyerData, includedIds: Set<string>, opts: { includeCosts: boolean; keepRawFiles?: boolean }, onProgress?: (m: string) => void,
): Promise<BuyerPacketResult> {
  const reg = buildRegister(data, includedIds);
  onProgress?.(`Adding receipts 0 / ${reg.groups.length}`);
  await loadReceipts(reg.groups, !!opts.keepRawFiles, onProgress);

  onProgress?.("Laying out pages");
  let front = await buildFront(data, reg, opts, { sections: null, final: false });
  const assign = (N: number) => { let p = N + 1; for (const g of reg.groups) { g.startPage = p; p += g.pages; } };
  assign(front.pages);
  let sections = { ...front.sections };
  for (let attempt = 0; attempt < 2; attempt++) {
    const next = await buildFront(data, reg, opts, { sections, final: true });
    if (next.pages === front.pages && JSON.stringify(next.sections) === JSON.stringify(sections)) { front = next; break; }
    front = next; sections = { ...next.sections }; assign(next.pages);
    if (attempt === 1) front = await buildFront(data, reg, opts, { sections, final: true });
  }

  const { PDFDocument, StandardFonts, rgb, PDFName, PDFArray } = await import("pdf-lib");
  const out = await PDFDocument.load(front.bytes);
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(30 / 255, 41 / 255, 59 / 255);
  const fit = (s: string, f: any, size: number, w: number) => { let x = s; while (x && f.widthOfTextAtSize(x, size) > w) x = x.slice(0, -2); return x.length < s.length ? x + "…".replace("…", "...") : x; };
  const band = (page: any, text: string) => {
    const { width, height } = page.getSize();
    page.drawRectangle({ x: 0, y: height - 26, width, height: 26, color: navy });
    page.drawText(fit(text, bold, 9, width - 40), { x: 20, y: height - 17, size: 9, font: bold, color: rgb(1, 1, 1) });
  };
  const placeholder = (name: string, text: string) => {
    const page = out.addPage([612, 792]); band(page, text);
    page.drawText(pdfSafe(fit(`Original file '${name}' is included in the receipts zip.`, font, 11, 532)), { x: 40, y: 700, size: 11, font, color: rgb(0.3, 0.3, 0.3) });
    return page;
  };
  for (const g of reg.groups) {
    const text = dividerText(g);
    const before = out.getPageCount();
    try {
      if (g.kind === "pdf" && g.src) {
        const copied = await out.copyPages(g.src, g.src.getPageIndices());
        copied.forEach((p: any, i: number) => { out.addPage(p); if (i === 0) band(p, text); });
      } else if (g.kind === "image" && g.jpg) {
        const img = await out.embedJpg(g.jpg.bytes);
        const page = out.addPage([612, 792]); band(page, text);
        const maxW = 532, maxH = 792 - 26 - 90;
        const s = Math.min(maxW / g.jpg.w, maxH / g.jpg.h, 1.5);
        const w = g.jpg.w * s, h = g.jpg.h * s;
        page.drawImage(img, { x: (612 - w) / 2, y: 50 + (maxH - h) / 2, width: w, height: h });
      } else placeholder(pdfSafe(g.file.name), text);
    } catch {
      while (out.getPageCount() > before) out.removePage(out.getPageCount() - 1);
      placeholder(pdfSafe(g.file.name), text);
    }
    while (out.getPageCount() - before < g.pages) out.addPage([612, 792]);
    g.src = undefined; g.jpg = undefined;
  }

  const pages = out.getPages();
  for (const l of front.links) {
    const page = pages[l.page - 1], target = pages[l.target - 1];
    if (!page || !target) continue;
    const h = page.getHeight();
    const annot = out.context.obj({
      Type: "Annot", Subtype: "Link", Rect: [l.x, h - l.y - l.h, l.x + l.w, h - l.y], Border: [0, 0, 0],
      Dest: [target.ref, PDFName.of("XYZ"), null, null, null],
    });
    const ref = out.context.register(annot);
    const existing = page.node.lookup(PDFName.of("Annots"));
    if (existing instanceof PDFArray) existing.push(ref); else page.node.set(PDFName.of("Annots"), out.context.obj([ref]));
  }
  const total = pages.length;
  pages.forEach((p, i) => {
    const { width } = p.getSize();
    p.drawText("Information provided by the homeowner. Not a warranty or representation of condition. Verify warranties with the issuer.", { x: 30, y: 16, size: 6.5, font, color: rgb(0.45, 0.45, 0.45) });
    p.drawText(`Page ${i + 1} of ${total}`, { x: width - 30 - font.widthOfTextAtSize(`Page ${i + 1} of ${total}`, 7), y: 16, size: 7, font, color: rgb(0.45, 0.45, 0.45) });
  });
  const bytes = await out.save();
  const slug = data.property.slug || "home";
  return { blob: new Blob([bytes as BlobPart], { type: "application/pdf" }), filename: `${slug}-buyer-packet-${format(new Date(), "yyyy-MM-dd")}.pdf`, reg, slug };
}
