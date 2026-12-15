import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { calculateForecast } from "@/lib/savingsForecast";
import type { ForecastResult, HomeItem, PropertyInfo } from "@/lib/savingsForecast";

/** Savings forecast for one home. Shared by the Savings Forecast page and the Overview. */
export function usePropertyForecast(propertyId: string | null | undefined): {
  forecast: ForecastResult | null;
  isRenter: boolean;
  isLoading: boolean;
} {
  const { user } = useAuth();
  const enabled = !!user && !!propertyId;

  const { data: properties = [], isLoading: propertiesLoading } = useQuery({
    queryKey: ["properties_forecast", user?.id, propertyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("properties")
        .select("id, year_built, purchase_price, sqft, home_systems, registry_completed, residency_type")
        .eq("id", propertyId!);
      if (error) throw error;
      return data;
    },
    enabled,
  });

  const { data: homeItems = [], isLoading: itemsLoading } = useQuery({
    queryKey: ["home_items_forecast", user?.id, propertyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("home_items")
        .select("id, name, category, install_date, expected_replacement, estimated_value, system_key, is_registry_skeleton, status, property_id")
        .eq("item_type", "home_component")
        .eq("status", "active")
        .eq("property_id", propertyId!);
      if (error) throw error;
      return data;
    },
    enabled,
  });

  const forecast = useMemo<ForecastResult | null>(() => {
    if (properties.length === 0) return null;
    const primary: any = properties[0];
    const propertyInfo: PropertyInfo = {
      year_built: primary.year_built,
      purchase_price: properties.reduce((sum, p) => sum + (Number(p.purchase_price) || 0), 0) || null,
      sqft: properties.reduce((sum, p) => sum + (Number(p.sqft) || 0), 0) || null,
    };
    const items: HomeItem[] = homeItems.map((i: any) => ({
      id: i.id,
      name: i.name,
      category: i.category,
      install_date: i.install_date,
      expected_replacement: i.expected_replacement,
      estimated_value: i.estimated_value ? Number(i.estimated_value) : null,
      system_key: i.system_key || null,
      is_registry_skeleton: i.is_registry_skeleton || false,
    }));
    return calculateForecast(
      propertyInfo,
      items,
      10,
      primary.home_systems || null,
      primary.registry_completed || false
    );
  }, [properties, homeItems]);

  const isRenter =
    properties.length > 0 &&
    properties.every((p: any) => p.residency_type === "renting") &&
    homeItems.length === 0;

  return { forecast, isRenter, isLoading: enabled && (propertiesLoading || itemsLoading) };
}
