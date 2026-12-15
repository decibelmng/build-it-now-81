import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Home, Wrench, DollarSign, Clock, CheckCircle2, AlertTriangle, FileText, Users, TrendingUp, X, Shield, Sparkles, ArrowUpRight, Receipt, CalendarClock, ChevronRight } from "lucide-react";
import { format, parseISO } from "date-fns";
import { useCostBasisForProperty } from "@/hooks/useCostBasisSummary";
import { usePropertyEquityForProperty } from "@/hooks/usePropertyEquity";
import QuickStartChecklist from "./QuickStartChecklist";
import QuickLogCard from "./QuickLogCard";
import WarrantyAlerts from "./WarrantyAlerts";
import ComponentBackfillCard from "./ComponentBackfillCard";
import RegistryMigrationCard from "./RegistryMigrationCard";
import AnalyticsInsights from "./AnalyticsInsights";
import { useCurrentProperty } from "@/hooks/useCurrentProperty";
import { usePropertyCovers } from "@/hooks/usePropertyCovers";
import { formatDateOnly, logActivityDate } from "@/lib/dateOnly";
import { isLogOverdue, todayEastern } from "@/lib/logOverdue";
import { sectionToPath } from "@/lib/propertyRoutes";
import { usePropertyForecast } from "@/hooks/usePropertyForecast";


// Where each stat card leads when clicked.
const STAT_CARD_SECTION: Record<string, string> = {
  "Home Value": "equity",
  Equity: "equity",
  Appreciation: "equity",
  "Cost Basis": "basis",
  "Pending Tasks": "maintenance",
  "Total Spent": "maintenance",
  Completed: "maintenance",
  "Monthly Savings": "savings",
  Documents: "documents",
  Contacts: "contacts",
  Properties: "properties",
};

