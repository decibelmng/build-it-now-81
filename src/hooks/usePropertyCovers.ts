import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getSignedUrl } from "@/lib/storageUrls";
import { PHOTO_COLUMNS, PHOTO_OR_FILTER, PhotoDoc, photoBucket, pickCover } from "@/lib/photos";

/** Map of propertyId -> signed cover image URL (absent when the home has no photos). */
export function usePropertyCovers(propertyIds: string[]) {
  const ids = [...propertyIds].filter(Boolean).sort();
  return useQuery({
    queryKey: ["property_covers", ids],
    enabled: ids.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [{ data: props }, { data: docs }] = await Promise.all([
        supabase.from("properties").select("id, cover_photo_document_id").in("id", ids),
        supabase.from("documents").select(PHOTO_COLUMNS).in("property_id", ids).or(PHOTO_OR_FILTER)
          .order("document_date", { ascending: false, nullsFirst: false })
          .order("uploaded_at", { ascending: false, nullsFirst: false }),
      ]);
      const out: Record<string, string> = {};
      await Promise.all(ids.map(async (id) => {
        const cover = pickCover(
          ((docs || []) as unknown as PhotoDoc[]).filter((d) => d.property_id === id),
          (props || []).find((p: any) => p.id === id)?.cover_photo_document_id,
        );
        if (!cover) return;
        const url = await getSignedUrl(photoBucket(cover), cover.file_path);
        if (url) out[id] = url;
      }));
      return out;
    },
  });
}
