import { supabase } from "@/integrations/supabase/client";
import { getPropertyDisplayName } from "@/lib/propertyDisplay";
import { bucketForDocument, uniquePath } from "@/lib/homePackage";
import { computeCostBasis, computeSaleSummary, estimateDepreciation, reconcile, EXCLUSION_SINGLE, EXCLUSION_JOINT } from "@/lib/taxMath";

type RGB = [number, number, number];
export interface GridCol { provider_name: string; service_type: string; group: string; monthly: number[]; total: number }
export interface TaxReportInput {
  property: any;
  taxYear: number;
  grid: { cols: GridCol[]; incomeTotal: number; incomeByMonth: number[] };
  entered: { mortgageInterest: string; realEstateTaxes: string; insurance: string; notes: string };
  fromPayments: { propertyTax: number; insurance: number };
  officePct: number | null;
  deductibleGroups: Set<string>;
  colors: { primary: RGB; accent: RGB; muted: RGB };
}

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const $ = (v: number | null | undefined) => v == null || Number.isNaN(v) ? "—" : `$${Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pretty = (s: string) => (s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const TAX_CATS = new Set(["tax_document", "tax_assessment", "mortgage_statement", "appraisal", "insurance", "receipt", "invoice", "closing_document"]);

async function loadYearData(propertyId: string, taxYear: number) {
  const start = `${taxYear}-01-01`, end = `${taxYear}-12-31`;
  const [logs, docs, years, vals] = await Promise.all([
    supabase.from("maintenance_logs").select("title, category, cost, completed_date, expense_type, contact_name_snapshot, tax_notes, home_contacts(name, company)")
      .eq("property_id", propertyId).eq("status", "completed").order("completed_date"),
    supabase.from("documents").select("title, name, file_name, file_path, category, document_date, created_at, maintenance_log_id, contractor_submission_id, home_item_id")
      .eq("property_id", propertyId),
    supabase.from("property_tax_year").select("tax_year, mortgage_interest, real_estate_taxes, homeowners_insurance").eq("property_id", propertyId).order("tax_year"),
    supabase.from("property_valuations").select("valuation_date, value, valuation_type").eq("property_id", propertyId).lte("valuation_date", end).order("valuation_date", { ascending: false }).limit(1),
  ]);
  const allLogs = (logs.data || []) as any[];
  const inYear = (d?: string | null) => !!d && d >= start && d <= end;
  const yearDocs = ((docs.data || []) as any[]).filter((d) => inYear(d.document_date || d.created_at?.slice(0, 10)));
  return {
    allImprovements: allLogs.filter((l) => l.expense_type === "capital_improvement"),
    yearImprovements: allLogs.filter((l) => l.expense_type === "capital_improvement" && inYear(l.completed_date)),
    yearRepairs: allLogs.filter((l) => l.expense_type !== "capital_improvement" && inYear(l.completed_date) && Number(l.cost) > 0),
    yearDocs,
    priorYears: (years.data || []) as any[],
    latestValue: (vals.data || [])[0] as any,
    end,
  };
}

const who = (l: any) => l.home_contacts?.company || l.home_contacts?.name || l.contact_name_snapshot || "Owner / not recorded";

export async function generateTaxReport(input: TaxReportInput) {
  const { property: p, taxYear, grid, entered, fromPayments, officePct, colors } = input;
  const d = await loadYearData(p.id, taxYear);
  const { default: jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default;
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const head = { fillColor: colors.primary, textColor: [255, 255, 255] as RGB };
  let y = 0;
  const section = (title: string, need = 140) => {
    if (y > H - need) { doc.addPage(); y = 60; }
    doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(30, 30, 30);
    doc.text(title, 40, y); y += 8;
  };
  const after = (gap = 22) => { y = (doc as any).lastAutoTable.finalY + gap; };
  const note = (text: string) => {
    doc.setFont("helvetica", "italic"); doc.setFontSize(8); doc.setTextColor(110, 110, 110);
    const lines = doc.splitTextToSize(text, W - 80); doc.text(lines, 40, y); y += lines.length * 10 + 10;
  };

  const rental = p.residency_type === "renting_out";
  const primary = p.residency_type === "owned" || !p.residency_type;
  const mi = reconcile(entered.mortgageInterest, 0);
  const rt = reconcile(entered.realEstateTaxes, fromPayments.propertyTax);
  const ins = reconcile(entered.insurance, fromPayments.insurance);
  const basisEnd = computeCostBasis(p.purchase_price, p.purchase_closing_costs, d.allImprovements, d.end);
  const yearImpTotal = d.yearImprovements.reduce((s, l) => s + (Number(l.cost) || 0), 0);
  const yearRepairTotal = d.yearRepairs.reduce((s, l) => s + (Number(l.cost) || 0), 0);
  const utilTotal = grid.cols.reduce((s, c) => s + c.total, 0);
  const officeDeduct = officePct != null
    ? grid.cols.filter((c) => input.deductibleGroups.has(c.group)).reduce((s, c) => s + c.total, 0) * officePct / 100 : 0;
  const soldThisYear = p.sale_date && p.sale_date.startsWith(String(taxYear));
  const sale = soldThisYear ? computeSaleSummary({
    salePrice: p.sale_price, saleClosingCosts: p.sale_closing_costs, commissions: p.agent_commissions,
    adjustedBasis: computeCostBasis(p.purchase_price, p.purchase_closing_costs, d.allImprovements, p.sale_date).total,
    purchaseDate: p.purchase_date, saleDate: p.sale_date, primaryResidence: primary,
  }) : null;
  const depreciation = rental ? estimateDepreciation(basisEnd.total, p.purchase_date, taxYear) : 0;

  // ---------- Cover / summary ----------
  doc.setFillColor(...colors.primary); doc.rect(0, 0, W, 110, "F");
  doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(22); doc.text("HomeLog", 40, 40);
  doc.setFont("helvetica", "normal"); doc.setFontSize(16); doc.text(`Annual Tax Report — ${taxYear}`, 40, 64);
  doc.setFontSize(10);
  doc.text(`${getPropertyDisplayName(p)}${p.address ? "  ·  " + [p.address, p.city, p.state, p.zip].filter(Boolean).join(", ") : ""}`, 40, 82);
  doc.text(`Prepared ${new Date().toLocaleDateString()}  ·  Use: ${pretty(p.residency_type || "owned")}${p.ownership_status === "sold" ? "  ·  SOLD" : ""}`, 40, 97);
  y = 140;
  section("Summary for your tax preparer");
  autoTable(doc, {
    startY: y, theme: "grid", styles: { fontSize: 10 }, headStyles: head, columnStyles: { 1: { halign: "right" } },
    head: [["Item", "Amount", "Where it goes (typical)"]],
    body: [
      ["Mortgage interest", $(mi.value), "Schedule A line 8a (Form 1098)"],
      ["Real estate taxes", $(rt.value), "Schedule A line 5b (SALT cap applies)"],
      ["Homeowners insurance", $(ins.value), rental ? "Schedule E line 9" : "Not deductible for a primary home"],
      ["Capital improvements this year", $(yearImpTotal), "Adds to cost basis (not deducted)"],
      ["Repairs & maintenance this year", $(yearRepairTotal), rental ? "Schedule E line 14" : "Not deductible for a primary home"],
      ["Bills & utilities this year", $(utilTotal), officePct != null ? "Home office share via Form 8829" : rental ? "Schedule E line 17" : "Informational"],
      ...(officePct != null ? [[`Home office share (${officePct.toFixed(1)}%)`, $(officeDeduct), "Form 8829"]] : []),
      ...(rental ? [["Rental income received", $(grid.incomeTotal), "Schedule E line 3"], ["Estimated depreciation", $(depreciation), "Form 4562 / Schedule E line 18"]] : []),
      ["Adjusted cost basis at year end", $(basisEnd.total), "Needed when you sell"],
      ...(sale ? [["Gain on sale (before exclusion)", $(sale.gain), "Form 8949 / Schedule D"]] : []),
    ],
  });
  after(14);
  const flags: string[] = [];
  if (rt.mismatch) flags.push(`Real estate taxes entered (${$(Number(entered.realEstateTaxes))}) differ from logged tax payments (${$(fromPayments.propertyTax)}).`);
  if (ins.mismatch) flags.push(`Insurance entered (${$(Number(entered.insurance))}) differs from logged insurance payments (${$(fromPayments.insurance)}).`);
  if (!entered.mortgageInterest) flags.push("Mortgage interest not entered — copy box 1 from your lender's Form 1098.");
  if (!p.purchase_price) flags.push("Purchase price missing — cost basis is incomplete.");
  if (flags.length) { section("Check before filing", 80); note(flags.map((f) => "• " + f).join("\n")); }

  // ---------- Deductions detail ----------
  section("Deductions & sources");
  autoTable(doc, {
    startY: y, theme: "grid", styles: { fontSize: 9 }, headStyles: head,
    head: [["Item", "Amount", "Source"]],
    body: [
      ["Mortgage interest", $(mi.value), mi.source === "entered" ? "Entered by owner (Form 1098)" : "Not entered"],
      ["Real estate taxes", $(rt.value), rt.source === "entered" ? `Entered by owner · logged payments ${$(fromPayments.propertyTax)}` : rt.source],
      ["Homeowners insurance", $(ins.value), ins.source === "entered" ? `Entered by owner · logged payments ${$(fromPayments.insurance)}` : ins.source],
      ...(entered.notes ? [["Notes", { content: entered.notes, colSpan: 2 }]] : []),
    ] as any,
  });
  after();

  // ---------- Year over year ----------
  if (d.priorYears.length) {
    section("Year-over-year");
    autoTable(doc, {
      startY: y, theme: "striped", styles: { fontSize: 9 }, headStyles: head,
      head: [["Tax year", "Mortgage interest", "Real estate taxes", "Insurance"]],
      body: d.priorYears.slice(-5).map((r) => [r.tax_year, $(r.mortgage_interest), $(r.real_estate_taxes), $(r.homeowners_insurance)]),
    });
    after();
  }

  // ---------- Cost basis ----------
  section("Cost basis to date");
  autoTable(doc, {
    startY: y, theme: "grid", styles: { fontSize: 9 }, headStyles: head, columnStyles: { 1: { halign: "right" } },
    head: [["Component", "Amount"]],
    body: [
      ["Purchase price" + (p.purchase_date ? ` (${p.purchase_date})` : ""), $(Number(p.purchase_price) || 0)],
      ["Purchase closing costs", $(Number(p.purchase_closing_costs) || 0)],
      [`Capital improvements through ${taxYear} (${d.allImprovements.filter((l) => !l.completed_date || l.completed_date <= d.end).length})`, $(basisEnd.improvements)],
      [{ content: "Adjusted cost basis", styles: { fontStyle: "bold" } }, { content: $(basisEnd.total), styles: { fontStyle: "bold" } }],
      ...(d.latestValue ? [[`Latest value on record (${d.latestValue.valuation_date}, ${pretty(d.latestValue.valuation_type)})`, $(Number(d.latestValue.value))]] : []),
    ] as any,
  });
  after();
  const impAll = d.allImprovements.filter((l) => !l.completed_date || l.completed_date <= d.end);
  if (impAll.length) {
    autoTable(doc, {
      startY: y, styles: { fontSize: 8 }, headStyles: head,
      head: [["Date", "Improvement", "Who did it", "Cost"]],
      body: impAll.map((l) => [l.completed_date || "", l.title, who(l), $(Number(l.cost) || 0)]),
    });
    after();
  }

  // ---------- Sale ----------
  if (sale) {
    section("Home sale", 220);
    autoTable(doc, {
      startY: y, theme: "grid", styles: { fontSize: 9 }, headStyles: head, columnStyles: { 1: { halign: "right" } },
      head: [["Item", "Amount"]],
      body: [
        ["Sale date", p.sale_date], ["Sale price", $(Number(p.sale_price) || 0)],
        ["Selling costs (closing + commissions)", $(sale.sellingCosts)], ["Amount realized", $(sale.amountRealized)],
        ["Adjusted basis at sale", $(sale.amountRealized - sale.gain)], ["Gain", $(sale.gain)],
        ["Years owned", sale.yearsOwned ?? "—"],
        ["Meets 2-of-5-year ownership & use test", primary ? (sale.meetsTest ? "Likely yes (confirm use dates)" : "No / not confirmed") : "Not a primary home"],
        [`Taxable gain if single (excl. ${$(EXCLUSION_SINGLE)})`, $(sale.taxableSingle)],
        [`Taxable gain if married filing jointly (excl. ${$(EXCLUSION_JOINT)})`, $(sale.taxableJoint)],
      ] as any,
    });
    after();
  }

  // ---------- Rental ----------
  if (rental) {
    section("Rental (Schedule E)");
    autoTable(doc, {
      startY: y, styles: { fontSize: 8 }, headStyles: head,
      head: [["", ...MONTHS, "Total"]],
      body: [["Rent", ...grid.incomeByMonth.map((v) => v ? v.toFixed(0) : "—"), $(grid.incomeTotal)]],
    });
    after(12);
    note(`Depreciation estimate: straight-line over 27.5 years from ${p.purchase_date || "purchase date (missing)"}, mid-month convention, assuming 20% of the basis is land. Your preparer should confirm the land value and placed-in-service date.`);
  }

  // ---------- Work this year ----------
  section(`Work completed in ${taxYear}`);
  const work = [...d.yearImprovements.map((l) => ({ ...l, t: "Improvement" })), ...d.yearRepairs.map((l) => ({ ...l, t: "Repair / maintenance" }))]
    .sort((a, b) => (a.completed_date || "").localeCompare(b.completed_date || ""));
  autoTable(doc, {
    startY: y, styles: { fontSize: 8 }, headStyles: head,
    head: [["Date", "Work", "Type", "Who did it", "Cost", "Tax notes"]],
    body: work.length ? work.map((l) => [l.completed_date, l.title, l.t, who(l), $(Number(l.cost) || 0), l.tax_notes || ""])
      : [[{ content: "No paid work logged this year.", colSpan: 6, styles: { fontStyle: "italic" } }]],
  });
  after();

  // ---------- Bills ----------
  section(`Bills & utilities — ${taxYear}`);
  if (grid.cols.length) {
    const body: any[] = MONTHS.map((m, i) => [m, ...grid.cols.map((c) => c.monthly[i] ? c.monthly[i].toFixed(2) : "—")]);
    body.push([{ content: "Total", styles: { fontStyle: "bold" } }, ...grid.cols.map((c) => ({ content: c.total.toFixed(2), styles: { fontStyle: "bold" } }))]);
    if (officePct != null) body.push([`Office ${officePct.toFixed(1)}%`, ...grid.cols.map((c) => input.deductibleGroups.has(c.group) ? (c.total * officePct / 100).toFixed(2) : "—")]);
    autoTable(doc, {
      startY: y, styles: { fontSize: 7, cellPadding: 3 }, headStyles: { ...head, fontSize: 7 },
      alternateRowStyles: { fillColor: colors.muted },
      head: [["Month", ...grid.cols.map((c) => `${c.provider_name || pretty(c.service_type)}\n${pretty(c.service_type)}`)]], body,
    });
    after();
  } else note("No bills or accounts set up for this home.");
  if (officePct != null) note(`Home office: ${p.home_office_sqft} of ${p.sqft} sq ft (${officePct.toFixed(1)}%).`);

  // ---------- Supporting documents ----------
  section(`Supporting documents dated ${taxYear}`);
  const docsSorted = [...d.yearDocs].sort((a, b) => Number(TAX_CATS.has(b.category)) - Number(TAX_CATS.has(a.category)));
  autoTable(doc, {
    startY: y, styles: { fontSize: 8 }, headStyles: head,
    head: [["Date", "Document", "Type"]],
    body: docsSorted.length ? docsSorted.map((x) => [x.document_date || x.created_at?.slice(0, 10), x.title || x.name || x.file_name, pretty(x.category)])
      : [[{ content: "No documents dated this year. Upload your 1098, tax bill and receipts.", colSpan: 3, styles: { fontStyle: "italic" } }]],
  });
  after();

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
    doc.text("Prepared with HomeLog — homelogapp.com · Informational only, not tax advice. Confirm all figures with a tax professional.", W / 2, H - 24, { align: "center" });
    doc.text(`Page ${i} of ${pages}`, W - 40, H - 12, { align: "right" });
  }
  const slug = p.slug || "home";
  return { blob: doc.output("blob") as Blob, filename: `homelog-tax-report-${slug}-${taxYear}.pdf`, yearDocs: d.yearDocs };
}

/** Zip with the tax report plus every document dated in the tax year. */
export async function generateTaxPackageZip(input: TaxReportInput) {
  const report = await generateTaxReport(input);
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  zip.file(report.filename, report.blob);
  const used = new Set<string>(); const missing: string[] = [];
  const docs = report.yearDocs.filter((x) => x.file_path);
  for (let i = 0; i < docs.length; i += 6) {
    await Promise.all(docs.slice(i, i + 6).map(async (x) => {
      const folder = `Documents/${pretty(x.category || "other")}`;
      const name = x.file_name || x.title || x.name;
      const { data, error } = await supabase.storage.from(bucketForDocument(x)).download(x.file_path);
      if (error || !data) { missing.push(`${folder}/${name}`); return; }
      zip.file(uniquePath(used, folder, name), data);
    }));
  }
  if (missing.length) zip.file("Files that could not be included.txt", missing.join("\n"));
  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
  return { blob, filename: report.filename.replace(/\.pdf$/, ".zip"), fileCount: docs.length - missing.length, missingCount: missing.length };
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
