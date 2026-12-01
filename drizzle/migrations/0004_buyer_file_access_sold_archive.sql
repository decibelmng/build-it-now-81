ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.property_transfers ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
ALTER TABLE public.property_transfers ADD COLUMN IF NOT EXISTS sold_copy_property_id uuid;
CREATE INDEX IF NOT EXISTS property_transfers_sold_copy_idx ON public.property_transfers (sold_copy_property_id);

CREATE OR REPLACE FUNCTION public.can_read_home_file(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.documents d WHERE d.file_path = p_name AND public.has_property_access(auth.uid(), d.property_id))
    OR EXISTS (SELECT 1 FROM public.home_item_attachments a JOIN public.home_items i ON i.id = a.home_item_id
               WHERE a.file_path = p_name AND i.property_id IS NOT NULL AND public.has_property_access(auth.uid(), i.property_id))
    OR EXISTS (SELECT 1 FROM public.maintenance_logs l WHERE (l.image_url = p_name OR l.image_url LIKE '%/' || p_name)
               AND public.has_property_access(auth.uid(), l.property_id))
    OR EXISTS (SELECT 1 FROM public.contractor_submissions cs WHERE (cs.photos @> ARRAY[p_name] OR cs.receipt_files @> ARRAY[p_name])
               AND public.has_property_access(auth.uid(), cs.property_id))
  );
$$;

CREATE OR REPLACE FUNCTION public.home_file_used_by_others(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.documents d WHERE d.file_path = p_name AND d.user_id <> auth.uid())
      OR EXISTS (SELECT 1 FROM public.home_item_attachments a WHERE a.file_path = p_name AND a.user_id <> auth.uid())
      OR EXISTS (SELECT 1 FROM public.maintenance_logs l WHERE (l.image_url = p_name OR l.image_url LIKE '%/' || p_name) AND l.user_id <> auth.uid());
$$;

REVOKE EXECUTE ON FUNCTION public.can_read_home_file(text) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.home_file_used_by_others(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_read_home_file(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.home_file_used_by_others(text) TO authenticated, service_role;

CREATE POLICY "Home members read home files" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id IN ('documents','property-documents','maintenance-photos','home-item-attachments','contractor-uploads')
       AND public.can_read_home_file(name));

DROP POLICY IF EXISTS "Users can delete own documents" ON storage.objects;
CREATE POLICY "Users can delete own documents" ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'documents' AND (auth.uid())::text = (storage.foldername(name))[1] AND NOT public.home_file_used_by_others(name));
DROP POLICY IF EXISTS "Users can delete own property-documents" ON storage.objects;
CREATE POLICY "Users can delete own property-documents" ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'property-documents' AND (storage.foldername(name))[1] = (auth.uid())::text AND NOT public.home_file_used_by_others(name));
DROP POLICY IF EXISTS "Users can delete their maintenance photos" ON storage.objects;
CREATE POLICY "Users can delete their maintenance photos" ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'maintenance-photos' AND (auth.uid())::text = (storage.foldername(name))[1] AND NOT public.home_file_used_by_others(name));
DROP POLICY IF EXISTS "Users can delete their own item attachments" ON storage.objects;
CREATE POLICY "Users can delete their own item attachments" ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'home-item-attachments' AND (auth.uid())::text = (storage.foldername(name))[1] AND NOT public.home_file_used_by_others(name));

CREATE OR REPLACE FUNCTION public.accept_property_transfer(p_transfer_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_transfer RECORD;
  v_copy uuid;
  v_personal uuid[];
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT * INTO v_transfer FROM public.property_transfers WHERE id = p_transfer_id AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer not found or already processed'; END IF;
  IF v_transfer.to_user_id IS NULL THEN RAISE EXCEPTION 'Transfer recipient not set'; END IF;
  IF v_transfer.to_user_id != auth.uid() THEN RAISE EXCEPTION 'You are not the recipient of this transfer'; END IF;

  SELECT array_agg(id) INTO v_personal FROM public.home_items
    WHERE property_id = v_transfer.property_id AND item_type = 'personal_item';
  UPDATE public.home_items SET property_id = NULL, updated_at = now() WHERE id = ANY(COALESCE(v_personal, '{}'));

  v_copy := public.create_sold_copy(v_transfer.property_id, v_transfer.from_user_id);
  UPDATE public.home_items SET property_id = v_copy WHERE id = ANY(COALESCE(v_personal, '{}'));

  UPDATE public.properties SET user_id = v_transfer.to_user_id, updated_at = now() WHERE id = v_transfer.property_id;
  UPDATE public.home_items SET user_id = v_transfer.to_user_id WHERE property_id = v_transfer.property_id AND item_type = 'home_component';
  UPDATE public.home_item_attachments a SET user_id = v_transfer.to_user_id
    FROM public.home_items i WHERE i.id = a.home_item_id AND i.property_id = v_transfer.property_id;
  UPDATE public.maintenance_logs SET user_id = v_transfer.to_user_id WHERE property_id = v_transfer.property_id;
  UPDATE public.home_contacts SET user_id = v_transfer.to_user_id WHERE property_id = v_transfer.property_id;
  UPDATE public.documents SET user_id = v_transfer.to_user_id WHERE property_id = v_transfer.property_id;
  UPDATE public.recurring_templates SET user_id = v_transfer.to_user_id WHERE property_id = v_transfer.property_id;

  UPDATE public.property_utilities SET
    user_id = v_transfer.to_user_id, account_number = NULL, policy_number = NULL, username = NULL,
    email_on_account = NULL, password_hint = NULL, is_autopay = false
  WHERE property_id = v_transfer.property_id AND include_in_transfer = true;
  DELETE FROM public.property_utilities WHERE property_id = v_transfer.property_id AND include_in_transfer = false;
  DELETE FROM public.utility_payments WHERE property_id = v_transfer.property_id;
  DELETE FROM public.property_tax_year WHERE property_id = v_transfer.property_id;

  UPDATE public.property_transfers SET status = 'accepted', accepted_at = now(), sold_copy_property_id = v_copy, updated_at = now()
  WHERE id = p_transfer_id;
END;
$function$;