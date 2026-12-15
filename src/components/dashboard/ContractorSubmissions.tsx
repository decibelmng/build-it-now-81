import { useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CheckCircle2, XCircle, Clock, Eye, UserPlus, Download, Home } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { indexContractorSubmissionFiles } from "@/lib/documentIndexing";
import LinkedDocuments from "@/components/dashboard/documents/LinkedDocuments";
import ExpenseTypeField from "@/components/dashboard/ExpenseTypeField";
import { matchLogToComponent } from "@/lib/componentMatcher";
import { SERVICE_CATEGORY_TO_SYSTEM } from "@/lib/homeSystemsRegistry";
import ComponentUpdateSheet from "@/components/dashboard/ComponentUpdateSheet";
import PropertyFilterBar from "@/components/dashboard/PropertyFilterBar";
import { useCurrentProperty } from "@/hooks/useCurrentProperty";
import { formatDateOnly } from "@/lib/dateOnly";

const statusConfig: Record<string, { label: string; icon: React.ElementType; variant: "default" | "secondary" | "destructive" }> = {
  pending: { label: "Pending", icon: Clock, variant: "secondary" },
  approved: { label: "Approved", icon: CheckCircle2, variant: "default" },
  rejected: { label: "Rejected", icon: XCircle, variant: "destructive" },
};

