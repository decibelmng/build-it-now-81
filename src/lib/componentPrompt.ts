// Which home system the post-save "update your record?" sheet should name, if any.
const PROMPT_SYSTEMS: Record<string, { registryKey: string; label: string }> = {
  hvac: { registryKey: "hvac", label: "HVAC" },
  plumbing: { registryKey: "plumbing", label: "Plumbing" },
  roofing: { registryKey: "roofing", label: "Roof" },
  electrical: { registryKey: "electrical", label: "Electrical" },
  appliances: { registryKey: "appliances", label: "Appliances" },
  appliance: { registryKey: "appliances", label: "Appliances" },
};

export function componentPromptSystem(
  category: string | null | undefined,
  expenseType: string | null | undefined,
  cost: string | number | null | undefined,
  registry: Record<string, { enabled?: boolean } | undefined> | null | undefined,
): string | null {
  const sys = PROMPT_SYSTEMS[(category || "").toLowerCase()];
  if (!sys || !registry) return null;
  if (!registry[sys.registryKey]?.enabled) return null;
  const costNum = cost === "" || cost == null ? 0 : Number(cost);
  if (expenseType !== "capital_improvement" && !(costNum > 0)) return null;
  return sys.label;
}
