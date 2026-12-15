// Contacts lead with the business name; the person is secondary.
export type ContactNameLike = { name?: string | null; company?: string | null };

export function contactPrimary(c: ContactNameLike | null | undefined): string {
  return c?.company?.trim() || c?.name?.trim() || "Unnamed contact";
}

export function contactSecondary(c: ContactNameLike | null | undefined): string | null {
  const company = c?.company?.trim();
  const name = c?.name?.trim();
  if (!company || !name || company === name) return null;
  return name;
}

export function contactLabel(c: ContactNameLike | null | undefined): string {
  const secondary = contactSecondary(c);
  return secondary ? `${contactPrimary(c)} · ${secondary}` : contactPrimary(c);
}

export function compareContacts(a: ContactNameLike, b: ContactNameLike): number {
  return contactPrimary(a).localeCompare(contactPrimary(b), undefined, { sensitivity: "base" });
}

export const CONTACT_NAME_REQUIRED = "Enter a business name or a contact person";

export function hasContactName(c: ContactNameLike): boolean {
  return !!(c.company?.trim() || c.name?.trim());
}
