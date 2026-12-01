import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore } from "lucide-react";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import type { PropertyLite } from "@/hooks/useCurrentProperty";

const fmt = (d?: string | null) => (d ? new Date(d.length === 10 ? d + "T00:00:00" : d).toLocaleDateString() : null);

/** Banner on a seller's private Sold copy: handover record + sold-archive toggle. */
export default function SoldBanner({ property }: { property: PropertyLite }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const { data: handover } = useQuery({
    queryKey: ["sold_handover", property.id],
    queryFn: async () => {
      const { data } = await supabase
        .from("property_transfers")
        .select("to_email, accepted_at")
        .eq("sold_copy_property_id", property.id)
        .maybeSingle();
      return data;
    },
  });

  const archived = !!property.archived_at;
  const toggleArchive = async () => {
    setBusy(true);
    const { error } = await supabase
      .from("properties")
      .update({ archived_at: archived ? null : new Date().toISOString() })
      .eq("id", property.id);
    setBusy(false);
    if (error) return toast({ title: "Couldn't update", description: error.message, variant: "destructive" });
    toast({ title: archived ? "Moved back to your homes" : "Moved to your sold archive" });
    qc.invalidateQueries({ queryKey: ["reachable_properties"] });
  };

  return (
    <div className="mb-4 flex flex-col gap-3 rounded-lg border border-accent/40 bg-accent/10 px-4 py-3 font-body text-sm sm:flex-row sm:items-center sm:justify-between">
      <div>
        <span className="mr-2 rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold uppercase text-accent-foreground">Sold</span>
        <span className="font-semibold">{fmt(property.sold_date) ? `Sold on ${fmt(property.sold_date)}.` : "Sold."}</span>{" "}
        {handover?.accepted_at && <>Handed over to {handover.to_email} on {fmt(handover.accepted_at)}. </>}
        This is your private copy. You can still edit it, add receipts and download files for taxes.
        {archived && <span className="ml-1 italic text-muted-foreground">(In your sold archive)</span>}
      </div>
      <Button size="sm" variant="outline" onClick={toggleArchive} disabled={busy} className="shrink-0">
        {archived ? <ArchiveRestore className="mr-2 h-4 w-4" /> : <Archive className="mr-2 h-4 w-4" />}
        {archived ? "Unarchive" : "Move to sold archive"}
      </Button>
    </div>
  );
}
