import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Home } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

type Incoming = { id: string; created_at: string; property: { name: string; address: string; city: string | null } | null };

/** Shows homes being handed to the signed-in user and lets them accept. */
export default function IncomingTransfers() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: ["incoming_transfers"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("accept-transfer", { body: { action: "list" } });
      if (error) throw error;
      return (data?.transfers ?? []) as Incoming[];
    },
  });
  if (!data?.length) return null;

  const accept = async (id: string) => {
    setBusy(id);
    const { data: res, error } = await supabase.functions.invoke("accept-transfer", { body: { action: "accept", transfer_id: id } });
    setBusy(null);
    if (error || res?.error) return toast({ title: "Couldn't accept the home", description: res?.error ?? error?.message, variant: "destructive" });
    toast({ title: "The home is yours", description: `${res.copied} files copied to your account${res.failed ? `, ${res.failed} couldn't be copied` : ""}.` });
    await qc.invalidateQueries({ queryKey: ["reachable_properties"] });
    qc.invalidateQueries({ queryKey: ["incoming_transfers"] });
    nav("/");
  };

  return (
    <div className="mb-6 space-y-3 rounded-lg border border-accent/40 bg-accent/10 p-4">
      <h2 className="font-display text-lg">A home is being handed to you</h2>
      {data.map((t) => (
        <div key={t.id} className="flex flex-col gap-2 rounded-md bg-background p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 font-body text-sm">
            <Home className="h-4 w-4 text-accent" />
            <span className="font-semibold">{t.property?.name ?? "Home"}</span>
            <span className="text-muted-foreground">{[t.property?.address, t.property?.city].filter(Boolean).join(", ")}</span>
          </div>
          <Button size="sm" onClick={() => accept(t.id)} disabled={busy === t.id}>
            {busy === t.id ? "Copying records and files..." : "Accept home"}
          </Button>
        </div>
      ))}
    </div>
  );
}
