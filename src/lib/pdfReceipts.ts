/**
 * Shared receipt-appendix engine for report PDFs (Buyer Packet, Cost Basis Report).
 * Loads receipt files, embeds them after a jsPDF front section with divider bands,
 * resolves two-pass page references and adds clickable link annotations.
 */
import { supabase } from "@/integrations/supabase/client";
import { FILE_BUCKETS, pdfSafe } from "@/lib/buyerSafe";

export type ReceiptFile = { bucket: string; path: string; name: string };
export type ReceiptLineRef = { n: number; num: string };
export type ReceiptGroup<L extends ReceiptLineRef = ReceiptLineRef, F extends ReceiptFile = ReceiptFile> = {
  key: string; file: F; ext: string; lines: L[];
  kind: "pdf" | "image" | "other"; pages: number; startPage: number;
  src?: any; jpg?: { bytes: Uint8Array; w: number; h: number }; raw?: Blob; failed?: boolean;
};
export type FrontLink = { page: number; x: number; y: number; w: number; h: number; target: number };
export type Front = { bytes: ArrayBuffer; pages: number; sections: Record<string, number>; links: FrontLink[] };
export type FrontRefs = { sections: Record<string, number> | null; final: boolean };

export const extOf = (name: string) => (name.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();

/** One group per distinct file; lines sorted by register number. */
export function makeGroup<L extends ReceiptLineRef, F extends ReceiptFile>(file: F, lines: L[]): ReceiptGroup<L, F> {
  const ext = extOf(file.name) || extOf(file.path);
  const kind: ReceiptGroup["kind"] = ext === "pdf" ? "pdf" : ["jpg", "jpeg", "png", "webp", "gif"].includes(ext) ? "image" : "other";
  return { key: `${file.bucket}|${file.path}`, file, ext, lines: [...lines].sort((a, b) => a.n - b.n), kind, pages: 1, startPage: 0 };
}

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

export async function loadReceipts(groups: ReceiptGroup<any, any>[], keepRaw: boolean, onProgress?: (m: string) => void, label = "Adding receipts") {
  const { PDFDocument } = await import("pdf-lib");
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
    onProgress?.(`${label} ${Math.min(groups.length, i + 6)} / ${groups.length}`);
  }
}

/** Builds the front twice (or three times) until page numbers settle, assigning appendix start pages in order. */
export async function layoutFront(build: (refs: FrontRefs) => Promise<Front>, groups: ReceiptGroup<any, any>[]): Promise<Front> {
  let front = await build({ sections: null, final: false });
  const assign = (N: number) => { let p = N + 1; for (const g of groups) { g.startPage = p; p += g.pages; } };
  assign(front.pages);
  let sections = { ...front.sections };
  for (let attempt = 0; attempt < 2; attempt++) {
    const next = await build({ sections, final: true });
    if (next.pages === front.pages && JSON.stringify(next.sections) === JSON.stringify(sections)) { front = next; break; }
    front = next; sections = { ...next.sections }; assign(next.pages);
    if (attempt === 1) front = await build({ sections, final: true });
  }
  return front;
}

/** Appends receipts after the front, adds links and footers. Returns the finished PDF bytes. */
export async function assembleWithReceipts(opts: {
  front: Front; groups: ReceiptGroup<any, any>[]; divider: (g: ReceiptGroup<any, any>) => string;
  footer: string; bandRight?: string; placeholder?: (name: string) => string;
}): Promise<Uint8Array> {
  const { front, groups } = opts;
  const { PDFDocument, StandardFonts, rgb, PDFName, PDFArray } = await import("pdf-lib");
  const out = await PDFDocument.load(front.bytes);
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(30 / 255, 41 / 255, 59 / 255);
  const fit = (s: string, f: any, size: number, w: number) => { let x = s; while (x && f.widthOfTextAtSize(x, size) > w) x = x.slice(0, -2); return x.length < s.length ? x + "..." : x; };
  const right = opts.bandRight ? pdfSafe(opts.bandRight) : "";
  const band = (page: any, text: string) => {
    const { width, height } = page.getSize();
    page.drawRectangle({ x: 0, y: height - 26, width, height: 26, color: navy });
    const rw = right ? font.widthOfTextAtSize(right, 7) + 16 : 0;
    page.drawText(fit(text, bold, 9, width - 40 - rw), { x: 20, y: height - 17, size: 9, font: bold, color: rgb(1, 1, 1) });
    if (right) page.drawText(right, { x: width - 20 - font.widthOfTextAtSize(right, 7), y: height - 16, size: 7, font, color: rgb(217 / 255, 151 / 255, 38 / 255) });
  };
  const note = opts.placeholder || ((name: string) => `Original file '${name}' is included in the receipts zip.`);
  const placeholder = (name: string, text: string) => {
    const page = out.addPage([612, 792]); band(page, text);
    page.drawText(pdfSafe(fit(note(name), font, 11, 532)), { x: 40, y: 700, size: 11, font, color: rgb(0.3, 0.3, 0.3) });
    return page;
  };
  for (const g of groups) {
    const text = opts.divider(g);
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
  const footer = pdfSafe(opts.footer);
  pages.forEach((p, i) => {
    const { width } = p.getSize();
    p.drawText(footer, { x: 30, y: 16, size: 6.5, font, color: rgb(0.45, 0.45, 0.45) });
    p.drawText(`Page ${i + 1} of ${total}`, { x: width - 30 - font.widthOfTextAtSize(`Page ${i + 1} of ${total}`, 7), y: 16, size: 7, font, color: rgb(0.45, 0.45, 0.45) });
  });
  return out.save();
}