const ContractorSubmissions = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<any>(null);
  const [tab, setTab] = useState("pending");
  const [overrideExpenseType, setOverrideExpenseType] = useState<string | null>(null);
  const [componentUpdateData, setComponentUpdateData] = useState<any>(null);
  const { selectedPropertyId } = useCurrentProperty();

  const { data: submissions = [] } = useQuery({
    queryKey: ["contractor_submissions", user?.id],
    queryFn: async () => {
      // Get all submissions through the user's access links
      const { data, error } = await supabase
        .from("contractor_submissions")
        .select("*, contractor_access_links!inner(user_id, property_id, label)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!user,
  });

  const { data: properties = [] } = useQuery({
    queryKey: ["properties", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("properties").select("id, name, address");
      if (error) throw error;
      return data;
    },
    enabled: !!user,
  });

  const updateStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const { error } = await supabase
        .from("contractor_submissions")
        .update({ status, reviewed_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["contractor_submissions"] }),
  });

  // Fetch components for matching
  const { data: allComponents = [] } = useQuery({
    queryKey: ["home_items_for_match", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("home_items")
        .select("id, name, category, item_type, system_key")
        .eq("item_type", "home_component")
        .or("is_active.is.null,is_active.eq.true")
        .eq("status", "active");
      if (error) throw error;
      return data || [];
    },
    enabled: !!user,
  });

  const approveAndCreateLog = useMutation({
    mutationFn: async (submission: any) => {
      // Validate key fields from contractor submission
      if (!submission.service_description?.trim() && !submission.service_category?.trim()) {
        throw new Error("Submission has no description or category");
      }
      if (!submission.property_id) {
        throw new Error("Submission has no property");
      }
      // Update submission status
      const { error: updateError } = await supabase
        .from("contractor_submissions")
        .update({ status: "approved", reviewed_at: new Date().toISOString() })
        .eq("id", submission.id);
      if (updateError) throw updateError;

      // Map service category to system key and maintenance category
      const systemKey = SERVICE_CATEGORY_TO_SYSTEM[submission.service_category] || null;
      const categoryMap: Record<string, string> = {
        "HVAC": "hvac", "Plumbing": "plumbing", "Electrical": "electrical",
        "Roofing": "roofing", "Landscaping": "landscaping", "Appliance Repair": "appliance",
        "General Maintenance": "general", "Painting": "general", "Pest Control": "general", "Other": "general",
      };

      const finalExpenseType = overrideExpenseType ?? submission.expense_type ?? "repair";
      const logCategory = categoryMap[submission.service_category] || "general";
      const logTitle = `${submission.service_category} — ${submission.contractor_company_name}`;
      const logDesc = submission.service_description +
        (submission.warranty_info ? `\n\nWarranty: ${submission.warranty_info}` : "") +
        (submission.notes ? `\n\nNotes: ${submission.notes}` : "") +
        `\n\n[Submitted by contractor: ${submission.contractor_contact_name}, ${submission.contractor_company_name}]`;

      // Try to match to a component
      const match = matchLogToComponent(logTitle, logDesc, logCategory, allComponents);
      const componentId = match.confidence >= 0.6 ? match.componentId : null;

      const { data: newLog, error: logError } = await supabase.from("maintenance_logs").insert({
        property_id: submission.property_id,
        user_id: user!.id,
        title: logTitle,
        description: logDesc,
        category: logCategory,
        cost: submission.cost,
        expense_type: finalExpenseType,
        scheduled_date: submission.service_date,
        completed_date: submission.service_date,
        status: "completed",
        scope: "routine",
        image_url: submission.photos?.[0] || null,
        component_id: componentId,
        system_key: systemKey,
      }).select("id").single();
      if (logError) throw logError;

      // Insert junction rows for matched component
      if (componentId && newLog) {
        await supabase.from("maintenance_log_components").insert({
          log_id: newLog.id,
          component_id: componentId,
        });
      }

      // Update system_key on submission
      if (systemKey) {
        await supabase.from("contractor_submissions")
          .update({ system_key: systemKey } as any)
          .eq("id", submission.id);
      }

      // If add_to_contacts, add the contractor as a contact (with validation)
      let contactId: string | null = null;
      if (submission.add_to_contacts) {
        if (!submission.contractor_contact_name?.trim()) {
          console.warn("Contractor contact name missing, skipping contact creation");
        } else {
          const { data: newContact } = await supabase.from("home_contacts").insert({
            property_id: submission.property_id,
            user_id: user!.id,
            name: submission.contractor_contact_name.trim(),
            company: submission.contractor_company_name?.trim() || null,
            email: submission.contractor_email || null,
            phone: submission.contractor_phone || null,
            role: "contractor",
          }).select("id").single();
          contactId = newContact?.id || null;
        }
      }

      // Auto-index contractor submission files into documents table
      await indexContractorSubmissionFiles({
        submission: { ...submission, system_key: systemKey },
        user_id: user!.id,
        contact_id: contactId,
      });

      // Return data for ComponentUpdateSheet
      return { componentId, match, submission };
    },
    onSuccess: (result, submission) => {
      queryClient.invalidateQueries({ queryKey: ["contractor_submissions"] });
      queryClient.invalidateQueries({ queryKey: ["maintenance"] });
      queryClient.invalidateQueries({ queryKey: ["contacts"] });
      toast({
        title: "Submission approved!",
        description: submission.add_to_contacts
          ? "Added to maintenance log and contacts."
          : "Added to maintenance log.",
      });
      setSelected(null);

      // Show ComponentUpdateSheet if we matched a component
      if (result?.componentId && result.match.confidence >= 0.6) {
        const comp = allComponents.find((c: any) => c.id === result.componentId);
        if (comp) {
          setComponentUpdateData({
            componentId: result.componentId,
            componentType: comp.name,
            confidence: result.match.confidence,
            isNewComponent: false,
            logTitle: `${submission.service_category} — ${submission.contractor_company_name}`,
            logCategory: submission.service_category.toLowerCase(),
            logCost: submission.cost,
            logDate: submission.service_date,
            propertyId: submission.property_id,
          });
        }
      }
    },
    onError: () => toast({ title: "Error", description: "Failed to approve submission", variant: "destructive" }),
  });

  const reject = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("contractor_submissions")
        .update({ status: "rejected", reviewed_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["contractor_submissions"] });
      toast({ title: "Submission rejected" });
      setSelected(null);
    },
  });

  const getPropertyName = (pid: string) => properties.find((p) => p.id === pid)?.name || "Unknown";
  const scoped = selectedPropertyId
    ? submissions.filter((s: any) => s.property_id === selectedPropertyId || s.contractor_access_links?.property_id === selectedPropertyId)
    : [];
  const filtered = scoped.filter((s: any) => s.status === tab);
  const pendingCount = scoped.filter((s: any) => s.status === "pending").length;

  const getSignedUrl = async (path: string) => {
    const { data } = await supabase.storage.from("contractor-uploads").createSignedUrl(path, 3600);
    return data?.signedUrl;
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold">Contractor Submissions</h2>
        <p className="text-sm text-muted-foreground">
          Review service logs submitted by contractors.
          {pendingCount > 0 && <Badge variant="secondary" className="ml-2">{pendingCount} pending</Badge>}
        </p>
      </div>



      

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="pending" className="gap-1">
            Pending {pendingCount > 0 && <Badge variant="secondary" className="h-5 px-1.5 text-xs">{pendingCount}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="approved">Approved</TabsTrigger>
          <TabsTrigger value="rejected">Rejected</TabsTrigger>
        </TabsList>

        <TabsContent value={tab} className="mt-4 space-y-3">
          {filtered.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                No {tab} submissions.
              </CardContent>
            </Card>
          ) : (
            filtered.map((sub: any) => {
              const cfg = statusConfig[sub.status] || statusConfig.pending;
              const Icon = cfg.icon;
              return (
                <Card key={sub.id} className="cursor-pointer hover:bg-secondary/30 transition-colors"
                  onClick={() => setSelected(sub)}>
                  <CardContent className="flex items-center gap-4 py-4">
                    <Icon className="h-5 w-5 text-muted-foreground shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <p className="font-medium truncate">{sub.contractor_company_name}</p>
                        <Badge variant={cfg.variant} className="text-xs">{sub.service_category}</Badge>
                        <Badge variant="outline" className="text-xs border-accent/50 bg-accent/10 text-accent-foreground">
                          <Home className="mr-1 h-3 w-3" />{getPropertyName(sub.property_id)}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {sub.contractor_contact_name} · {formatDateOnly(sub.service_date, "MMM d, yyyy")}
                        {sub.cost && ` · $${Number(sub.cost).toFixed(2)}`}
                      </p>
                    </div>
                    <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0"><Eye className="h-4 w-4" /></Button>
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>
      </Tabs>

      {/* Detail Dialog */}
      <Dialog open={!!selected} onOpenChange={(open) => { if (!open) { setSelected(null); setOverrideExpenseType(null); } }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>{selected.service_category} — {selected.contractor_company_name}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div><span className="text-muted-foreground">Contact</span><p className="font-medium">{selected.contractor_contact_name}</p></div>
                  <div><span className="text-muted-foreground">Company</span><p className="font-medium">{selected.contractor_company_name}</p></div>
                  {selected.contractor_email && <div><span className="text-muted-foreground">Email</span><p>{selected.contractor_email}</p></div>}
                  {selected.contractor_phone && <div><span className="text-muted-foreground">Phone</span><p>{selected.contractor_phone}</p></div>}
                  <div><span className="text-muted-foreground">Service Date</span><p>{formatDateOnly(selected.service_date, "MMM d, yyyy")}</p></div>
                  <div><span className="text-muted-foreground">Category</span><p>{selected.service_category}</p></div>
                  {selected.cost && <div><span className="text-muted-foreground">Cost</span><p className="font-medium">${Number(selected.cost).toFixed(2)}</p></div>}
                  <div><span className="text-muted-foreground">Property</span><p>{getPropertyName(selected.property_id)}</p></div>
                </div>

                <div>
                  <span className="text-muted-foreground">Description</span>
                  <p className="mt-1 whitespace-pre-wrap">{selected.service_description}</p>
                </div>

                {selected.warranty_info && (
                  <div>
                    <span className="text-muted-foreground">Warranty</span>
                    <p className="mt-1">{selected.warranty_info}</p>
                  </div>
                )}

                {selected.notes && (
                  <div>
                    <span className="text-muted-foreground">Notes</span>
                    <p className="mt-1">{selected.notes}</p>
                  </div>
                )}

                {selected.photos?.length > 0 && (
                  <div>
                    <span className="text-muted-foreground">Photos ({selected.photos.length})</span>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {selected.photos.map((path: string, i: number) => (
                        <button key={i} className="aspect-square rounded-md bg-secondary overflow-hidden"
                          onClick={async () => { const url = await getSignedUrl(path); if (url) window.open(url, "_blank"); }}>
                          <span className="flex items-center justify-center h-full text-xs text-muted-foreground">Photo {i + 1}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selected.receipt_files?.length > 0 && (
                  <div>
                    <span className="text-muted-foreground">Receipts ({selected.receipt_files.length})</span>
                    <div className="mt-2 space-y-1">
                      {selected.receipt_files.map((path: string, i: number) => (
                        <button key={i} className="flex items-center gap-2 text-accent hover:underline text-xs"
                          onClick={async () => { const url = await getSignedUrl(path); if (url) window.open(url, "_blank"); }}>
                          <Download className="h-3 w-3" /> Receipt {i + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selected.add_to_contacts && (
                  <div className="rounded-lg border border-accent/30 bg-accent/5 p-3 flex items-center gap-2">
                    <UserPlus className="h-4 w-4 text-accent" />
                    <span className="text-xs">This contractor requested to be added to your contacts.</span>
                  </div>
                )}

                {/* Linked Documents */}
                <LinkedDocuments
                  contractorSubmissionId={selected.id}
                  propertyId={selected.property_id}
                  propertyName={getPropertyName(selected.property_id)}
                />

                {selected.status === "pending" && (
                  <div className="space-y-3 pt-2">
                    <ExpenseTypeField
                      value={overrideExpenseType ?? selected.expense_type ?? "repair"}
                      onChange={(v) => setOverrideExpenseType(v)}
                      showTaxNotes={false}
                    />
                    <div className="flex gap-2">
                      <Button className="flex-1" onClick={() => approveAndCreateLog.mutate(selected)}
                        disabled={approveAndCreateLog.isPending}>
                        <CheckCircle2 className="mr-2 h-4 w-4" />Approve
                      </Button>
                      <Button variant="destructive" className="flex-1" onClick={() => reject.mutate(selected.id)}
                        disabled={reject.isPending}>
                        <XCircle className="mr-2 h-4 w-4" />Reject
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      {/* Component Update Sheet for approved submissions */}
      {componentUpdateData && (
        <ComponentUpdateSheet
          open={!!componentUpdateData}
          onOpenChange={(open) => { if (!open) setComponentUpdateData(null); }}
          componentId={componentUpdateData.componentId}
          componentName={componentUpdateData.componentType}
          componentType={componentUpdateData.componentType}
          isNewComponent={componentUpdateData.isNewComponent}
          logId=""
          logDate={componentUpdateData.logDate || ""}
          logCost={String(componentUpdateData.logCost || "")}
          logContactName=""
          propertyId={componentUpdateData.propertyId}
        />
      )}
    </div>
  );
};

export default ContractorSubmissions;
