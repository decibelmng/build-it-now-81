import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DateField } from "@/components/ui/date-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Trash2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { splitError, type SplitLine } from "@/lib/maintenanceRules";

type Props = { log: any | null; onClose: () => void };

const SplitLogDialog = ({ log, onClose }: Props) => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [lines, setLines] = useState<SplitLine[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!log) return;
    const date = log.completed_date || log.scheduled_date || "";
    setLines([
      { title: log.title, cost: log.cost != null ? String(log.cost) : "", completed_date: date, expense_type: log.expense_type === "capital_improvement" ? "capital_improvement" : "repair" },
      { title: "", cost: "", completed_date: date, expense_type: "repair" },
    ]);
  }, [log]);

  const original = Number(log?.cost || 0);
  const sum = lines.reduce((s, l) => s + (Number(l.cost) || 0), 0);
  const error = splitError(lines, original);
  const update = (i: number, patch: Partial<SplitLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const save = async () => {
    if (!log || error) return;
    setSaving(true);
    const { error: err } = await supabase.rpc("split_maintenance_log", {
      p_log_id: log.id,
      p_lines: lines.map((l) => ({ ...l, cost: Number(l.cost) })) as any,
    });
    setSaving(false);
    if (err) { toast({ title: "Could not split entry", description: err.message, variant: "destructive" }); return; }
    for (const key of ["maintenance_logs", "maintenance_logs_overview", "cost_basis_summary", "cost_basis_improvements_chart", "property_timeline", "doc_counts_maintenance", "linked_documents"]) {
      qc.invalidateQueries({ queryKey: [key] });
    }
    toast({ title: `Split into ${lines.length} entries` });
    onClose();
  };

  return (
    <Dialog open={!!log} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">Split entry</DialogTitle>
          <DialogDescription className="font-body">
            Break "{log?.title}" into separate improvement and maintenance lines. Each line keeps the vendor, category and attachments.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 rounded-lg border border-border/50 p-3">
              <div className="col-span-12 sm:col-span-5 space-y-1">
                <Label className="font-body text-xs">Title</Label>
                <Input aria-label={`Line ${i + 1} title`} value={l.title} onChange={(e) => update(i, { title: e.target.value })} className="font-body h-9" />
              </div>
              <div className="col-span-4 sm:col-span-2 space-y-1">
                <Label className="font-body text-xs">Cost ($)</Label>
                <Input aria-label={`Line ${i + 1} cost`} type="number" step="0.01" value={l.cost} onChange={(e) => update(i, { cost: e.target.value })} className="font-body h-9" />
              </div>
              <div className="col-span-8 sm:col-span-5 space-y-1">
                <Label className="font-body text-xs">Date completed</Label>
                <DateField value={l.completed_date} onChange={(v) => update(i, { completed_date: v })} className="font-body" />
              </div>
              <div className="col-span-10 space-y-1">
                <Label className="font-body text-xs">Expense type</Label>
                <Select value={l.expense_type} onValueChange={(v) => update(i, { expense_type: v as SplitLine["expense_type"] })}>
                  <SelectTrigger aria-label={`Line ${i + 1} expense type`} className="font-body h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="capital_improvement">Capital Improvement</SelectItem>
                    <SelectItem value="repair">Repair/Maintenance</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="col-span-2 flex items-end justify-end">
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${i + 1}`} disabled={lines.length <= 2}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="font-body text-xs"
            onClick={() => setLines((ls) => [...ls, { title: "", cost: "", completed_date: ls[0]?.completed_date || "", expense_type: "repair" }])}>
            <Plus className="mr-1 h-3 w-3" /> Add line
          </Button>
          <p className={`font-body text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>
            ${sum.toFixed(2)} of ${original.toFixed(2)}{error ? ` — ${error}` : " — adds up"}
          </p>
          <Button className="w-full rounded-full bg-accent text-accent-foreground hover:bg-accent/90 font-body font-semibold" disabled={!!error || saving} onClick={save}>
            {saving ? "Splitting..." : "Split entry"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default SplitLogDialog;
