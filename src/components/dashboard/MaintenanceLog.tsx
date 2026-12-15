import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { contactPrimary, contactLabel, compareContacts, hasContactName, CONTACT_NAME_REQUIRED } from "@/lib/contactDisplay";
import { defaultBuyerInclude } from "@/lib/buyerSafe";
import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { downloadIcs } from "@/lib/ics";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus, Wrench, CheckCircle2, Clock, AlertTriangle, Image as ImageIcon, Users, Pencil, Paperclip, TrendingUp, ListFilter, Trash2, ChevronsUpDown, Check, Package, X } from "lucide-react";
import FilePicker from "@/components/ui/file-picker";

import ServiceLinkPopover from "@/components/dashboard/ServiceLinkPopover";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import type { Tables } from "@/integrations/supabase/types";
import { indexMaintenancePhoto, removeDocumentIndex } from "@/lib/documentIndexing";
import { maintenanceLogSchema, validateForm, validateFiles } from "@/lib/schemas";
import LinkedDocuments from "@/components/dashboard/documents/LinkedDocuments";
import ExpenseTypeField from "@/components/dashboard/ExpenseTypeField";
import BulkClassifyDialog from "@/components/dashboard/BulkClassifyDialog";
import { useCostBasisForProperty } from "@/hooks/useCostBasisSummary";
import { matchLogToComponent } from "@/lib/componentMatcher";
import ComponentUpdateSheet from "@/components/dashboard/ComponentUpdateSheet";
import PropertyFilterBar from "@/components/dashboard/PropertyFilterBar";
import { useCurrentProperty } from "@/hooks/useCurrentProperty";
import { cn } from "@/lib/utils";
import { SYSTEMS_CATALOG, type HomeSystemsRegistry, migrateOldRegistry } from "@/lib/homeSystemsRegistry";
import ReplacementConfirmDialog from "@/components/dashboard/ReplacementConfirmDialog";
import { setPendingInventoryAction } from "@/lib/pendingInventoryAction";
import { SignedImage } from "@/components/dashboard/SignedImage";
import { useCanEditAnyProperty } from "@/hooks/useAccessRole";
import { getPropertyDisplayName } from "@/lib/propertyDisplay";
import { formatDateOnly, todayDateOnly } from "@/lib/dateOnly";
import { componentPromptSystem } from "@/lib/componentPrompt";
import { withLegacyOption, prefillCompletedDate, PAID_WITH, sanitizeLast4, recurringDates, type Frequency } from "@/lib/maintenanceRules";
import { saveDraft, takeDraft, SESSION_EXPIRING_EVENT } from "@/lib/formDraft";
import { Switch } from "@/components/ui/switch";
import SplitLogDialog from "@/components/dashboard/SplitLogDialog";
import { Scissors, Repeat, Briefcase, ChevronDown, CalendarPlus, Search } from "lucide-react";

type Property = Tables<"properties">;

// Stage tabs above the log list
const LOG_TABS = [
  { value: "todo", label: "To do", empty: "Nothing to do. Nice work." },
  { value: "overdue", label: "Overdue", empty: "Nothing overdue. Nice work." },
  { value: "done", label: "Done", empty: "Nothing completed yet." },
  { value: "all", label: "All", empty: "No entries." },
] as const;
type LogTab = (typeof LOG_TABS)[number]["value"];

// Today as a date-only string in US Eastern time, for overdue checks
const todayEastern = (): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

const isLogOverdue = (log: { status?: string | null; scheduled_date?: string | null }, today: string): boolean =>
  log.status !== "completed" && !!log.scheduled_date && log.scheduled_date.slice(0, 10) < today;

// Fallback categories for legacy users without registry
const legacyCategories = [
  { value: "plumbing", label: "Plumbing" },
  { value: "electrical", label: "Electrical" },
  { value: "hvac", label: "HVAC" },
  { value: "roofing", label: "Roofing" },
  { value: "outdoor", label: "Outdoor & Grounds" },
  { value: "appliance", label: "Appliance" },
  { value: "general", label: "General" },
];

// Human-readable label for any stored category value (registry keys + legacy values)
const categoryLabel = (value: string | null | undefined): string => {
  if (!value) return "General";
  if (value === "landscaping") return "Landscaping";
  return SYSTEMS_CATALOG.find((s) => s.key === value)?.label
    ?? legacyCategories.find((c) => c.value === value)?.label
    ?? value.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
};

const scopes = [
  { value: "routine", label: "Routine" },
  { value: "major_repair", label: "Major Repair" },
  { value: "improvement", label: "Improvement" },
];

const statusOptions = [
  { value: "pending", label: "Pending" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
];

const statusConfig: Record<string, { label: string; icon: React.ElementType; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  pending: { label: "Pending", icon: Clock, variant: "secondary" },
  in_progress: { label: "In Progress", icon: AlertTriangle, variant: "outline" },
  completed: { label: "Completed", icon: CheckCircle2, variant: "default" },
};

const vendorRoles = [
  { value: "plumber", label: "Plumber" },
  { value: "electrician", label: "Electrician" },
  { value: "hvac", label: "HVAC Tech" },
  { value: "roofer", label: "Roofer" },
  { value: "landscaper", label: "Landscaper" },
  { value: "handyman", label: "Handyman" },
  { value: "painter", label: "Painter" },
  { value: "other", label: "Other" },
];

const emptyForm = { title: "", description: "", category: "general", property_id: "", cost: "", scheduled_date: "", contact_id: "", status: "pending", scope: "routine", expense_type: "repair", tax_notes: "", completed_date: "", paid_with: "unknown", paid_with_last4: "", buyer_note: "", include_in_buyer_packet: null as boolean | null,
  recurring: false, frequency: "monthly" as Frequency, recurring_start: "", recurring_end: "", auto_continue: true };

const BuyerFields = ({ note, onNoteChange, included, onIncludedChange }: { note: string; onNoteChange: (v: string) => void; included: boolean; onIncludedChange: (v: boolean) => void }) => (
  <Collapsible className="rounded-lg border border-border/50 p-3">
    <CollapsibleTrigger className="flex w-full items-center justify-between font-body text-sm font-medium">
      For buyers <ChevronDown className="h-4 w-4" />
    </CollapsibleTrigger>
    <CollapsibleContent className="mt-3 space-y-3">
      <div className="space-y-1">
        <Label htmlFor="buyer-note" className="font-body">Buyer note</Label>
        <Textarea id="buyer-note" value={note} onChange={(e) => onNoteChange(e.target.value)} rows={2} className="font-body" />
        <p className="font-body text-xs text-muted-foreground">Shown to buyers instead of your private description. Keep it to what was done, brand/model, and warranty.</p>
      </div>
      <div className="flex items-center justify-between">
        <Label htmlFor="buyer-include" className="font-body">Include in buyer packet</Label>
        <Switch id="buyer-include" checked={included} onCheckedChange={onIncludedChange} />
      </div>
    </CollapsibleContent>
  </Collapsible>
);

const MaintenanceCostBar = ({ propertyId }: { propertyId: string | undefined }) => {
  const { data: summary } = useCostBasisForProperty(propertyId);
  if (!summary) return null;
  const totalImprovements = Number(summary.total_improvements ?? 0);
  const totalRepairs = Number(summary.total_repairs ?? 0);
  const improvementCount = Number(summary.improvement_count ?? 0);
  const repairCount = Number(summary.repair_count ?? 0);
  if (totalImprovements === 0 && totalRepairs === 0) return null;
  const fmt = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg bg-secondary/50 px-4 py-2.5 font-body text-sm">
      <span className="flex items-center gap-1.5">
        <TrendingUp className="h-3.5 w-3.5 text-sage" />
        <span className="text-muted-foreground">Capital Improvements:</span>
        <span className="font-semibold">{fmt(totalImprovements)}</span>
        <span className="text-xs text-muted-foreground">({improvementCount} entries)</span>
      </span>
      <span className="flex items-center gap-1.5">
        <Wrench className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">Repairs & Maintenance:</span>
        <span className="font-semibold">{fmt(totalRepairs)}</span>
        <span className="text-xs text-muted-foreground">({repairCount} entries)</span>
      </span>
    </div>
  );
};

