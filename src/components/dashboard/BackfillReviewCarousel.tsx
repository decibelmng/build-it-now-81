import { useState, useCallback, useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { X, Circle, CheckCircle2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import { calculateComponentCompleteness } from "@/lib/componentCompleteness";
import { cn } from "@/lib/utils";
import { formatDateOnly, parseDateOnly } from "@/lib/dateOnly";

const WARRANTY_OPTIONS = [
  { value: "1", label: "1 year" },
  { value: "2", label: "2 years" },
  { value: "3", label: "3 years" },
  { value: "5", label: "5 years" },
  { value: "10", label: "10 years" },
  { value: "15", label: "15 years" },
  { value: "25", label: "25 years" },
  { value: "lifetime", label: "Lifetime" },
];

const SYSTEM_OPTIONS = [
  "Roof", "HVAC System", "Water Heater", "Exterior Paint", "Appliance", "Plumbing",
  "Electrical", "Windows", "Doors", "Flooring", "Landscaping",
];
const NOT_A_SYSTEM = "__not_a_system__";
const SUGGESTED = "__suggested__";

export interface BackfillComponent {
  id: string;
  name: string;
  category: string;
}

export interface BackfillItem {
  logId: string;
  logTitle: string;
  logDate: string | null;
  logCost: number | null;
  logContactName: string | null;
  logCategory: string;
  componentId: string | null;
  componentName: string | null;
  componentType: string | null;
  isNewComponent: boolean;
  confidence: number;
  existingComponentUpdatedAt: string | null;
  propertyId: string;
}

interface BackfillReviewCarouselProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: BackfillItem[];
  /** Active home components of this property, used when the user picks a different system. */
  homeComponents?: BackfillComponent[];
  onNavigate?: (section: string) => void;
}

const ProgressRing = ({ from, to }: { from: number; to: number }) => {
  const [progress, setProgress] = useState(from);
  const radius = 54;
  const stroke = 8;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (progress / 100) * circumference;

  useEffect(() => {
    const timer = setTimeout(() => setProgress(to), 100);
    return () => clearTimeout(timer);
  }, [to]);

  return (
    <div className="relative inline-flex items-center justify-center">
      <svg width="140" height="140" className="-rotate-90">
        <circle cx="70" cy="70" r={radius} fill="none" stroke="hsl(var(--muted))" strokeWidth={stroke} />
        <circle
          cx="70" cy="70" r={radius} fill="none"
          stroke="hsl(var(--accent))"
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-all duration-[1500ms] ease-out"
        />
      </svg>
      <span className="absolute font-display text-2xl font-bold">{Math.round(progress)}%</span>
    </div>
  );
};

const BackfillReviewCarousel = ({ open, onOpenChange, items, homeComponents = [], onNavigate }: BackfillReviewCarouselProps) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [updatedCount, setUpdatedCount] = useState(0);
  const [reviewed, setReviewed] = useState(0);
  const [slideDir, setSlideDir] = useState<"left" | "right" | null>(null);
  const [processing, setProcessing] = useState(false);
  const [showCompletion, setShowCompletion] = useState(false);
  const [startAccuracy, setStartAccuracy] = useState(0);
  const [endAccuracy, setEndAccuracy] = useState(0);

  // Per-card editable fields
  const [brand, setBrand] = useState("");
  const [warrantyLength, setWarrantyLength] = useState("");
  const [warrantyProvider, setWarrantyProvider] = useState("");
  const [nextServiceDate, setNextServiceDate] = useState("");
  // null = keep the suggested system; otherwise a SYSTEM_OPTIONS value or NOT_A_SYSTEM
  const [chosenSystem, setChosenSystem] = useState<string | null>(null);
  // Components created earlier in this review, so the same system is not created twice
  const [createdComponents, setCreatedComponents] = useState<BackfillComponent[]>([]);

  // Calculate starting accuracy on open
  const startAccuracyRef = useRef(false);
  useEffect(() => {
    if (open && !startAccuracyRef.current && items.length > 0) {
      startAccuracyRef.current = true;
      supabase
        .from("home_items")
        .select("data_completeness")
        .eq("property_id", items[0].propertyId)
        .eq("item_type", "home_component")
        .then(({ data }) => {
          if (data && data.length > 0) {
            const avg = data.reduce((s, c) => s + (c.data_completeness ?? 0), 0) / data.length;
            setStartAccuracy(Math.round(avg));
          }
        });
    }
    if (!open) {
      startAccuracyRef.current = false;
    }
  }, [open, items]);

  const resetFields = () => {
    setBrand("");
    setWarrantyLength("");
    setWarrantyProvider("");
    setNextServiceDate("");
    setChosenSystem(null);
  };

  const total = items.length;
  const item = items[currentIndex];
  const isLast = currentIndex >= total - 1;

  const finishCarousel = useCallback(async () => {
    // Calculate end accuracy
    const { data } = await supabase
      .from("home_items")
      .select("data_completeness")
      .eq("property_id", items[0]?.propertyId)
      .eq("item_type", "home_component");
    if (data && data.length > 0) {
      const avg = data.reduce((s, c) => s + (c.data_completeness ?? 0), 0) / data.length;
      setEndAccuracy(Math.round(avg));
    }
    setShowCompletion(true);
    queryClient.invalidateQueries({ queryKey: ["unlinked_logs_backfill"] });
    queryClient.invalidateQueries({ queryKey: ["home_components_backfill"] });
  }, [items, queryClient]);

  const advanceToNext = useCallback(() => {
    setSlideDir("left");
    setTimeout(() => {
      resetFields();
      if (isLast) {
        finishCarousel();
      } else {
        setCurrentIndex((i) => i + 1);
      }
      setSlideDir(null);
    }, 250);
  }, [isLast, finishCarousel]);

  // "Wrong system?" select: which option is the suggestion, and what the user chose instead
  const suggestedName = item ? item.componentName || item.componentType || "Component" : "Component";
  const suggestedOption = item
    ? SYSTEM_OPTIONS.find((o) =>
        [item.componentName, item.componentType].some((v) => v && v.toLowerCase() === o.toLowerCase()),
      ) ?? null
    : null;
  const selectValue = chosenSystem ?? suggestedOption ?? SUGGESTED;
  const notASystem = chosenSystem === NOT_A_SYSTEM;
  const overrideSystem = chosenSystem && !notASystem ? chosenSystem : null;
  const overrideExisting = overrideSystem
    ? [...homeComponents, ...createdComponents].find(
        (c) =>
          c.name.toLowerCase() === overrideSystem.toLowerCase() ||
          c.category.toLowerCase() === overrideSystem.toLowerCase(),
      ) ?? null
    : null;
  const willCreate = overrideSystem ? !overrideExisting : !!item?.isNewComponent;

  const handleSystemChange = (value: string) => {
    // Picking the suggestion again means "no change"
    setChosenSystem(value === SUGGESTED || value === suggestedOption ? null : value);
  };

  const handleUpdate = async () => {
    if (!user || !item) return;
    setProcessing(true);
    try {
      let targetComponentId = item.componentId;
      let createNew = item.isNewComponent || !targetComponentId;
      let newName = item.componentName || item.componentType || "Component";
      let newCategory = (item.componentType || item.logCategory || "general").toLowerCase();
      if (overrideSystem) {
        targetComponentId = overrideExisting?.id ?? null;
        createNew = !overrideExisting;
        newName = overrideSystem;
        newCategory = overrideSystem.toLowerCase();
      }

      // Defensive check for empty updates
      if (!item.propertyId) {
        toast({ title: "Missing property ID", variant: "destructive" });
        return;
      }

      if (createNew || !targetComponentId) {
        const { data: newComp, error } = await supabase
          .from("home_items")
          .insert({
            user_id: user.id,
            property_id: item.propertyId,
            name: newName,
            category: newCategory,
            item_type: "home_component",
            brand: brand || null,
            install_date: item.logDate || null,
            last_maintained: item.logDate || null,
            estimated_value: item.logCost || null,
            warranty_expiry: warrantyLength && item.logDate
              ? warrantyLength === "lifetime" ? "2099-12-31" : calcExpiry(item.logDate, parseInt(warrantyLength))
              : null,
          })
          .select("id")
          .single();
        if (error) throw error;
        targetComponentId = newComp.id;
        setCreatedComponents((prev) => [...prev, { id: newComp.id, name: newName, category: newCategory }]);
      } else {
        const updates: Record<string, unknown> = {
          last_maintained: item.logDate || undefined,
          last_updated_from_log_id: item.logId,
          last_updated_at: new Date().toISOString(),
        };
        if (brand) updates.brand = brand;
        if (item.logCost) updates.estimated_value = item.logCost;
        if (warrantyLength && item.logDate) {
          updates.warranty_expiry = warrantyLength === "lifetime"
            ? "2099-12-31" : calcExpiry(item.logDate, parseInt(warrantyLength));
        }
        if (nextServiceDate) updates.last_maintained = nextServiceDate;

        await supabase.from("home_items").update(updates).eq("id", targetComponentId);
      }

      // Recalculate completeness
      const completeness = calculateComponentCompleteness({
        install_date: item.logDate,
        brand: brand || null,
        warranty_expiry: warrantyLength ? "set" : null,
        last_maintained: item.logDate,
        estimated_value: item.logCost,
        last_updated_from_log_id: item.logId,
      });
      await supabase.from("home_items")
        .update({ data_completeness: completeness, last_updated_from_log_id: item.logId, last_updated_at: new Date().toISOString() })
        .eq("id", targetComponentId!);

      // Update maintenance log
      await supabase.from("maintenance_logs")
        .update({ component_id: targetComponentId, component_updated: true })
        .eq("id", item.logId);

      setUpdatedCount((c) => c + 1);
      setReviewed((r) => r + 1);
      advanceToNext();
    } catch (err) {
      toast({ title: "Error", description: err instanceof Error ? err.message : "Failed to update", variant: "destructive" });
    } finally {
      setProcessing(false);
    }
  };

  const handleSkip = async () => {
    if (!item) return;
    setProcessing(true);
    try {
      await supabase.from("maintenance_logs")
        .update({ component_update_skipped: true })
        .eq("id", item.logId);
      setReviewed((r) => r + 1);
      advanceToNext();
    } finally {
      setProcessing(false);
    }
  };

  const handleClose = () => {
    if (!showCompletion && reviewed > 0 && reviewed < total) {
      const exit = confirm(`You've reviewed ${reviewed} of ${total}. Exit? You can come back anytime.`);
      if (!exit) return;
    }
    queryClient.invalidateQueries({ queryKey: ["unlinked_logs_backfill"] });
    queryClient.invalidateQueries({ queryKey: ["home_components_backfill"] });
    setCurrentIndex(0);
    setReviewed(0);
    setUpdatedCount(0);
    setShowCompletion(false);
    setCreatedComponents([]);
    resetFields();
    onOpenChange(false);
  };

  if (!item && !showCompletion) return null;

  // COMPLETION SCREEN
  if (showCompletion) {
    const didUpdate = updatedCount > 0;
    return (
      <Dialog open={open} onOpenChange={handleClose}>
        <DialogContent className="max-w-lg p-0 gap-0 [&>button]:hidden">
          <div className="flex justify-end px-5 pt-5">
            <button onClick={handleClose} className="text-muted-foreground hover:text-foreground transition-colors">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="flex flex-col items-center text-center px-8 pb-8">
            {didUpdate ? (
              <>
                <span className="text-5xl mb-4">🎉</span>
                <h2 className="font-display text-xl font-bold mb-2">All caught up!</h2>
                <p className="font-body text-sm text-muted-foreground mb-6">
                  You updated {updatedCount} component{updatedCount !== 1 ? "s" : ""} and your savings forecast is now {endAccuracy}% accurate (up from {startAccuracy}%).
                </p>
                <ProgressRing from={startAccuracy} to={endAccuracy} />
                <div className="mt-6 space-y-3 w-full">
                  <Button
                    className="w-full rounded-full bg-accent text-accent-foreground hover:bg-accent/90 font-body font-semibold"
                    onClick={() => {
                      handleClose();
                      if (onNavigate) onNavigate("savings");
                    }}
                  >
                    View My Savings Forecast
                  </Button>
                  <button
                    onClick={handleClose}
                    className="font-body text-sm text-muted-foreground hover:text-foreground transition-colors"
                  >
                    Back to Dashboard
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="text-5xl mb-4">👍</span>
                <h2 className="font-display text-xl font-bold mb-2">No worries!</h2>
                <p className="font-body text-sm text-muted-foreground mb-6">
                  Your maintenance logs are still saved. You can link them to components anytime from the Components tab.
                </p>
                <Button
                  className="w-full rounded-full bg-accent text-accent-foreground hover:bg-accent/90 font-body font-semibold"
                  onClick={handleClose}
                >
                  Back to Dashboard
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const displayName = suggestedName;
  const systemSelect = (
    <Select value={selectValue} onValueChange={handleSystemChange}>
      <SelectTrigger aria-label="System" className="font-body h-8 w-auto min-w-[9rem] max-w-full gap-2 text-sm font-medium">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {!suggestedOption && (
          <SelectItem value={SUGGESTED} className="font-body text-sm">{displayName}</SelectItem>
        )}
        {SYSTEM_OPTIONS.map((o) => (
          <SelectItem key={o} value={o} className="font-body text-sm">{o}</SelectItem>
        ))}
        <SelectSeparator />
        <SelectItem value={NOT_A_SYSTEM} className="font-body text-sm">
          Not a home system (furniture, decor, other)
        </SelectItem>
      </SelectContent>
    </Select>
  );

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-lg max-h-[95vh] overflow-y-auto p-0 gap-0 [&>button]:hidden">
        {/* Custom close button */}
        <div className="flex items-center justify-between px-5 pt-5 pb-2">
          <span className="font-body text-xs text-muted-foreground">
            {reviewed} reviewed
          </span>
          <button onClick={handleClose} className="text-muted-foreground hover:text-foreground transition-colors">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Card content with slide animation */}
        <div className={cn(
          "px-5 pb-5 transition-all duration-250 ease-in-out",
          slideDir === "left" && "opacity-0 -translate-x-4",
        )}>
          {/* Header */}
          <h2 className="font-display text-base font-semibold mb-0.5">
            Item {currentIndex + 1} of {total}: {item!.logTitle}
          </h2>
          <p className="font-body text-xs text-muted-foreground mb-4">
            From your log entry on {item!.logDate ? formatDateOnly(item!.logDate, "MMM d, yyyy") : "unknown date"}
          </p>

          {/* Detected Component */}
          <div className="rounded-lg border border-border/50 bg-muted/30 p-3 mb-4">
            <div className="flex flex-wrap items-center gap-2">
              {notASystem ? (
                <Circle className="h-2.5 w-2.5 fill-muted-foreground text-muted-foreground shrink-0" />
              ) : willCreate ? (
                <Badge className="bg-primary/15 text-primary border-primary/30 text-[10px]">NEW</Badge>
              ) : (
                <Circle className="h-2.5 w-2.5 fill-accent text-accent shrink-0" />
              )}
              {systemSelect}
              {!notASystem && willCreate && (
                <span className="font-body text-xs text-muted-foreground">(new — will be created)</span>
              )}
              {!chosenSystem && !item!.isNewComponent && item!.existingComponentUpdatedAt && (
                <span className="font-body text-xs text-muted-foreground">
                  (last updated {format(new Date(item!.existingComponentUpdatedAt), "MMM d, yyyy")})
                </span>
              )}
            </div>
            <p className="font-body text-[11px] text-muted-foreground mt-1.5">Wrong system? Change it here.</p>
          </div>

          {/* Pre-filled data chips */}
          <div className="flex flex-wrap gap-2 mb-4">
            {item!.logDate && (
              <Badge variant="outline" className="font-body text-xs">📅 {formatDateOnly(item!.logDate, "MMM d, yyyy")}</Badge>
            )}
            {item!.logCost != null && (
              <Badge variant="outline" className="font-body text-xs">💰 ${item!.logCost.toLocaleString()}</Badge>
            )}
            {item!.logContactName && (
              <Badge variant="outline" className="font-body text-xs">👤 {item!.logContactName}</Badge>
            )}
          </div>

          {/* Editable fields */}
          {!notASystem && (
          <div className="space-y-3 mb-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="font-body text-xs">Model / Brand</Label>
                <Input placeholder="e.g. Carrier 24ACC6" value={brand} onChange={(e) => setBrand(e.target.value)} className="font-body h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="font-body text-xs">Warranty Length</Label>
                <Select value={warrantyLength} onValueChange={setWarrantyLength}>
                  <SelectTrigger className="font-body h-8 text-sm"><SelectValue placeholder="Select..." /></SelectTrigger>
                  <SelectContent>
                    {WARRANTY_OPTIONS.map((w) => (
                      <SelectItem key={w.value} value={w.value} className="font-body text-sm">{w.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="font-body text-xs">Warranty Provider</Label>
                <Input placeholder="e.g. Carrier Inc." value={warrantyProvider} onChange={(e) => setWarrantyProvider(e.target.value)} className="font-body h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="font-body text-xs">Next Service Date</Label>
                <DateField value={nextServiceDate} onChange={(v) => setNextServiceDate(v)} className="font-body h-8 text-sm" />
              </div>
            </div>
          </div>
          )}

          {/* Bottom buttons */}
          <div className="flex gap-3">
            <Button
              variant="outline"
              className="flex-1 rounded-full font-body"
              onClick={handleSkip}
              disabled={processing}
            >
              ❌ Skip
            </Button>
            <Button
              className="flex-1 rounded-full bg-accent text-accent-foreground hover:bg-accent/90 font-body font-semibold"
              onClick={notASystem ? handleSkip : handleUpdate}
              disabled={processing}
            >
              {processing
                ? "Saving..."
                : notASystem
                  ? "Skip this item"
                  : overrideSystem
                    ? `✅ Update ${overrideSystem}`
                    : item!.isNewComponent ? `✅ Create & Link` : `✅ Update ${displayName}`}
            </Button>
          </div>

          {/* Progress dots */}
          <div className="flex justify-center gap-1.5 mt-4">
            {items.map((_, i) => (
              <div
                key={i}
                className={cn(
                  "h-2 w-2 rounded-full transition-colors",
                  i === currentIndex ? "bg-accent" : i < currentIndex ? "bg-accent/40" : "bg-border"
                )}
              />
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

function calcExpiry(startDate: string, years: number): string {
  const d = parseDateOnly(startDate);
  d.setFullYear(d.getFullYear() + years);
  return format(d, "yyyy-MM-dd");
}

export default BackfillReviewCarousel;
