import { useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { generateBasisPackage, generateBasisReport, loadBasisData } from "@/lib/basisReport";

const download = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** Runs the Cost Basis & Sale Report export (PDF or ZIP) with progress toasts. */
export function useBasisReportExport() {
  const { toast } = useToast();
  const [busy, setBusy] = useState<"pdf" | "zip" | null>(null);
  const run = async (propertyId: string, mode: "pdf" | "zip") => {
    if (!propertyId || busy) return;
    setBusy(mode);
    const title = "Building cost basis report";
    const t = toast({ title, description: "Loading records" });
    const progress = (m: string) => t.update({ id: t.id, title, description: m });
    try {
      const data = await loadBasisData(propertyId);
      if (mode === "pdf") {
        const r = await generateBasisReport(data, {}, progress);
        download(r.blob, r.filename);
        t.update({ id: t.id, title: "Cost basis report ready", description: `${r.reg.lines.length} improvements, ${r.reg.groups.length} receipts.` });
      } else {
        const r = await generateBasisPackage(data, progress);
        download(r.blob, r.filename);
        t.update({ id: t.id, title: "Report + receipts ready", description: `${r.receipts} receipts${r.missingCount ? `, ${r.missingCount} could not be added` : ""}.` });
      }
    } catch (e: any) {
      t.update({ id: t.id, title: "Cost basis report failed", description: e.message, variant: "destructive" });
    } finally { setBusy(null); }
  };
  return { run, busy };
}
