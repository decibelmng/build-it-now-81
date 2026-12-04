ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS cover_photo_document_id uuid REFERENCES public.documents(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS properties_cover_photo_document_id_idx ON public.properties(cover_photo_document_id);

CREATE OR REPLACE FUNCTION public.validate_cover_photo()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.cover_photo_document_id IS NOT NULL
     AND NEW.cover_photo_document_id IS DISTINCT FROM OLD.cover_photo_document_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.documents d WHERE d.id = NEW.cover_photo_document_id AND d.property_id = NEW.id) THEN
      RAISE EXCEPTION 'Cover photo must belong to this property';
    END IF;
    IF auth.uid() IS NOT NULL AND NOT public.has_property_edit_access(auth.uid(), NEW.id) THEN
      RAISE EXCEPTION 'Not allowed to change the cover photo';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS validate_cover_photo_trg ON public.properties;
CREATE TRIGGER validate_cover_photo_trg BEFORE INSERT OR UPDATE OF cover_photo_document_id ON public.properties
FOR EACH ROW EXECUTE FUNCTION public.validate_cover_photo();

CREATE OR REPLACE FUNCTION public.set_property_cover_photo(p_property_id uuid, p_document_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_property_edit_access(auth.uid(), p_property_id) THEN
    RAISE EXCEPTION 'Not allowed to change the cover photo';
  END IF;
  UPDATE public.properties SET cover_photo_document_id = p_document_id WHERE id = p_property_id;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_property_cover_photo(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_property_cover_photo(uuid, uuid) TO authenticated, service_role;

UPDATE public.documents SET category = 'listing_photo', display_type = 'photo'
WHERE category = 'other' AND file_type LIKE 'image/%'
  AND EXISTS (SELECT 1 FROM unnest(coalesce(tags, '{}')) t WHERE lower(t) = 'listing photos');