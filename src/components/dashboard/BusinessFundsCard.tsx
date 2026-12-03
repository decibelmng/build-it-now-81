import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Briefcase } from "lucide-react";
import { formatDateOnly } from "@/lib/dateOnly";
import { businessFundsSubtotal, isBusinessFunded } from "@/lib/maintenanceRules";

const fmt = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Lists completed improvements paid with business funds so the CPA can confirm they weren't deducted elsewhere. */
const BusinessFundsCard = ({ propertyId, year }: { propertyId: string; year?: number }) => {
  const [params, setParams] = useSearchParams();
  const filter = params.get("paid") || "all";

  const { data: logs = [] } = useQuery({
    queryKey: ["business_funded_logs", propertyId, year ?? "all"],
    queryFn: async () => {
      let q = supabase.from("maintenance_logs")
        .select("id, title, cost, completed_date, scheduled_date, paid_with, paid_with_last4, expense_type")
        .eq("property_id", propertyId).eq("status", "completed").eq("expense_type", "capital_improvement")
        .in("paid_with", ["business", "mixed"]);
      if (year) q = q.gte("completed_date", `${year}-01-01`).lte("completed_date", `${year}-12-31`);
      const { data, error } = await q.order("completed_date", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const shown = logs.filter((l: any) => filter === "all" || l.paid_with === filter);
  if (logs.length === 0) return null;

  return (
    <Card className="mb-6 border-accent/40">
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-accent" />
            <h3 className="font-display text-base font-semibold">Paid with business funds — verify not deducted elsewhere</h3>
          </div>
          <Select value={filter} onValueChange={(v) => { const p = new URLSearchParams(params); v === "all" ? p.delete("paid") : p.set("paid", v); setParams(p, { replace: true }); }}>
            <SelectTrigger aria-label="Paid with filter" className="h-8 w-40 font-body text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Business + Mixed</SelectItem>
              <SelectItem value="business">Business only</SelectItem>
              <SelectItem value="mixed">Mixed only</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <ul className="divide-y divide-border/50 font-body text-sm">
          {shown.map((l: any) => (
            <li key={l.id} className="flex items-center justify-between py-1.5">
              <span>{l.title} <span className="text-xs text-muted-foreground">· {formatDateOnly(l.completed_date || l.scheduled_date)}</span>
                <Badge variant="outline" className="ml-2 text-[10px] capitalize">{l.paid_with}{l.paid_with_last4 ? ` ··${l.paid_with_last4}` : ""}</Badge>
              </span>
              <span className="font-medium">{fmt(Number(l.cost || 0))}</span>
            </li>
          ))}
        </ul>
        <div className="flex justify-between border-t border-border/50 pt-2 font-body text-sm font-semibold">
          <span>Subtotal{year ? ` (${year})` : ""}</span>
          <span data-testid="business-funds-subtotal">{fmt(businessFundsSubtotal(shown.filter((l: any) => isBusinessFunded(l.paid_with))))}</span>
        </div>
        <p className="font-body text-xs text-muted-foreground">These still count in your cost basis. Ask your CPA to confirm none were also written off as business expenses.</p>
      </CardContent>
    </Card>
  );
};

export default BusinessFundsCard;