const DashboardOverview = ({ onNavigate }: { onNavigate?: (section: string) => void }) => {
  const { user } = useAuth();
  const { slug } = useParams<{ slug: string }>();
  const routerNavigate = useNavigate();
  // The Overview route passes no onNavigate, so fall back to URL navigation.
  const goTo = (section: string) => {
    if (onNavigate) return onNavigate(section);
    if (slug) routerNavigate(sectionToPath(section, slug));
  };

  const { data: properties = [] } = useQuery({
    queryKey: ["properties", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("properties").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!user,
  });

  const { data: logs = [] } = useQuery({
    queryKey: ["maintenance_logs_overview", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("maintenance_logs")
        .select("id, title, status, cost, category, property_id, created_at, completed_date, scheduled_date, properties(name)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).sort((a, b) => {
        const dateA = logActivityDate(a) || a.created_at.slice(0, 10);
        const dateB = logActivityDate(b) || b.created_at.slice(0, 10);
        if (dateA !== dateB) return dateA < dateB ? 1 : -1;
        return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0;
      });
    },
    enabled: !!user,
  });

  const { data: documents = [] } = useQuery({
    queryKey: ["documents_count", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("documents").select("id, property_id");
      if (error) throw error;
      return data;
    },
    enabled: !!user,
  });

  const { data: contacts = [] } = useQuery({
    queryKey: ["contacts_count", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("home_contacts").select("id, property_id");
      if (error) throw error;
      return data;
    },
    enabled: !!user,
  });

  const { selectedPropertyId, activePropertyId } = useCurrentProperty();
  const scopeFilter = <T extends { property_id?: string | null }>(rows: T[]) =>
    selectedPropertyId ? rows.filter((r) => r.property_id === selectedPropertyId) : [];

  const scopedLogs = scopeFilter(logs as any[]);
  const scopedDocuments = scopeFilter(documents as any[]);
  const scopedContacts = scopeFilter(contacts as any[]);

  const totalSpent = scopedLogs.reduce((sum, l) => sum + (Number(l.cost) || 0), 0);
  const pendingCount = scopedLogs.filter((l) => l.status === "pending").length;
  const inProgressCount = scopedLogs.filter((l) => l.status === "in_progress").length;
  const completedCount = scopedLogs.filter((l) => l.status === "completed").length;
  const recentLogs = scopedLogs.slice(0, 5);

  const fmtCurrency = (n: number) =>
    `$${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

  const { data: covers } = usePropertyCovers(activePropertyId ? [activePropertyId] : []);
  const coverUrl = activePropertyId ? covers?.[activePropertyId] : undefined;
  const { data: equity } = usePropertyEquityForProperty(activePropertyId ?? undefined);
  const { data: basisRow } = useCostBasisForProperty(activePropertyId ?? undefined);
  const activeProperty: any = properties.find((p: any) => p.id === activePropertyId);

  const { forecast, isRenter } = usePropertyForecast(activePropertyId);
  const showForecast = !!forecast && !isRenter;
  const monthlySavings = forecast ? `${fmtCurrency(forecast.recommendedMonthlySavings)}/mo` : "—";
  const confidencePct = forecast ? Math.round(forecast.confidence) : 0;
  const topSuggestion = forecast?.suggestedItems[0];

  // Next up: open work that has a scheduled date, soonest first.
  const today = todayEastern();
  const upcomingLogs = scopedLogs
    .filter((l) => l.status !== "completed" && l.scheduled_date)
    .sort((a, b) => (a.scheduled_date < b.scheduled_date ? -1 : a.scheduled_date > b.scheduled_date ? 1 : 0));
  const nextUp = upcomingLogs[0];
  const overdueCount = upcomingLogs.filter((l) => isLogOverdue(l, today)).length;

  const [dismissedBanner, setDismissedBanner] = useState(false);
  const hasCosts = totalSpent > 0;
  const purchasePrice = Number(basisRow?.purchase_price ?? equity?.purchase_price) || 0;
  const purchaseDate = basisRow?.purchase_date ?? equity?.purchase_date ?? null;
  const hasPurchasePrice = (basisRow?.purchase_price ?? equity?.purchase_price) != null;
  const isFuturePurchase = !!purchaseDate && purchaseDate > format(new Date(), "yyyy-MM-dd");
  const closingLabel = isFuturePurchase ? `Closing ${format(parseISO(purchaseDate!), "MMM d, yyyy")}` : null;
  const showOnboardingBanner = hasCosts && !hasPurchasePrice && !dismissedBanner;

  const costBasis = {
    totalPurchasePrice: purchasePrice,
    totalImprovements: Number(basisRow?.total_improvements) || 0,
    totalAdjustedBasis: Number(basisRow?.adjusted_basis) || 0,
    improvementCount: Number(basisRow?.improvement_count) || 0,
    earliestPurchaseDate: purchaseDate,
  };

  // Active property only
  const totalValue = Number(equity?.current_estimated_value) || 0;
  const totalEquity = Number(equity?.estimated_equity) || 0;
  const totalAppreciation = isFuturePurchase ? 0 : Number(equity?.appreciation) || 0;
  const totalPurchasePrice = purchasePrice;
  const appreciationPct = totalPurchasePrice > 0 ? (totalAppreciation / totalPurchasePrice) * 100 : 0;
  const hasFinancialData = !!equity && (equity.purchase_price != null || equity.current_estimated_value != null);

  const financialCards = hasFinancialData
    ? [
        {
          label: "Home Value",
          value: totalValue > 0 ? fmtCurrency(totalValue) : "Add value",
          icon: Home,
          color: "text-accent",
        },
        {
          label: "Equity",
          value: totalEquity > 0 ? fmtCurrency(totalEquity) : fmtCurrency(totalValue),
          icon: TrendingUp,
          color: "text-sage",
        },
        {
          label: "Appreciation",
          value: isFuturePurchase ? "—" : totalAppreciation !== 0
            ? `${totalAppreciation > 0 ? "+" : ""}${fmtCurrency(totalAppreciation)}`
            : "$0",
          subValue: !isFuturePurchase && totalPurchasePrice > 0
            ? `(${appreciationPct > 0 ? "+" : ""}${appreciationPct.toFixed(1)}%)`
            : undefined,
          icon: ArrowUpRight,
          color: isFuturePurchase ? "text-muted-foreground" : totalAppreciation >= 0 ? "text-sage" : "text-destructive",
        },
        {
          label: "Cost Basis",
          value: costBasis?.totalAdjustedBasis ? fmtCurrency(costBasis.totalAdjustedBasis) : "$0",
          icon: Receipt,
          color: "text-accent",
        },
        {
          label: "Pending Tasks",
          value: (pendingCount + inProgressCount).toString(),
          icon: Clock,
          color: "text-destructive",
        },
        {
          label: "Monthly Savings",
          value: monthlySavings,
          icon: Shield,
          color: "text-accent",
        },
      ]
    : null;

  const scopedProperties = selectedPropertyId ? properties.filter((p: any) => p.id === selectedPropertyId) : [];
  const defaultCards = [
    { label: "Properties", value: scopedProperties.length.toString(), icon: Home, color: "text-accent" },
    { label: "Total Spent", value: fmtCurrency(totalSpent), icon: DollarSign, color: "text-accent" },
    { label: "Pending Tasks", value: (pendingCount + inProgressCount).toString(), icon: Clock, color: "text-destructive" },
    { label: "Completed", value: completedCount.toString(), icon: CheckCircle2, color: "text-sage" },
    { label: "Documents", value: scopedDocuments.length.toString(), icon: FileText, color: "text-muted-foreground" },
    { label: "Contacts", value: scopedContacts.length.toString(), icon: Users, color: "text-muted-foreground" },
  ];

  const statCards = financialCards || defaultCards;

  const statusIcon: Record<string, React.ElementType> = {
    pending: Clock,
    in_progress: AlertTriangle,
    completed: CheckCircle2,
  };

  const statusColor: Record<string, string> = {
    pending: "text-muted-foreground",
    in_progress: "text-amber-500",
    completed: "text-sage",
  };

  return (
    <div>
      {coverUrl && (
        <div className="mb-6 h-48 overflow-hidden rounded-xl bg-muted md:h-64">
          <img src={coverUrl} alt="Home cover photo" className="h-full w-full object-cover" />
        </div>
      )}
      {/* Hero: the state of this home */}
      <div className="mb-4 rounded-xl bg-primary p-6 text-primary-foreground">
        <p className="font-body text-xs font-semibold uppercase tracking-widest text-primary-foreground/70">
          {activeProperty?.name || "My Home"}
        </p>
        {showForecast ? (
          <>
            <p className="mt-2 font-display text-3xl font-bold md:text-4xl">
              Set aside {fmtCurrency(forecast!.recommendedMonthlySavings)}/mo
            </p>
            <p className="mt-3 font-body text-sm text-primary-foreground/80">
              Forecast is {confidencePct}% personalized
            </p>
            <div
              className="mt-2 h-1 w-full max-w-xs overflow-hidden rounded-full bg-primary-foreground/20"
              role="progressbar"
              aria-valuenow={confidencePct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Forecast personalization"
            >
              <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, confidencePct))}%` }} />
            </div>
            {topSuggestion && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <p className="font-body text-sm">
                  Sharpen it: {topSuggestion.label}
                  {topSuggestion.impact && (
                    <span className="ml-2 text-xs text-primary-foreground/60">{topSuggestion.impact}</span>
                  )}
                </p>
                <Button
                  size="sm"
                  className="h-7 rounded-full bg-accent px-3 font-body text-xs text-accent-foreground hover:bg-accent/90"
                  onClick={() => goTo(/purchase price/i.test(topSuggestion.label) ? "properties" : "home-systems")}
                >
                  Go
                </Button>
              </div>
            )}
            <button
              type="button"
              onClick={() => goTo("savings")}
              className="mt-4 inline-flex items-center gap-1 font-body text-sm font-medium underline underline-offset-4 hover:text-accent"
            >
              See forecast <ChevronRight className="h-4 w-4" />
            </button>
          </>
        ) : (
          <>
            <p className="mt-2 font-display text-xl font-semibold md:text-2xl">
              Log your first expense to start this home's record
            </p>
            <Button
              className="mt-4 rounded-full bg-accent font-body text-accent-foreground hover:bg-accent/90"
              onClick={() => goTo("maintenance")}
            >
              Log an expense
            </Button>
          </>
        )}
      </div>

      {/* Next up */}
      <Card
        className="mb-6 cursor-pointer border-border/50 transition-colors hover:border-accent/50"
        role="button"
        tabIndex={0}
        onClick={() => goTo("maintenance")}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            goTo("maintenance");
          }
        }}
      >
        <CardContent className="flex items-center gap-3 p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary">
            <CalendarClock className="h-5 w-5 text-accent" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-body text-xs uppercase tracking-wide text-muted-foreground">Next up</p>
            {nextUp ? (
              <>
                <p className="truncate font-display text-base font-semibold">{nextUp.title}</p>
                <p className="font-body text-xs text-muted-foreground">{formatDateOnly(nextUp.scheduled_date)}</p>
              </>
            ) : (
              <p className="font-display text-base font-semibold">Nothing scheduled</p>
            )}
          </div>
          {overdueCount > 0 && (
            <span className="shrink-0 rounded-full bg-destructive px-2.5 py-0.5 font-body text-xs font-medium text-destructive-foreground">
              {overdueCount} overdue
            </span>
          )}
          {!nextUp && (
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 rounded-full font-body text-xs"
              onClick={(e) => {
                e.stopPropagation();
                goTo("maintenance");
              }}
            >
              Schedule maintenance
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Quick Start Checklist */}
      <QuickStartChecklist onNavigate={goTo} />

      {/* No PortfolioRollup here — a single-property page never iterates properties. */}


      {/* Onboarding banner — missing purchase price */}
      {showOnboardingBanner && (
        <div className="mb-6 relative flex items-start gap-3 rounded-lg border border-accent/30 bg-accent/5 p-4">
          <TrendingUp className="h-5 w-5 text-accent shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-body text-sm">
              You've logged <strong>{fmtCurrency(totalSpent)}</strong> in home expenses. Add your purchase price to start tracking your adjusted cost basis — this could save you thousands on capital gains tax when you sell.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2 rounded-full font-body text-xs"
              onClick={() => goTo("properties")}
            >
              Add Purchase Price
            </Button>
          </div>
          <button onClick={() => setDismissedBanner(true)} className="text-muted-foreground hover:text-foreground shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Investment Tracker Card */}
      <Card className="mb-8 border-border/50">
        <CardContent className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp className="h-5 w-5 text-accent" />
            <h3 className="font-display text-base font-semibold">Your Home Investment</h3>
          </div>
          {hasPurchasePrice ? (
            <>
              <div className="grid grid-cols-3 gap-4 mb-3">
                <div>
                  <p className="font-body text-xs text-muted-foreground">Purchase Price</p>
                  <p className="font-display text-lg font-bold">{fmtCurrency(costBasis!.totalPurchasePrice)}</p>
                  {closingLabel && <p className="font-body text-[11px] text-muted-foreground">{closingLabel}</p>}
                </div>
                <div>
                  <p className="font-body text-xs text-muted-foreground">Total Improvements</p>
                  <p className="font-display text-lg font-bold text-sage">{fmtCurrency(costBasis!.totalImprovements)}</p>
                </div>
                <div>
                  <p className="font-body text-xs text-muted-foreground">Adjusted Cost Basis</p>
                  <p className="font-display text-xl font-bold text-accent">{fmtCurrency(costBasis!.totalAdjustedBasis)}</p>
                </div>
              </div>
              <p className="font-body text-xs text-muted-foreground">
                {costBasis!.improvementCount} capital improvement{costBasis!.improvementCount !== 1 ? "s" : ""} totaling {fmtCurrency(costBasis!.totalImprovements)}
                {costBasis!.earliestPurchaseDate && !isFuturePurchase ? ` since ${format(parseISO(costBasis!.earliestPurchaseDate), "MMM yyyy")}` : ""}
              </p>
            </>
          ) : (
            <div className="py-4 text-center">
              <p className="font-body text-sm text-muted-foreground mb-3">
                Track your home investment to save on taxes when you sell. Homeowners save an average of $5,000–$15,000 by properly documenting capital improvements.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="rounded-full font-body"
                onClick={() => goTo("properties")}
              >
                Get Started
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Stat cards */}
      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-3">
        {statCards.map((stat) => (
          <Card
            key={stat.label}
            className="cursor-pointer border-border/50 transition-colors hover:border-accent/50"
            role="button"
            tabIndex={0}
            onClick={() => goTo(STAT_CARD_SECTION[stat.label] ?? "overview")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                goTo(STAT_CARD_SECTION[stat.label] ?? "overview");
              }
            }}
          >
            <CardContent className="flex items-center gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary">
                <stat.icon className={`h-5 w-5 ${stat.color}`} />
              </div>
              <div>
                <p className="font-body text-xs text-muted-foreground">{stat.label}</p>
                <p className={`font-display text-lg font-bold ${stat.color}`}>
                  {stat.value}
                  {"subValue" in stat && (stat as any).subValue && (
                    <span className="text-sm font-normal ml-1">{(stat as any).subValue}</span>
                  )}
                </p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Registry Migration Card */}
      {activePropertyId && <RegistryMigrationCard propertyId={activePropertyId} bathroomCount={activeProperty?.bathrooms || undefined} onNavigate={goTo} />}

      {/* Component Backfill Card */}
      <ComponentBackfillCard propertyId={activePropertyId ?? undefined} onNavigate={goTo} />

      {/* Quick Log */}
      <QuickLogCard />

      {/* Warranty Alerts */}
      <WarrantyAlerts onNavigate={goTo} />

      {/* Recent Activity */}
      <Card className="border-border/50">
        <CardContent className="p-5">
          <h3 className="mb-4 font-display text-base font-semibold">Recent Activity</h3>
          {recentLogs.length === 0 ? (
            <div className="py-8 text-center">
              <Wrench className="mx-auto mb-3 h-10 w-10 text-muted-foreground/50" />
              <h4 className="font-display text-base font-semibold mb-1">Your maintenance timeline starts here</h4>
              <p className="font-body text-sm text-muted-foreground mb-4 max-w-sm mx-auto">
                Log your first repair, service call, or improvement to start building your home's history.
              </p>
              <Button
                className="rounded-full bg-accent text-accent-foreground hover:bg-accent/90 font-body"
                onClick={() => goTo("maintenance")}
              >
                <Wrench className="mr-2 h-4 w-4" /> Log First Entry
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {recentLogs.map((log: any) => {
                const StatusIcon = statusIcon[log.status] ?? Clock;
                const sColor = statusColor[log.status] ?? "text-muted-foreground";
                return (
                  <div key={log.id} className="flex items-center gap-3 rounded-lg border border-border/50 p-3">
                    <StatusIcon className={`h-4 w-4 shrink-0 ${sColor}`} />
                    <div className="min-w-0 flex-1">
                      <p className="font-body text-sm font-medium truncate">{log.title}</p>
                      <p className="font-body text-xs text-muted-foreground">
                        {log.properties?.name && <span>{log.properties.name} · </span>}
                        {logActivityDate(log) ? formatDateOnly(logActivityDate(log)) : format(parseISO(log.created_at), "MMM d, yyyy")}
                        {log.cost ? ` · $${Number(log.cost).toLocaleString()}` : ""}
                      </p>
                    </div>
                    <span className={`font-body text-xs font-medium capitalize ${sColor}`}>
                      {log.status?.replace("_", " ")}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Analytics (folded in from the retired /analytics route) */}
      <div className="mt-8">
        <AnalyticsInsights />
      </div>
    </div>
  );
};

export default DashboardOverview;
