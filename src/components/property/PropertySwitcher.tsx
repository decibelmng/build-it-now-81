import { useMemo, useState } from "react";
import { ChevronDown, Check, Home, Plus, Search } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useCurrentProperty } from "@/hooks/useCurrentProperty";
import { usePropertyCovers } from "@/hooks/usePropertyCovers";
import { getPropertyDisplayName, getPropertyShortName } from "@/lib/propertyDisplay";
import { replaceSlugInPath } from "@/lib/propertyRoutes";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";

interface PropertySwitcherProps {
  className?: string;
}

const PropertySwitcher = ({ className }: PropertySwitcherProps) => {
  const { properties, activePropertyId, activeProperty, isLoading } = useCurrentProperty();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const { data: covers = {} } = usePropertyCovers(properties.map((p) => p.id));
  const thumb = (id: string | null | undefined, cls = "h-5 w-5") =>
    id && covers[id] ? <img src={covers[id]} alt="" className={cn(cls, "shrink-0 rounded object-cover")} /> : null;

  const filtered = useMemo(() => {
    if (!filter.trim()) return properties;
    const q = filter.trim().toLowerCase();
    return properties.filter((p) => getPropertyDisplayName(p).toLowerCase().includes(q));
  }, [properties, filter]);

  const label = activeProperty
    ? getPropertyShortName(activeProperty, 22)
    : isLoading
      ? "Loading…"
      : "Add a property";

  const goAddProperty = () => {
    setOpen(false);
    navigate("/portfolio");
  };

  const pickProperty = (slug: string | null | undefined) => {
    if (!slug) return;
    setOpen(false);
    navigate(replaceSlugInPath(location.pathname, slug));
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          className={cn(
            "h-10 w-full justify-between gap-2 rounded-lg px-3 font-body text-sm font-medium",
            "focus-visible:ring-accent focus-visible:ring-2 focus-visible:ring-offset-0",
            className
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            {thumb(activePropertyId) || <Home className="h-4 w-4 shrink-0 text-accent" />}
            <span className="truncate">{label}</span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[--radix-dropdown-menu-trigger-width] min-w-[220px] p-1">
        {properties.length > 8 && (
          <div className="p-1">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search properties..."
                className="h-8 pl-7 font-body text-sm"
              />
            </div>
          </div>
        )}
        {filtered.length === 0 && (
          <div className="px-3 py-2 font-body text-xs text-muted-foreground">
            {properties.length === 0 ? "No properties yet" : "No matches"}
          </div>
        )}
        {[false, true].map((archivedGroup) => {
          const group = filtered.filter((p) => !!p.archived_at === archivedGroup);
          if (group.length === 0) return null;
          return (
            <div key={String(archivedGroup)}>
              {archivedGroup && (
                <>
                  <DropdownMenuSeparator />
                  <div className="px-2 py-1 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Sold archive</div>
                </>
              )}
              {group.map((p) => {
                const active = p.id === activePropertyId;
                return (
                  <DropdownMenuItem
                    key={p.id}
                    onSelect={() => pickProperty((p as any).slug)}
                    className={cn("font-body text-sm", archivedGroup && "text-muted-foreground")}
                  >
                    <Check className={cn("mr-2 h-4 w-4", active ? "opacity-100" : "opacity-0")} />
                    {thumb(p.id, "mr-2 h-6 w-6")}
                    <span className="truncate">{getPropertyDisplayName(p)}</span>
                    {p.ownership_status === "sold" && <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">Sold</span>}
                  </DropdownMenuItem>
                );
              })}
            </div>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={goAddProperty} className="font-body text-sm text-accent">
          <Plus className="mr-2 h-4 w-4" />
          Add property
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export default PropertySwitcher;
