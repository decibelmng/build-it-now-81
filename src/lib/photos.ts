import { bucketFor } from "@/lib/buyerSafe";

export type PhotoDoc = {
  id: string;
  property_id: string;
  title: string | null;
  name: string;
  description: string | null;
  file_name: string;
  file_path: string;
  file_type: string | null;
  display_type: string;
  category: string;
  document_date: string | null;
  uploaded_at: string | null;
  created_at: string;
  maintenance_log_id: string | null;
  home_item_id: string | null;
  contractor_submission_id: string | null;
};

export const PHOTO_COLUMNS =
  "id, property_id, title, name, description, file_name, file_path, file_type, display_type, category, document_date, uploaded_at, created_at, maintenance_log_id, home_item_id, contractor_submission_id";

/** PostgREST filter: a document is a photo when display_type is photo or the file is an image. */
export const PHOTO_OR_FILTER = "display_type.eq.photo,file_type.like.image/*";

export const photoBucket = (d: PhotoDoc) => bucketFor(d as any);

/** Cover choice: explicit cover, else first listing photo, else first photo. */
export function pickCover(photos: PhotoDoc[], coverId?: string | null): PhotoDoc | null {
  if (coverId) {
    const c = photos.find((p) => p.id === coverId);
    if (c) return c;
  }
  return photos.find((p) => p.category === "listing_photo") || photos[0] || null;
}

export type PhotoFilter = "all" | "listing" | "property" | "maintenance" | "inventory" | "contractor";

export function matchesFilter(d: PhotoDoc, f: PhotoFilter): boolean {
  switch (f) {
    case "all": return true;
    case "listing": return d.category === "listing_photo";
    case "property": return d.category === "property_photo";
    case "maintenance": return d.category === "maintenance_photo";
    case "inventory": return d.category === "inventory_photo";
    case "contractor": return !!d.contractor_submission_id;
  }
}

export const photoDate = (d: PhotoDoc) => d.document_date || d.uploaded_at || d.created_at;

/** Same removal the Documents hub does: stored file first, then the document row. */
export async function deleteDocumentWithFile(doc: { id: string; file_path: string; maintenance_log_id?: string | null; contractor_submission_id?: string | null; home_item_id?: string | null }) {
  const { supabase } = await import("@/integrations/supabase/client");
  await supabase.storage.from(bucketFor(doc as any)).remove([doc.file_path]);
  const { error } = await supabase.from("documents").delete().eq("id", doc.id);
  if (error) throw error;
}