const RecurringSeriesPanel = ({ seriesId, onChanged }: { seriesId: string; onChanged: () => void }) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: series } = useQuery({
    queryKey: ["recurring_series", seriesId],
    queryFn: async () => {
      const { data, error } = await supabase.from("maintenance_recurring_series").select("*").eq("id", seriesId).single();
      if (error) throw error;
      return data;
    },
  });
  const [amount, setAmount] = useState("");
  const [endDate, setEndDate] = useState("");
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!series) return;
    setAmount(String(series.amount ?? ""));
    setEndDate(series.end_date || "");
    setAuto(series.auto_continue);
  }, [series]);
  const save = async (patch: Record<string, unknown>, msg: string) => {
    const { error } = await supabase.from("maintenance_recurring_series").update(patch).eq("id", seriesId);
    if (error) { toast({ title: "Could not update series", description: error.message, variant: "destructive" }); return; }
    queryClient.invalidateQueries({ queryKey: ["recurring_series", seriesId] });
    onChanged();
    toast({ title: msg });
  };
  if (!series) return null;
  const freq = series.frequency.charAt(0).toUpperCase() + series.frequency.slice(1);
  return (
    <div className="rounded-lg border border-border/50 bg-muted/30 p-3 space-y-3">
      <div className="flex items-center justify-between">
        <span className="font-body text-xs font-medium flex items-center gap-1"><Repeat className="h-3.5 w-3.5" /> {freq} series since {formatDateOnly(series.start_date)}</span>
        <Badge variant={series.active ? "default" : "secondary"} className="text-[10px]">{series.active ? "Active" : "Ended"}</Badge>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="font-body text-xs">Amount per period (future entries)</Label>
          <Input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="font-body h-8 text-sm" />
        </div>
        <div className="space-y-1">
          <Label className="font-body text-xs">Series end date</Label>
          <DateField value={endDate} onChange={setEndDate} className="font-body" />
        </div>
      </div>
      <div className="flex items-center justify-between">
        <Label htmlFor="series-auto" className="font-body text-xs">Keep adding future entries automatically</Label>
        <Switch id="series-auto" checked={auto} onCheckedChange={setAuto} />
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" className="font-body text-xs"
          onClick={() => save({ amount: Number(amount) || 0, end_date: endDate || null, auto_continue: auto }, "Series updated")}>Save series</Button>
        {series.active && (
          <Button type="button" size="sm" variant="outline" className="font-body text-xs text-destructive"
            onClick={() => save({ active: false, auto_continue: false, end_date: series.end_date || todayDateOnly() }, "Series ended — no more entries will be added")}>End series</Button>
        )}
      </div>
    </div>
  );
};

