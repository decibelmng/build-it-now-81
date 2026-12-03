import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { formatDateOnly } from "@/lib/dateOnly";
import { isIncludedByDefault, entryDate } from "@/lib/buyerSafe";
import { generateBuyerPacket, loadBuyerData, receiptCounts, type BuyerLog } from "@/lib/buyerPacket";
import { generateHomePackage } from "@/lib/homePackage";

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const GROUPS: { key: string; label: string; test: (l: BuyerLog) => boolean }[] = [
  { key: "cap", label: "Capital improvements", test: (l) => l.scope !== "routine" && l.scope !== "major_repair" },
  { key: "major", label: "Major repairs", test: (l) => l.scope === "major_repair" },
  { key: "maint", label: "Maintenance", test: (l) => l.scope === "routine" },
];

const NoteInput = ({ log, onSaved }: { log: BuyerLog; onSaved: (v: string | null) => void }) => {
  const [v, setV] = useState(log.buyer_note || "");
  const { toast } = useToast();
  return (
    <Input value={v} onChange={(e) => setV(e.target.value)} placeholder="Buyer note" aria-label={`Buyer note for ${log.title}`} className="h-8 font-body text-xs"
      onBlur={async () => {
        const next = v.trim() || null;
        if (next === (log.buyer_note || null)) return;
        const { error } = await supabase.from("maintenance_logs").update({ buyer_note: next }).eq("id", log.id);
        if (error) toast({ title: "Note not saved", description: error.message, variant: "destructive" });
        else onSaved(next);
      }} />
  );
};

const download = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
};

export default function BuyerPacketDialog({ propertyId, mode, open, onOpenChange }: { propertyId: string; mode: "pdf" | "zip"; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["buyer-packet-data", propertyId], queryFn: () => loadBuyerData(propertyId), enabled: open && !!propertyId });
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [includeCosts, setIncludeCosts] = useState(true);
  const [includeRoutine, setIncludeRoutine] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (data) setChecked(Object.fromEntries(data.logs.map((l) => [l.id, isIncludedByDefault(l)])));
  }, [data]);

  const counts = useMemo(() => (data ? receiptCounts(data) : new Map<string, number>()), [data]);
  const isOn = (l: BuyerLog) => !!checked[l.id] && (l.scope !== "routine" || includeRoutine);
  const included = (data?.logs || []).filter(isOn);
  const total = included.reduce((s, l) => s + (Number(l.cost) || 0), 0);
  const contacts = useMemo(() => new Map((data?.contacts || []).map((c) => [c.id, c])), [data]);

  const generate = async () => {
    if (!data) return;
    setBusy("Starting");
    const t = toast({ title: "Building buyer packet", description: "Loading receipts" });
    const progress = (m: string) => { setBusy(m); t.update({ id: t.id, title: "Building buyer packet", description: m }); };
    try {
      const changes = data.logs.filter((l) => isIncludedByDefault(l) !== !!checked[l.id]);
      await Promise.all(changes.map((l) => supabase.from("maintenance_logs").update({ include_in_buyer_packet: !!checked[l.id] }).eq("id", l.id)));
      const ids = new Set(included.map((l) => l.id));
      if (mode === "pdf") {
        const r = await generateBuyerPacket(data, ids, { includeCosts }, progress);
        download(r.blob, r.filename);
        t.update({ id: t.id, title: "Buyer packet ready", description: `${r.reg.lines.length} entries, ${r.reg.groups.length} receipts.` });
      } else {
        const r = await generateHomePackage(data, ids, { includeCosts }, progress);
        download(r.blob, r.filename);
        t.update({ id: t.id, title: "Buyer packet + receipts ready", description: `${r.fileCount} files${r.missingCount ? `, ${r.missingCount} could not be added` : ""}.` });
      }
      qc.invalidateQueries({ queryKey: ["buyer-packet-data", propertyId] });
      qc.invalidateQueries({ queryKey: ["maintenance_logs"] });
      onOpenChange(false);
    } catch (e: any) {
      t.update({ id: t.id, title: "Buyer packet failed", description: e.message, variant: "destructive" });
    } finally { setBusy(null); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="flex max-h-[90vh] max-w-5xl flex-col">
        <DialogHeader>
          <DialogTitle className="font-display">Choose what buyers see</DialogTitle>
          <DialogDescription className="font-body">Tick the work to include and add a short note buyers will read instead of your private description.</DialogDescription>
        </DialogHeader>
        <div className="-mx-6 flex-1 overflow-y-auto px-6">
          {isLoading && <p className="py-8 text-center font-body text-sm text-muted-foreground">Loading your log…</p>}
          {error && <p className="py-8 text-center font-body text-sm text-destructive">{(error as Error).message}</p>}
          {data && GROUPS.map((g) => {
            const rows = data.logs.filter(g.test).sort((a, b) => entryDate(b).localeCompare(entryDate(a)));
            if (!rows.length) return null;
            const routineOff = g.key === "maint" && !includeRoutine;
            return (
              <section key={g.key} className="mb-5">
                <h4 className="mb-2 font-display text-base font-semibold">{g.label} <span className="font-body text-xs font-normal text-muted-foreground">({rows.length})</span></h4>
                {routineOff && <p className="mb-2 font-body text-xs text-muted-foreground">Turn on "Include routine maintenance" below to add these.</p>}
                <div className="divide-y rounded-lg border">
                  {rows.map((l) => {
                    const c = l.contact_id ? contacts.get(l.contact_id) : null;
                    const n = counts.get(l.id) || 0;
                    return (
                      <div key={l.id} className={`grid grid-cols-[auto_90px_1fr_90px] items-start gap-3 p-2 md:grid-cols-[auto_90px_1.2fr_1fr_90px] ${routineOff ? "opacity-50" : ""}`}>
                        <Checkbox checked={!!checked[l.id]} disabled={routineOff} aria-label={`Include ${l.title}`} className="mt-1"
                          onCheckedChange={(v) => setChecked((s) => ({ ...s, [l.id]: !!v }))} />
                        <span className="pt-0.5 font-body text-xs text-muted-foreground">{formatDateOnly(entryDate(l))}</span>
                        <div className="min-w-0 font-body text-sm">
                          <div className="font-medium">{l.title}</div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            {c?.company || c?.name || l.contact_name_snapshot || "Owner"}
                            {n ? <span>{n} receipt{n === 1 ? "" : "s"}</span> : <Badge variant="outline" className="border-accent text-accent">No receipt</Badge>}
                          </div>
                          <div className="mt-1 md:hidden"><NoteInput log={l} onSaved={(v) => { l.buyer_note = v; }} /></div>
                        </div>
                        <div className="hidden md:block"><NoteInput log={l} onSaved={(v) => { l.buyer_note = v; }} /></div>
                        <span className="pt-0.5 text-right font-body text-sm">{l.cost != null ? money(Number(l.cost)) : "—"}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        <DialogFooter className="flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-5 font-body text-sm">
            <span className="font-semibold">{included.length} included · {money(total)}</span>
            <label className="flex items-center gap-2"><Switch checked={includeCosts} onCheckedChange={setIncludeCosts} aria-label="Show costs" /> Show costs</label>
            <label className="flex items-center gap-2"><Switch checked={includeRoutine} onCheckedChange={setIncludeRoutine} aria-label="Include routine maintenance" /> Include routine maintenance</label>
          </div>
          <Button onClick={generate} disabled={!data || !!busy || !included.length} className="rounded-full bg-accent text-accent-foreground hover:bg-accent/90 font-body">
            {busy || (mode === "pdf" ? "Generate PDF" : "Generate PDF + ZIP")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
