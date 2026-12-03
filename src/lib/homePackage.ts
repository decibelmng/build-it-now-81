import { downloadFile, generateBuyerPacket, type BuyerData } from "@/lib/buyerPacket";
import { bucketFor, entryDate, pdfSafe } from "@/lib/buyerSafe";

/** Same bucket rule the document viewer uses. */
export const bucketForDocument = bucketFor;

const clean = (s: string) => {
  const n = s.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim() || "file";
  if (n.length <= 90) return n;
  const ext = n.match(/\.[a-z0-9]{1,5}$/i)?.[0] || "";
  return n.slice(0, 90 - ext.length).trim() + ext;
};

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

/** Buyer zip: same buyer-safe rules and numbering as the Buyer Packet PDF. */
export async function generateHomePackage(
  data: BuyerData, includedIds: Set<string>, opts: { includeCosts: boolean }, onProgress?: (m: string) => void,
) {
  const packet = await generateBuyerPacket(data, includedIds, { ...opts, keepRawFiles: true }, onProgress);
  const { reg } = packet;
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  const used = new Set<string>();
  const missing: string[] = [];
  zip.file("00 Buyer Packet.pdf", packet.blob);

  const fileNames = new Map<string, string>();
  for (const g of reg.groups) {
    const l = g.lines[0];
    const vendor = l.contact?.company || l.contact?.name || l.log.contact_name_snapshot;
    const ext = g.ext ? "." + g.ext : "";
    const label = `${vendor && !l.log.title.toLowerCase().startsWith(vendor.toLowerCase()) ? `${vendor} - ` : ""}${l.log.title}`;
    const name = `${l.num.slice(1)} ${label.slice(0, 85 - ext.length).trim()}${ext}`;
    if (!g.raw) { missing.push(`Receipts/${g.file.name}`); continue; }
    const path = uniquePath(used, "Receipts", name);
    zip.file(path, g.raw);
    fileNames.set(g.key, path.slice("Receipts/".length));
    g.raw = undefined;
  }

  type F = { bucket: string; path: string; folder: string; name: string };
  const extra: F[] = [];
  for (const i of data.items) for (const a of i.home_item_attachments || []) {
    if (a.file_path) extra.push({ bucket: "home-item-attachments", path: a.file_path, folder: `Appliances and systems/${clean(i.name)}`, name: a.file_name });
  }
  for (const d of reg.unattached) extra.push({ bucket: d.bucket, path: d.path, folder: "Permits, manuals and warranties", name: d.name });
  const seen = new Set<string>();
  const unique = extra.filter((f) => !seen.has(`${f.bucket}|${f.path}`) && seen.add(`${f.bucket}|${f.path}`));
  for (let i = 0; i < unique.length; i += 6) {
    await Promise.all(unique.slice(i, i + 6).map(async (f) => {
      const blob = await downloadFile(f.bucket, f.path);
      if (!blob) { missing.push(`${f.folder}/${f.name}`); return; }
      zip.file(uniquePath(used, f.folder, f.name), blob);
    }));
    onProgress?.(`Adding other files ${Math.min(unique.length, i + 6)} / ${unique.length}`);
  }

  const rows = [["#", "Date", "Project", "Area", "Type", "Contractor", "Phone", "Email", ...(opts.includeCosts ? ["Cost"] : []), "Buyer note", "Receipt file(s)"].map(csvCell).join(",")];
  for (const l of reg.lines) {
    rows.push([l.num, entryDate(l.log), l.log.title, l.area, l.log.scope === "routine" ? "Maintenance" : l.log.scope === "major_repair" ? "Major repair" : "Improvement",
      l.contact?.company || l.contact?.name || l.log.contact_name_snapshot || "", l.contact?.phone || "", l.contact?.email || "",
      ...(opts.includeCosts ? [l.log.cost ?? ""] : []), l.log.buyer_note || "",
      l.groups.map((g) => fileNames.get(g.key)).filter(Boolean).join("; ") || "Pending"].map(csvCell).join(","));
  }
  zip.file("Improvement register.csv", rows.join("\n"));
  const failedInPdf = reg.groups.filter((g) => g.failed).map((g) => `Receipts/${g.file.name}`);
  const allMissing = [...new Set([...missing, ...failedInPdf])].map(pdfSafe);
  if (allMissing.length) zip.file("Files that could not be included.txt", allMissing.join("\n"));

  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
  return { blob, filename: packet.filename.replace(/\.pdf$/, ".zip"), fileCount: reg.groups.length + unique.length - allMissing.length, missingCount: allMissing.length };
}