const MaintenanceLogSection = ({ onNavigate }: { onNavigate?: (section: string) => void }) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const canEditAny = useCanEditAnyProperty();
  const { selectedPropertyId, scope: scopeByProperty, notifyIfDifferent } = useCurrentProperty();
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [existingImageUrl, setExistingImageUrl] = useState<string | null>(null);
  const [showNewVendor, setShowNewVendor] = useState(false);
  const [newVendor, setNewVendor] = useState({ name: "", role: "other", company: "", phone: "", email: "" });
  const [vendorNameTried, setVendorNameTried] = useState(false);
  const [form, setForm] = useState({ ...emptyForm });
  const [bulkClassifyOpen, setBulkClassifyOpen] = useState(false);
  const [editingSeriesId, setEditingSeriesId] = useState<string | null>(null);
  const [splitLog, setSplitLog] = useState<any | null>(null);

  // Related Component state — now multi-select
  const [selectedComponentIds, setSelectedComponentIds] = useState<string[]>([]);
  const [componentComboOpen, setComponentComboOpen] = useState(false);
  const [showNewComponent, setShowNewComponent] = useState(false);
  const [newComponentName, setNewComponentName] = useState("");
  const [newComponentType, setNewComponentType] = useState("general");

  // Post-save bottom sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetData, setSheetData] = useState<{
    logId: string;
    componentId: string | null;
    componentName: string | null;
    componentType: string | null;
    systemLabel: string | null;
    isNewComponent: boolean;
    logDate: string;
    logCost: string;
    logContactName: string;
    propertyId: string;
  } | null>(null);

  // Post-save replacement dialog state
  const [replaceDialog, setReplaceDialog] = useState<{
    existing: any;
    logId: string;
    logDate: string;
    logCost: string;
    logCategory: string;
    logTitle: string;
    propertyId: string;
  } | null>(null);

  const resetForm = () => {
    setForm({ ...emptyForm });
    setEditingId(null);
    setEditingSeriesId(null);
    setAttachedFiles([]);
    setExistingImageUrl(null);
    setShowNewVendor(false);
    setVendorNameTried(false);
    setNewVendor({ name: "", role: "other", company: "", phone: "", email: "" });
    setSelectedComponentIds([]);
    setShowNewComponent(false);
    setNewComponentName("");
    setNewComponentType("general");
  };

  const openCreate = () => {
    resetForm();
    // Pre-select current property filter (fallback: first property)
    setTimeout(() => {
      setForm((f) => ({
        ...f,
        property_id: selectedPropertyId || "",
      }));
    }, 0);
    setOpen(true);
  };

  const openEdit = (log: any) => {
    setForm({
      title: log.title,
      description: log.description || "",
      category: log.category,
      property_id: log.property_id,
      cost: log.cost ? String(log.cost) : "",
      scheduled_date: log.scheduled_date || "",
      contact_id: log.contact_id || "",
      status: log.status,
      scope: log.scope || "routine",
      expense_type: log.expense_type || "repair",
      tax_notes: log.tax_notes || "",
      completed_date: log.completed_date || "",
      paid_with: log.paid_with || "unknown",
      paid_with_last4: log.paid_with_last4 || "",
      buyer_note: log.buyer_note || "",
      include_in_buyer_packet: log.include_in_buyer_packet ?? null,
      recurring: false, frequency: "monthly", recurring_start: "", recurring_end: "", auto_continue: true,
    });
    setEditingId(log.id);
    setEditingSeriesId(log.recurring_series_id || null);
    // Load linked components from junction table
    setSelectedComponentIds(log.component_id ? [log.component_id] : []);
    setExistingImageUrl(log.image_url || null);
    setAttachedFiles([]);
    setShowNewVendor(false);
    setVendorNameTried(false);
    setNewVendor({ name: "", role: "other", company: "", phone: "", email: "" });
    setShowNewComponent(false);
    setOpen(true);
    // Async load junction table components
    if (log.id) {
      supabase.from("maintenance_log_components")
        .select("component_id")
        .eq("log_id", log.id)
        .then(({ data }) => {
          if (data && data.length > 0) {
            setSelectedComponentIds(data.map((d: any) => d.component_id));
          }
        });
    }
  };

  const { data: properties = [] } = useQuery({
    queryKey: ["properties", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("properties").select("*").order("name");
      if (error) throw error;
      return data as Property[];
    },
    enabled: !!user,
  });

  const propertySummaries = properties.map((p) => ({ id: p.id, name: getPropertyDisplayName(p) }));


  const { data: pendingSubmissionsCount = 0 } = useQuery({
    queryKey: ["pending_submissions_count", user?.id],
    queryFn: async () => {
      const { count, error } = await supabase
        .from("contractor_submissions")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending");
      if (error) throw error;
      return count ?? 0;
    },
    enabled: !!user,
  });

  const { data: contacts = [] } = useQuery({
    queryKey: ["home_contacts", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("home_contacts").select("id, name, company, role").order("name");
      if (error) throw error;
      return data;
    },
    enabled: !!user,
  });

  // Fetch home components for the selected property (with system_key for grouping)
  const { data: homeComponents = [] } = useQuery({
    queryKey: ["home_components_for_property", form.property_id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("home_items")
        .select("id, name, category, item_type, data_completeness, install_date, brand, model, warranty_expiry, last_maintained, notes, estimated_value, system_key, system_instance")
        .eq("property_id", form.property_id)
        .eq("item_type", "home_component")
        .or("is_active.is.null,is_active.eq.true")
        .eq("status", "active")
        .order("name");
      if (error) throw error;
      return data;
    },
    enabled: !!form.property_id,
  });

  // Fetch property registry for dynamic categories (Prompt 7)
  const selectedProperty = properties.find((p) => p.id === form.property_id);
  const rawPropSystems = (selectedProperty as any)?.home_systems || null;
  const propRegistry = rawPropSystems ? (migrateOldRegistry(rawPropSystems) || rawPropSystems as HomeSystemsRegistry) : null;
  const propRegistryCompleted = (selectedProperty as any)?.registry_completed || false;

  // Build categories from registry or fall back to legacy
  const categories = (() => {
    if (!propRegistryCompleted || !propRegistry) return legacyCategories;
    const enabled: { value: string; label: string; icon: string }[] = [];
    for (const sys of SYSTEMS_CATALOG) {
      const entry = propRegistry[sys.key];
      if (entry?.enabled) {
        enabled.push({ value: sys.key, label: sys.label, icon: sys.icon });
      }
    }
    enabled.push({ value: "general", label: "General", icon: "🔧" });
    return enabled;
  })();

  // Selects never fall back to their first option: an unknown stored value stays selected as "(legacy) …"
  const categoryOptions = withLegacyOption(categories, form.category);
  const statusOptionsShown = withLegacyOption(statusOptions, form.status);
  const scopeOptions = withLegacyOption(scopes, form.scope);
  const vendorValue = contacts.some((c) => c.id === form.contact_id) ? form.contact_id : "";
  const propertyValue = properties.some((p) => p.id === form.property_id) ? form.property_id : "";

  // Filter components by selected category (Prompt 7)
  const filteredComponents = form.category && form.category !== "general"
    ? homeComponents.filter((c: any) => {
        const sk = (c as any).system_key as string | null;
        return sk ? sk.startsWith(form.category + ":") : c.category === form.category;
      })
    : homeComponents;

  const { data: logs = [], isLoading } = useQuery({
    queryKey: ["maintenance_logs", user?.id, selectedPropertyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("maintenance_logs")
        .select("*, properties(name), home_contacts(name, company)")
        .eq("property_id", selectedPropertyId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!user && !!selectedPropertyId,
  });

  const logIds = logs.map((l: any) => l.id);
  const { data: docCounts = {} } = useQuery({
    queryKey: ["doc_counts_maintenance", logIds],
    queryFn: async () => {
      if (logIds.length === 0) return {};
      const { data, error } = await supabase
        .from("documents")
        .select("maintenance_log_id")
        .in("maintenance_log_id", logIds);
      if (error) throw error;
      const counts: Record<string, number> = {};
      (data || []).forEach((d: any) => {
        counts[d.maintenance_log_id] = (counts[d.maintenance_log_id] || 0) + 1;
      });
      return counts;
    },
    enabled: logIds.length > 0,
  });

  // Recurring series with "keep adding" on: fill in any periods that passed since the last visit
  const { data: caughtUp } = useQuery({
    queryKey: ["recurring_catch_up", selectedPropertyId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("catch_up_recurring_entries", { p_property_id: selectedPropertyId! });
      if (error) return 0;
      return data ?? 0;
    },
    enabled: !!user && !!selectedPropertyId && canEditAny,
    staleTime: Infinity,
  });
  useEffect(() => { if (caughtUp) invalidateLogTotals(); }, [caughtUp]); // eslint-disable-line react-hooks/exhaustive-deps

  // Session timeout: save the open dialog's input, then restore it after signing back in to this home
  const draftState = useRef({ open, form, editingId, editingSeriesId });
  draftState.current = { open, form, editingId, editingSeriesId };
  useEffect(() => {
    const onExpiring = () => {
      const d = draftState.current;
      if (d.open && selectedPropertyId) saveDraft(`maintenance:${selectedPropertyId}`, { form: d.form, editingId: d.editingId, editingSeriesId: d.editingSeriesId });
    };
    window.addEventListener(SESSION_EXPIRING_EVENT, onExpiring);
    return () => window.removeEventListener(SESSION_EXPIRING_EVENT, onExpiring);
  }, [selectedPropertyId]);
  useEffect(() => {
    if (!selectedPropertyId || !user) return;
    const d = takeDraft<{ form: typeof emptyForm; editingId: string | null; editingSeriesId: string | null }>(`maintenance:${selectedPropertyId}`);
    if (!d) return;
    setForm({ ...emptyForm, ...d.form });
    setEditingId(d.editingId);
    setEditingSeriesId(d.editingSeriesId);
    setOpen(true);
    toast({ title: "Restored your unsaved entry", description: "Your session timed out; we kept what you typed." });
  }, [selectedPropertyId, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [expandedLog, setExpandedLog] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: async () => {
      // Validate form
      const validation = validateForm(maintenanceLogSchema, form);
      if (!validation.success) throw new Error(validation.error);
      if (form.status === "completed" && !form.recurring && !form.completed_date) throw new Error("Pick the date the work was completed.");
      if (form.recurring && (!form.recurring_start || !form.cost)) throw new Error("Recurring entries need a start date and amount.");

      // Validate attached files
      if (attachedFiles.length > 0) {
        const fileError = validateFiles(attachedFiles);
        if (fileError) throw new Error(fileError);
      }

      let image_url: string | null | undefined = undefined;
      let contact_id: string | null = form.contact_id || null;

      const uploadedPaths: { path: string; file: File }[] = [];
      if (attachedFiles.length > 0 && user) {
        for (const file of attachedFiles) {
          const filePath = `${user.id}/${Date.now()}_${file.name}`;
          const { error: uploadError } = await supabase.storage.from("maintenance-photos").upload(filePath, file);
          if (uploadError) continue;
          uploadedPaths.push({ path: filePath, file });
        }
        const firstImage = uploadedPaths.find((u) => u.file.type.startsWith("image/"));
        if (firstImage) {
          // Store just the storage path; the app signs a short-lived URL on read.
          image_url = firstImage.path;
        }
      }

      if (showNewVendor && hasContactName(newVendor) && form.property_id) {
        const { data: newContact, error: contactError } = await supabase
          .from("home_contacts")
          .insert({
            user_id: user!.id,
            property_id: form.property_id,
            name: newVendor.name.trim(),
            role: newVendor.role,
            company: newVendor.company.trim() || null,
            phone: newVendor.phone || null,
            email: newVendor.email || null,
          })
          .select("id")
          .single();
        if (contactError) throw contactError;
        contact_id = newContact.id;
      }

      // Handle inline new component creation
      let component_id: string | null = selectedComponentIds.length > 0 ? selectedComponentIds[0] : null;
      if (showNewComponent && newComponentName) {
        const { data: newComp, error: compErr } = await supabase
          .from("home_items")
          .insert({
            user_id: user!.id,
            property_id: form.property_id,
            name: newComponentName,
            category: newComponentType,
            item_type: "home_component",
          })
          .select("id")
          .single();
        if (compErr) throw compErr;
        component_id = newComp.id;
      }

      const payload: Record<string, unknown> = {
        property_id: form.property_id,
        title: form.title,
        description: form.description || null,
        category: form.category,
        cost: form.cost ? parseFloat(form.cost) : null,
        scheduled_date: form.scheduled_date || null,
        contact_id,
        status: form.status,
        scope: form.scope,
        expense_type: form.expense_type,
        tax_notes: form.tax_notes || null,
        component_id: component_id || null,
        paid_with: form.paid_with || "unknown",
        paid_with_last4: sanitizeLast4(form.paid_with_last4),
        buyer_note: form.buyer_note.trim() || null,
        include_in_buyer_packet: form.include_in_buyer_packet,
      };

      // Compute system_key from selected components
      if (selectedComponentIds.length > 0 || component_id) {
        const allIds = showNewComponent && component_id ? [component_id] : selectedComponentIds;
        const selectedComps = homeComponents.filter((c) => allIds.includes(c.id));
        const systemPrefixes = new Set(selectedComps.map((c: any) => (c.system_key as string)?.split(":")[0]).filter(Boolean));
        if (systemPrefixes.size === 1) {
          payload.system_key = Array.from(systemPrefixes)[0];
        } else if (systemPrefixes.size > 1) {
          const primaryComp = homeComponents.find((c) => c.id === (component_id || allIds[0]));
          payload.system_key = (primaryComp as any)?.system_key?.split(":")[0] || null;
        }
      }

      if (image_url !== undefined) payload.image_url = image_url;

      if (form.status === "completed") {
        payload.completed_date = form.completed_date;
      }
      // Recurring entries always count as Repairs & Maintenance
      if (editingSeriesId) payload.expense_type = "repair";

      // Recurring series: create the series and one completed entry per past period
      if (!editingId && form.recurring) {
        const { data: series, error: sErr } = await supabase.from("maintenance_recurring_series").insert({
          user_id: user!.id,
          property_id: form.property_id,
          title: form.title,
          category: form.category,
          contact_id,
          amount: parseFloat(form.cost),
          frequency: form.frequency,
          start_date: form.recurring_start,
          end_date: form.recurring_end || null,
          auto_continue: form.auto_continue,
        }).select("id").single();
        if (sErr) throw sErr;
        const { error: gErr } = await supabase.rpc("generate_recurring_entries", { p_series_id: series.id });
        if (gErr) throw gErr;
        return { logId: "", component_id: null, matchResult: null, contactName: "", promptSystem: null, recurringCount: recurringDates(form.recurring_start, form.frequency, todayDateOnly(), form.recurring_end).length };
      }

      let logId = editingId;
      if (editingId) {
        if (uploadedPaths.length > 0) {
          const { data: oldLog } = await supabase.from("maintenance_logs").select("image_url").eq("id", editingId).single();
          if (oldLog?.image_url) {
            // Handle both bare paths (new) and legacy signed URLs
            const oldPathMatch = oldLog.image_url.match(/maintenance-photos\/([^?]+)/);
            const oldPath = oldPathMatch ? oldPathMatch[1] : oldLog.image_url;
            await removeDocumentIndex(oldPath);
          }
        }
        const { error } = await supabase.from("maintenance_logs").update(payload).eq("id", editingId);
        if (error) throw error;
      } else {
        const { data: newLog, error } = await supabase.from("maintenance_logs").insert({
          user_id: user!.id,
          property_id: form.property_id,
          title: form.title,
          description: form.description || null,
          category: form.category,
          cost: form.cost ? parseFloat(form.cost) : null,
          scheduled_date: form.scheduled_date || null,
          contact_id,
          image_url: image_url !== undefined ? image_url : null,
          scope: form.scope,
          expense_type: form.expense_type,
          tax_notes: form.tax_notes || null,
          component_id: component_id || null,
          status: form.status,
          completed_date: form.status === "completed" ? form.completed_date : null,
          paid_with: form.paid_with || "unknown",
          paid_with_last4: sanitizeLast4(form.paid_with_last4),
          buyer_note: form.buyer_note.trim() || null,
          include_in_buyer_packet: form.include_in_buyer_packet,
          system_key: (payload.system_key as string | undefined) ?? null,
        }).select("id").single();
        if (error) throw error;
        logId = newLog.id;
      }

      // Save junction table rows for multi-component linking
      if (logId) {
        const allComponentIds = showNewComponent && component_id
          ? [component_id]
          : selectedComponentIds;

        if (allComponentIds.length > 0) {
          // Delete old junction rows if editing
          if (editingId) {
            await supabase.from("maintenance_log_components").delete().eq("log_id", logId);
          }
          // Insert new junction rows
          const junctionRows = allComponentIds.map((cid) => ({
            log_id: logId!,
            component_id: cid,
          }));
          await supabase.from("maintenance_log_components").insert(junctionRows as any);
        }
      }

      for (const uploaded of uploadedPaths) {
        if (logId) {
          await indexMaintenancePhoto({
            file_path: uploaded.path,
            file_name: uploaded.file.name,
            file_type: uploaded.file.type,
            file_size: uploaded.file.size,
            property_id: form.property_id,
            user_id: user!.id,
            maintenance_log_id: logId,
            log_title: form.title,
            log_date: form.scheduled_date || undefined,
          });
        }
      }

      // Run componentMatcher if no component was explicitly selected
      let matchResult: { componentId: string | null; componentType: string | null; confidence: number; isNewComponent: boolean } | null = null;
      if (!component_id) {
        const components = homeComponents.map((c) => ({ id: c.id, name: c.name, category: c.category, item_type: c.item_type }));
        const result = matchLogToComponent(form.title, form.description, form.category, components);
        if (result.confidence >= 0.6) {
          matchResult = result;
        }
      }

      // Find contact name for the sheet
      let contactName = "";
      if (contact_id) {
        const c = contacts.find((ct) => ct.id === contact_id);
        contactName = c ? contactPrimary(c) : "";
      } else if (showNewVendor) {
        contactName = contactPrimary(newVendor);
      }

      // Only prompt when the entry is linked to a component, or the matched component belongs to this category's system
      if (matchResult?.componentId) {
        const mc: any = homeComponents.find((c) => c.id === matchResult!.componentId);
        const sysPrefix = (mc?.system_key as string | null)?.split(":")[0] || mc?.category;
        if (!sysPrefix || sysPrefix !== form.category) matchResult = null;
      }
      const promptSystem = componentPromptSystem(form.category, form.expense_type, form.cost, propRegistry as any);
      return { logId: logId!, component_id, matchResult, contactName, promptSystem, recurringCount: 0 };
    },
    onSuccess: (result) => {
      invalidateLogTotals();
      if (result.recurringCount) {
        setOpen(false);
        resetForm();
        toast({ title: `Recurring series created`, description: `${result.recurringCount} past entr${result.recurringCount === 1 ? "y" : "ies"} added.` });
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["home_contacts"] });
      queryClient.invalidateQueries({ queryKey: ["maintenance_logs_for_contacts"] });
      queryClient.invalidateQueries({ queryKey: ["home_items"] });
      notifyIfDifferent(form.property_id);
      setOpen(false);

      const shouldShowSheet = !!result.promptSystem && (result.component_id || result.matchResult);
      if (shouldShowSheet && !editingId) {
        const matchedComp = result.component_id
          ? homeComponents.find((c) => c.id === result.component_id)
          : result.matchResult?.componentId
            ? homeComponents.find((c) => c.id === result.matchResult!.componentId)
            : null;

        setSheetData({
          logId: result.logId,
          componentId: result.component_id || result.matchResult?.componentId || null,
          componentName: matchedComp?.name || result.matchResult?.componentType || null,
          componentType: matchedComp?.category || result.matchResult?.componentType || null,
          systemLabel: result.promptSystem,
          isNewComponent: result.matchResult?.isNewComponent ?? false,
          logDate: form.scheduled_date,
          logCost: form.cost,
          logContactName: result.contactName,
          propertyId: form.property_id,
        });
        // Open after the edit dialog has fully closed so its overlay can't block later clicks
        setTimeout(() => setSheetOpen(true), 150);
      } else {
        toast({ title: editingId ? "Maintenance log updated!" : "Maintenance log added!" });
      }

      // Replacement lifecycle trigger: capital expense OR title/description matches replace keywords
      const boundComponentId = result.component_id;
      const replaceRegex = /replac|new (water heater|hvac|roof|furnace|ac unit)/i;
      const looksLikeReplacement = form.expense_type === "capital_improvement" ||
        replaceRegex.test(form.title || "") ||
        replaceRegex.test(form.description || "");
      if (!editingId && boundComponentId && looksLikeReplacement) {
        const existing = homeComponents.find((c: any) => c.id === boundComponentId);
        if (existing && ((existing as any).status ?? "active") === "active") {
          setReplaceDialog({
            existing,
            logId: result.logId,
            logDate: form.scheduled_date,
            logCost: form.cost,
            logCategory: form.category,
            logTitle: form.title,
            propertyId: form.property_id,
          });
        }
      }

      resetForm();
    },
    onError: (err: Error) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  // Refresh every view fed by maintenance logs (log list, totals bar, dashboard, cost basis, timeline)
  const invalidateLogTotals = () => {
    for (const key of ["maintenance_logs", "maintenance_logs_overview", "cost_basis_summary", "cost_basis_improvements_chart", "property_timeline", "doc_counts_maintenance", "linked_documents", "business_funded_logs", "tax_pkg_improvements"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  const updateStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const update: Record<string, unknown> = { status };
      if (status === "completed") {
        const log = (logs as any[] | undefined)?.find((l) => l.id === id);
        update.completed_date = log?.completed_date || log?.scheduled_date;
      }
      const { error } = await supabase.from("maintenance_logs").update(update).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => invalidateLogTotals(),
  });

  const deleteLog = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("maintenance_logs").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateLogTotals();
      toast({ title: "Maintenance log deleted" });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const [previewImage, setPreviewImage] = useState<string | null>(null);

  // Stage tab and search text live in the URL (?tab=, ?q=)
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab: LogTab = LOG_TABS.some((t) => t.value === tabParam) ? (tabParam as LogTab) : "todo";
  const searchText = searchParams.get("q") ?? "";
  const setLogParam = (key: "tab" | "q", value: string) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (!value || (key === "tab" && value === "todo")) next.delete(key);
      else next.set(key, value);
      return next;
    }, { replace: true });

  const today = todayEastern();
  const byDate = (key: "scheduled_date" | "completed_date", dir: 1 | -1) => (a: any, b: any) => {
    const da = a[key] as string | null, db = b[key] as string | null;
    if (!da && !db) return 0;
    if (!da) return 1; // undated entries last
    if (!db) return -1;
    return da < db ? -dir : da > db ? dir : 0;
  };
  const tabLogs: Record<LogTab, any[]> = {
    todo: (logs as any[]).filter((l) => l.status !== "completed").sort(byDate("scheduled_date", 1)),
    overdue: (logs as any[]).filter((l) => isLogOverdue(l, today)).sort(byDate("scheduled_date", 1)),
    done: (logs as any[]).filter((l) => l.status === "completed").sort(byDate("completed_date", -1)),
    all: logs as any[],
  };
  const needle = searchText.trim().toLowerCase();
  const visibleLogs = needle
    ? tabLogs[activeTab].filter((l) =>
        [l.title, l.description, categoryLabel(l.category), l.home_contacts?.name, l.home_contacts?.company]
          .some((v) => typeof v === "string" && v.toLowerCase().includes(needle)))
    : tabLogs[activeTab];

  const selectedComponentNames = homeComponents.filter((c) => selectedComponentIds.includes(c.id));

  return (
    <div>
      {pendingSubmissionsCount > 0 && (
        <div className="mb-4 flex items-center justify-between rounded-lg border border-accent/30 bg-accent/10 px-4 py-3">
          <p className="text-sm font-medium">
            You have <span className="font-bold">{pendingSubmissionsCount}</span> pending contractor submission{pendingSubmissionsCount !== 1 ? "s" : ""} to review
          </p>
          <Button variant="outline" size="sm" onClick={() => onNavigate?.("contractor-submissions")}>
            Review
          </Button>
        </div>
      )}

      <MaintenanceCostBar propertyId={selectedPropertyId} />

      <div className="mb-6 flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="font-display text-2xl font-bold">Maintenance Log</h2>
          <p className="font-body text-sm text-muted-foreground">Track repairs, upgrades, and scheduled maintenance</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="rounded-full font-body text-xs" onClick={() => setBulkClassifyOpen(true)}>
            <ListFilter className="mr-1 h-3.5 w-3.5" /> Classify Expenses
          </Button>
          {propertySummaries.length > 0 && (
            <ServiceLinkPopover
              properties={propertySummaries}
              selectedPropertyId={selectedPropertyId}
              onNavigateToLinks={() => onNavigate?.("contractor-links")}
            />
          )}
          {canEditAny && (
            <Button className="rounded-full bg-accent text-accent-foreground hover:bg-accent/90 font-body" disabled={properties.length === 0} onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" /> Add Entry
            </Button>
          )}
        </div>
      </div>

      

      {/* Add/Edit dialog */}
      <Dialog open={open} onOpenChange={(v) => { if (!v) resetForm(); setOpen(v); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display">{editingId ? "Edit Maintenance Log" : "Log Maintenance"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); if (showNewVendor && !hasContactName(newVendor)) { setVendorNameTried(true); return; } saveMutation.mutate(); }} className="space-y-4">
            <div className="space-y-2">
              <Label className="font-body">Property *</Label>
              <Select value={propertyValue} onValueChange={(v) => { setForm({ ...form, property_id: v }); setSelectedComponentIds([]); }}>
                <SelectTrigger className="font-body"><SelectValue placeholder="Select property" /></SelectTrigger>
                <SelectContent>
                  {properties.map((p) => (
                    <SelectItem key={p.id} value={p.id} className="font-body">{getPropertyDisplayName(p)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label className="font-body">Title *</Label>
              <Input placeholder="Fix leaky faucet" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required className="font-body" />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-2">
                <Label className="font-body">Category</Label>
                <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                  <SelectTrigger aria-label="Category" className="font-body"><SelectValue placeholder="Select category" /></SelectTrigger>
                  <SelectContent>
                    {categoryOptions.map((c) => (
                      <SelectItem key={c.value} value={c.value} className="font-body">{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="font-body">Cost ($)</Label>
                <Input type="number" step="0.01" placeholder="150" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} className="font-body" />
              </div>
              <div className="space-y-2">
                <Label className="font-body">Scheduled</Label>
                <DateField value={form.scheduled_date} onChange={(v) => setForm((f) => {
                  if (editingId) return { ...f, scheduled_date: v };
                  const past = !!v && v <= todayDateOnly();
                  return { ...f, scheduled_date: v, status: past ? "completed" : "pending", completed_date: past ? v : "" };
                })} className="font-body" />
              </div>
            </div>

            {/* Related Component — positioned after category, before description */}
            {form.property_id && (
              <div className="space-y-1.5">
                <Label className="font-body flex items-center gap-1"><Package className="h-3.5 w-3.5" /> Related Components</Label>
                {!showNewComponent ? (
                  <>
                    <Popover open={componentComboOpen} onOpenChange={setComponentComboOpen}>
                      <PopoverTrigger asChild>
                        <Button variant="outline" role="combobox" aria-expanded={componentComboOpen} className="w-full justify-between font-body font-normal h-auto min-h-9 text-sm py-1.5">
                          {selectedComponentNames.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {selectedComponentNames.map((c) => (
                                <Badge key={c.id} variant="secondary" className="text-[10px] px-1.5 py-0.5 font-normal">
                                  {c.name}
                                  <button
                                    type="button"
                                    className="ml-1 hover:text-destructive"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedComponentIds((prev) => prev.filter((id) => id !== c.id));
                                    }}
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">Link to components (optional)</span>
                          )}
                          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                        <Command>
                          <CommandInput placeholder="Search components..." className="font-body" />
                          <CommandList>
                            <CommandEmpty className="font-body text-sm py-3 text-center">No components found.</CommandEmpty>
                            {selectedComponentIds.length > 0 && (
                              <CommandGroup>
                                <CommandItem
                                  value="__clear__"
                                  onSelect={() => { setSelectedComponentIds([]); }}
                                  className="font-body text-sm text-muted-foreground"
                                >
                                  Clear all
                                </CommandItem>
                              </CommandGroup>
                            )}
                            {(() => {
                              // Group by system_key prefix
                              const grouped: Record<string, typeof filteredComponents> = {};
                              for (const comp of filteredComponents) {
                                const sk = (comp as any).system_key as string | null;
                                const sysPrefix = sk?.split(":")[0] || "other";
                                if (!grouped[sysPrefix]) grouped[sysPrefix] = [];
                                grouped[sysPrefix].push(comp);
                              }
                              return Object.entries(grouped).map(([sysKey, comps]) => {
                                const sys = SYSTEMS_CATALOG.find((s) => s.key === sysKey);
                                const label = sys ? `${sys.icon} ${sys.label}` : "Other";
                                return (
                                  <CommandGroup key={sysKey} heading={label}>
                                    {comps.map((comp) => {
                                      const isSelected = selectedComponentIds.includes(comp.id);
                                      return (
                                        <CommandItem
                                          key={comp.id}
                                          value={comp.name}
                                          onSelect={() => {
                                            setSelectedComponentIds((prev) =>
                                              isSelected
                                                ? prev.filter((id) => id !== comp.id)
                                                : [...prev, comp.id]
                                            );
                                            // Auto-set category if selecting first component (Prompt 7)
                                            if (!isSelected && selectedComponentIds.length === 0 && (comp as any).system_key) {
                                              const compSysKey = ((comp as any).system_key as string).split(":")[0];
                                              if (compSysKey && categories.some((c) => c.value === compSysKey)) {
                                                setForm((f) => ({ ...f, category: compSysKey }));
                                              }
                                            }
                                          }}
                                          className="font-body text-sm"
                                        >
                                          <Checkbox checked={isSelected} className="mr-2 h-4 w-4" />
                                          {comp.name}
                                          <span className="ml-auto text-xs text-muted-foreground">{comp.category}</span>
                                        </CommandItem>
                                      );
                                    })}
                                  </CommandGroup>
                                );
                              });
                            })()}
                            <CommandGroup>
                              <CommandItem
                                value="__new__"
                                onSelect={() => { setShowNewComponent(true); setSelectedComponentIds([]); setComponentComboOpen(false); }}
                                className="font-body text-sm text-accent"
                              >
                                <Plus className="mr-2 h-4 w-4" />
                                Add New Component
                              </CommandItem>
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                    <p className="font-body text-xs text-muted-foreground">Link to the components this work serviced</p>
                  </>
                ) : (
                  <div className="rounded-lg border border-border/50 p-3 space-y-2 bg-muted/30">
                    <div className="flex items-center justify-between">
                      <span className="font-body text-xs font-medium text-muted-foreground">New Component</span>
                      <Button type="button" variant="ghost" size="sm" className="font-body text-xs h-6" onClick={() => { setShowNewComponent(false); setNewComponentName(""); setNewComponentType("general"); }}>
                        Cancel
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="font-body text-xs">Name *</Label>
                        <Input placeholder="e.g. HVAC System" value={newComponentName} onChange={(e) => setNewComponentName(e.target.value)} className="font-body h-8 text-sm" />
                      </div>
                      <div className="space-y-1">
                        <Label className="font-body text-xs">Type</Label>
                        <Select value={newComponentType} onValueChange={setNewComponentType}>
                          <SelectTrigger className="font-body h-8 text-sm"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {legacyCategories.map((c) => (
                              <SelectItem key={c.value} value={c.value} className="font-body text-sm">{c.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label className="font-body">Description</Label>
              <Textarea placeholder="Details about the maintenance..." value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="font-body" />
            </div>

            {/* Vendor / Contact selector */}
            <div className="space-y-2">
              <Label className="font-body flex items-center gap-1"><Users className="h-3.5 w-3.5" /> Vendor / Contractor</Label>
              {!showNewVendor ? (
                <div className="space-y-2">
                  <Select value={vendorValue} onValueChange={(v) => setForm({ ...form, contact_id: v === "__none__" ? "" : v })}>
                    <SelectTrigger aria-label="Vendor" className="font-body"><SelectValue placeholder="Select vendor (optional)" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__" className="font-body text-muted-foreground">No vendor</SelectItem>
                      {[...contacts].sort(compareContacts).map((c) => (
                        <SelectItem key={c.id} value={c.id} className="font-body">
                          {contactLabel(c)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button type="button" variant="outline" size="sm" className="font-body text-xs" onClick={() => { setShowNewVendor(true); setForm({ ...form, contact_id: "" }); }}>
                    <Plus className="mr-1 h-3 w-3" /> Add New Vendor
                  </Button>
                </div>
              ) : (
                <div className="rounded-lg border border-border/50 p-3 space-y-3 bg-muted/30">
                  <div className="flex items-center justify-between">
                    <span className="font-body text-xs font-medium text-muted-foreground">New Vendor</span>
                    <Button type="button" variant="ghost" size="sm" className="font-body text-xs h-6" onClick={() => { setShowNewVendor(false); setVendorNameTried(false); setNewVendor({ name: "", role: "other", company: "", phone: "", email: "" }); }}>
                      Cancel
                    </Button>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="new-vendor-company" className="font-body text-xs">Business name</Label>
                    <Input id="new-vendor-company" placeholder="ABC Plumbing" value={newVendor.company} onChange={(e) => setNewVendor({ ...newVendor, company: e.target.value })} onBlur={() => setVendorNameTried(true)} aria-invalid={vendorNameTried && !hasContactName(newVendor)} className="font-body h-8 text-sm" />
                    {vendorNameTried && !hasContactName(newVendor) && (
                      <p role="alert" className="font-body text-xs text-destructive">{CONTACT_NAME_REQUIRED}</p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label htmlFor="new-vendor-name" className="font-body text-xs">Contact person</Label>
                      <Input id="new-vendor-name" placeholder="John Smith (optional)" value={newVendor.name} onChange={(e) => setNewVendor({ ...newVendor, name: e.target.value })} onBlur={() => setVendorNameTried(true)} className="font-body h-8 text-sm" />
                    </div>
                    <div className="space-y-1">
                      <Label className="font-body text-xs">Role</Label>
                      <Select value={newVendor.role} onValueChange={(v) => setNewVendor({ ...newVendor, role: v })}>
                        <SelectTrigger className="font-body h-8 text-sm"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {vendorRoles.map((r) => (
                            <SelectItem key={r.value} value={r.value} className="font-body text-sm">{r.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="font-body text-xs">Phone</Label>
                      <Input placeholder="(555) 123-4567" value={newVendor.phone} onChange={(e) => setNewVendor({ ...newVendor, phone: e.target.value })} className="font-body h-8 text-sm" />
                    </div>
                    <div className="space-y-1">
                      <Label className="font-body text-xs">Email</Label>
                      <Input type="email" placeholder="john@example.com" value={newVendor.email} onChange={(e) => setNewVendor({ ...newVendor, email: e.target.value })} className="font-body h-8 text-sm" />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* File attachments */}
            <div className="space-y-2">
              <Label className="font-body">Attachments (optional)</Label>
              {existingImageUrl && attachedFiles.length === 0 && (
                <div className="mb-2">
                  <SignedImage
                    bucket="maintenance-photos"
                    storedValue={existingImageUrl}
                    alt="Existing"
                    className="h-24 rounded-lg object-cover"
                  />
                  <p className="font-body text-[10px] text-muted-foreground mt-1">Current photo — add new files below to replace</p>
                </div>
              )}
              <FilePicker
                files={attachedFiles}
                onChange={setAttachedFiles}
                maxFiles={10}
                label="Click to add photos or documents"
              />
            </div>

            {/* Paid with */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label className="font-body">Paid with</Label>
                <Select value={form.paid_with} onValueChange={(v) => setForm({ ...form, paid_with: v })}>
                  <SelectTrigger aria-label="Paid with" className="font-body"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {withLegacyOption(PAID_WITH, form.paid_with).map((o) => <SelectItem key={o.value} value={o.value} className="font-body">{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="font-body">Card/account (last 4)</Label>
                <Input inputMode="numeric" maxLength={4} placeholder="1234" value={form.paid_with_last4}
                  onChange={(e) => setForm({ ...form, paid_with_last4: e.target.value.replace(/\D/g, "").slice(0, 4) })} className="font-body" />
              </div>
            </div>

            <BuyerFields
              note={form.buyer_note}
              onNoteChange={(v) => setForm((f) => ({ ...f, buyer_note: v }))}
              included={form.include_in_buyer_packet ?? defaultBuyerInclude(form.status, form.scope)}
              onIncludedChange={(v) => setForm((f) => ({ ...f, include_in_buyer_packet: v }))}
            />

            {/* Recurring (new entries only) */}
            {!editingId && (
              <div className="rounded-lg border border-border/50 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <Label htmlFor="recurring-toggle" className="font-body flex items-center gap-1"><Repeat className="h-3.5 w-3.5" /> Recurring</Label>
                  <Switch id="recurring-toggle" checked={form.recurring} onCheckedChange={(v) => setForm({ ...form, recurring: v, expense_type: v ? "repair" : form.expense_type, recurring_start: form.recurring_start || form.scheduled_date })} />
                </div>
                {form.recurring && (
                  <>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <Label className="font-body text-xs">Frequency</Label>
                        <Select value={form.frequency} onValueChange={(v) => setForm({ ...form, frequency: v as Frequency })}>
                          <SelectTrigger aria-label="Frequency" className="font-body h-9"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="monthly">Monthly</SelectItem>
                            <SelectItem value="quarterly">Quarterly</SelectItem>
                            <SelectItem value="yearly">Yearly</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label className="font-body text-xs">Start date *</Label>
                        <DateField value={form.recurring_start} onChange={(v) => setForm((f) => ({ ...f, recurring_start: v }))} className="font-body" />
                      </div>
                      <div className="space-y-1">
                        <Label className="font-body text-xs">End date</Label>
                        <DateField value={form.recurring_end} onChange={(v) => setForm((f) => ({ ...f, recurring_end: v }))} className="font-body" />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <Label htmlFor="auto-continue" className="font-body text-xs">Keep adding future entries automatically</Label>
                      <Switch id="auto-continue" checked={form.auto_continue} onCheckedChange={(v) => setForm({ ...form, auto_continue: v })} />
                    </div>
                    <p className="font-body text-xs text-muted-foreground">
                      Uses the Cost above as the amount per period.
                      {form.recurring_start ? ` Creates ${recurringDates(form.recurring_start, form.frequency, todayDateOnly(), form.recurring_end).length} completed entries through today.` : ""}
                      {" "}Counted as Repairs & Maintenance.
                    </p>
                  </>
                )}
              </div>
            )}

            {editingSeriesId && <RecurringSeriesPanel seriesId={editingSeriesId} onChanged={invalidateLogTotals} />}

            {/* Expense Type */}
            {!form.recurring && !editingSeriesId && <ExpenseTypeField
              value={form.expense_type}
              onChange={(v) => setForm({ ...form, expense_type: v })}
              taxNotes={form.tax_notes}
              onTaxNotesChange={(v) => setForm({ ...form, tax_notes: v })}
            />}

            <div className="space-y-2">
              <Label className="font-body">Scope</Label>
              <Select value={form.scope} onValueChange={(v) => setForm({ ...form, scope: v })}>
                <SelectTrigger aria-label="Scope" className="font-body"><SelectValue placeholder="Select scope" /></SelectTrigger>
                <SelectContent>
                  {scopeOptions.map((s) => (
                    <SelectItem key={s.value} value={s.value} className="font-body">{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
                <Label className="font-body">Status</Label>
                <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v, completed_date: v === "completed" ? prefillCompletedDate(form.completed_date, form.scheduled_date) : form.completed_date })}>
                  <SelectTrigger aria-label="Status" className="font-body"><SelectValue placeholder="Select status" /></SelectTrigger>
                  <SelectContent>
                    {statusOptionsShown.map((o) => (
                      <SelectItem key={o.value} value={o.value} className="font-body">{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

            {form.status === "completed" && (
              <div className="space-y-2">
                <Label className="font-body">Date completed *</Label>
                <DateField value={form.completed_date} onChange={(v) => setForm({ ...form, completed_date: v, scheduled_date: v })} className="font-body" />
                <p className="font-body text-xs text-muted-foreground">When the work actually happened.</p>
              </div>
            )}

            <Button type="submit" className="w-full rounded-full bg-accent text-accent-foreground hover:bg-accent/90 font-body font-semibold" disabled={saveMutation.isPending || !form.property_id || (showNewVendor && !hasContactName(newVendor)) || (showNewComponent && !newComponentName)}>
              {saveMutation.isPending ? "Saving..." : editingId ? "Save Changes" : form.recurring ? "Create Recurring Series" : "Add Entry"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Photo preview dialog */}
      <Dialog open={!!previewImage} onOpenChange={() => setPreviewImage(null)}>
        <DialogContent className="max-w-2xl p-2">
          {previewImage && (
            <SignedImage
              bucket="maintenance-photos"
              storedValue={previewImage}
              alt="Maintenance photo"
              className="w-full rounded-lg"
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Post-save component update sheet */}
      {sheetData && (
        <ComponentUpdateSheet
          open={sheetOpen}
          onOpenChange={(o) => {
            setSheetOpen(o);
            if (!o) {
              // Fully unmount the sheet and clear any leftover overlay lock
              setTimeout(() => { setSheetData(null); document.body.style.pointerEvents = ""; }, 300);
            }
          }}
          logId={sheetData.logId}
          logDate={sheetData.logDate}
          logCost={sheetData.logCost}
          logContactName={sheetData.logContactName}
          componentId={sheetData.componentId}
          componentName={sheetData.componentName}
          componentType={sheetData.componentType}
          systemLabel={sheetData.systemLabel}
          isNewComponent={sheetData.isNewComponent}
          propertyId={sheetData.propertyId}
          existingComponent={sheetData.componentId ? homeComponents.find((c) => c.id === sheetData.componentId) : null}
        />
      )}

      {properties.length === 0 ? (
        <Card className="border-dashed border-2 border-border/50">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Wrench className="mb-4 h-10 w-10 text-muted-foreground/50" />
            <h3 className="mb-1 font-display text-lg font-semibold">Add a property first</h3>
            <p className="font-body text-sm text-muted-foreground">You need at least one property to start logging maintenance</p>
          </CardContent>
        </Card>
      ) : isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <Card key={i} className="animate-pulse border-border/50"><CardContent className="p-4"><div className="h-16 rounded bg-muted" /></CardContent></Card>)}
        </div>
      ) : logs.length === 0 ? (
        <Card className="border-dashed border-2 border-border/50">
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Wrench className="mb-4 h-12 w-12 text-muted-foreground/40" />
            <h3 className="mb-1 font-display text-lg font-semibold">Your maintenance timeline starts here</h3>
            <p className="font-body text-sm text-muted-foreground text-center max-w-md mb-5">
              Log your first repair, service call, or improvement to start building your home's complete history.
            </p>
            <div className="flex gap-3">
              <Button className="rounded-full bg-accent text-accent-foreground hover:bg-accent/90 font-body" onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" /> Log First Entry
              </Button>
              {propertySummaries.length > 0 && (
                <Button variant="outline" className="rounded-full font-body" onClick={() => onNavigate?.("contractor-links")}>
                  <Users className="mr-2 h-4 w-4" /> Share Link with Contractor
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          <Tabs value={activeTab} onValueChange={(v) => setLogParam("tab", v)}>
            <TabsList className="grid w-full grid-cols-4 sm:inline-flex sm:w-auto">
              {LOG_TABS.map((t) => (
                <TabsTrigger key={t.value} value={t.value} className="font-body text-xs sm:text-sm">
                  {t.label}
                  <span className="ml-1.5 rounded-full bg-muted-foreground/15 px-1.5 text-[10px] font-medium text-muted-foreground">
                    {tabLogs[t.value].length}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search this home's log"
              placeholder="Search this home's log..."
              value={searchText}
              onChange={(e) => setLogParam("q", e.target.value)}
              className="pl-9 font-body"
            />
          </div>
          {visibleLogs.length === 0 && (
            <p className="py-6 text-center font-body text-sm text-muted-foreground">
              {needle ? "No entries match your search." : LOG_TABS.find((t) => t.value === activeTab)!.empty}
            </p>
          )}
          {visibleLogs.map((log: any) => {
            const cfg = statusConfig[log.status] || statusConfig.pending;
            const StatusIcon = cfg.icon;
            const logDocCount = (docCounts as Record<string, number>)[log.id] || 0;
            const isExpanded = expandedLog === log.id;
            return (
              <Card key={log.id} className="border-border/50 transition-shadow hover:shadow-card-hover">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-start gap-4">
                      {log.image_url ? (
                        <SignedImage
                          bucket="maintenance-photos"
                          storedValue={log.image_url}
                          alt={log.title}
                          className="h-10 w-10 shrink-0 rounded-xl object-cover cursor-pointer hover:opacity-80 transition-opacity"
                          onClick={() => setPreviewImage(log.image_url)}
                        />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary">
                          <Wrench className="h-5 w-5 text-muted-foreground" />
                        </div>
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-display text-sm font-semibold">{log.title}</h4>
                          {isLogOverdue(log, today) && (
                            <Badge variant="destructive" className="font-body text-[10px] px-1.5 py-0">Overdue</Badge>
                          )}
                          {log.scope && log.scope !== "routine" && (
                            <Badge variant={log.scope === "major_repair" ? "destructive" : "outline"} className="font-body text-[10px] px-1.5 py-0">
                              {scopes.find((s) => s.value === log.scope)?.label ?? log.scope}
                            </Badge>
                          )}
                          {log.expense_type === "capital_improvement" && (
                            <Badge className="bg-emerald-500/15 text-emerald-700 border-emerald-500/30 font-body text-[10px] px-1.5 py-0">
                              <TrendingUp className="mr-0.5 h-3 w-3" />Improvement
                            </Badge>
                          )}
                          {log.recurring_series_id && (
                            <Badge variant="outline" className="font-body text-[10px] px-1.5 py-0"><Repeat className="mr-0.5 h-3 w-3" />Recurring</Badge>
                          )}
                          {(log.paid_with === "business" || log.paid_with === "mixed") && (
                            <Badge variant="outline" className="font-body text-[10px] px-1.5 py-0 border-accent/50 text-accent">
                              <Briefcase className="mr-0.5 h-3 w-3" />{log.paid_with === "business" ? "Business" : "Mixed"}{log.paid_with_last4 ? ` ··${log.paid_with_last4}` : ""}
                            </Badge>
                          )}
                          {log.reference_code && (
                            <span className="font-mono text-[10px] bg-muted px-1.5 py-0.5 rounded text-muted-foreground">{log.reference_code}</span>
                          )}
                          {logDocCount > 0 && (
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-muted-foreground cursor-pointer" onClick={() => setExpandedLog(isExpanded ? null : log.id)}>
                              <Paperclip className="mr-0.5 h-3 w-3" />{logDocCount}
                            </Badge>
                          )}
                        </div>
                        <p className="font-body text-xs text-muted-foreground">
                          {log.properties?.name} · {categoryLabel(log.category)}
                          {log.cost ? ` · $${Number(log.cost).toFixed(2)}` : ""}
                        </p>
                        {log.home_contacts && (
                          <p className="font-body text-xs text-accent">
                            <Users className="mr-1 inline h-3 w-3" />
                            {contactLabel(log.home_contacts)}
                          </p>
                        )}
                        {log.status === "completed" && log.completed_date && (
                          <p className="mt-0.5 font-body text-xs text-muted-foreground">
                            Completed: {formatDateOnly(log.completed_date)}
                          </p>
                        )}
                        {log.scheduled_date && log.status !== "completed" && (
                          <p className="mt-0.5 font-body text-xs text-muted-foreground">
                            Scheduled: {formatDateOnly(log.scheduled_date)}
                          </p>
                        )}
                        {log.scheduled_date && log.status !== "completed" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="-ml-2 mt-1 h-7 px-2 font-body text-xs text-muted-foreground"
                            onClick={() => downloadIcs({
                              title: log.title,
                              description: log.description,
                              date: log.scheduled_date,
                              location: getPropertyDisplayName(log.properties),
                            })}
                          >
                            <CalendarPlus className="mr-1 h-3.5 w-3.5" /> Add to calendar
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {log.image_url && (
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setPreviewImage(log.image_url)}>
                          <ImageIcon className="h-4 w-4" />
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Edit entry" onClick={() => openEdit(log)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      {canEditAny && Number(log.cost) > 0 && !log.recurring_series_id && (
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Split entry" title="Split entry" onClick={() => setSplitLog(log)}>
                          <Scissors className="h-4 w-4" />
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => { if (confirm("Delete this maintenance log?")) deleteLog.mutate(log.id); }}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                      <Badge variant={cfg.variant} className="font-body text-xs">
                        <StatusIcon className="mr-1 h-3 w-3" />{cfg.label}
                      </Badge>
                      {log.status !== "completed" && (
                        <Select value={log.status} onValueChange={(v) => {
                          // No date to use: ask for the real completion date instead of guessing
                          if (v === "completed" && !log.completed_date && !log.scheduled_date) {
                            openEdit(log);
                            setForm((f) => ({ ...f, status: "completed", completed_date: "" }));
                            return;
                          }
                          updateStatus.mutate({ id: log.id, status: v });
                        }}>
                          <SelectTrigger className="h-8 w-8 border-0 p-0 [&>svg]:hidden">
                            <span className="sr-only">Change status</span>
                            <span className="text-xs">⋮</span>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="pending" className="font-body text-xs">Pending</SelectItem>
                            <SelectItem value="in_progress" className="font-body text-xs">In Progress</SelectItem>
                            <SelectItem value="completed" className="font-body text-xs">Completed</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 border-t border-border/50 pt-3">
                      <LinkedDocuments
                        maintenanceLogId={log.id}
                        propertyId={log.property_id}
                        propertyName={getPropertyDisplayName(log.properties)}
                        defaultCategory="maintenance_photo"
                        onViewAll={() => onNavigate?.("documents")}
                      />
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <BulkClassifyDialog open={bulkClassifyOpen} onOpenChange={setBulkClassifyOpen} />
      <SplitLogDialog log={splitLog} onClose={() => setSplitLog(null)} />

      {replaceDialog && (
        <ReplacementConfirmDialog
          open={!!replaceDialog}
          onOpenChange={(o) => { if (!o) setReplaceDialog(null); }}
          existingName={replaceDialog.existing.name}
          onYes={async () => {
            const retired = replaceDialog.logDate || todayDateOnly();
            const { error } = await supabase
              .from("home_items")
              .update({
                status: "replaced",
                retired_at: retired,
                retirement_log_id: replaceDialog.logId,
              })
              .eq("id", replaceDialog.existing.id);
            if (error) {
              toast({ title: "Could not retire component", description: error.message, variant: "destructive" });
            } else {
              toast({ title: `${replaceDialog.existing.name} retired — its history stays on your timeline.` });
              queryClient.invalidateQueries({ queryKey: ["home_items"] });
              queryClient.invalidateQueries({ queryKey: ["home_components_for_property"] });
            }
            setReplaceDialog(null);
          }}
          onNo={() => setReplaceDialog(null)}
          onAddNew={() => {
            // Prefill inventory form + carry the log id so the new item's retirement links back
            setPendingInventoryAction({
              mode: "add",
              category: replaceDialog.logCategory || replaceDialog.existing.category || "general",
              timestamp: Date.now(),
              prefill: {
                name: replaceDialog.existing.name,
                system_key: (replaceDialog.existing as any).system_key || "",
                install_date: replaceDialog.logDate || todayDateOnly(),
                purchase_price: replaceDialog.logCost || "",
              },
              retirement_log_id: replaceDialog.logId,
            });
            setReplaceDialog(null);
            onNavigate?.("inventory");
          }}
        />
      )}
    </div>
  );
};

export default MaintenanceLogSection;
