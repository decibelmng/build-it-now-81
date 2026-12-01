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

  -- Detach personal items first so they are not duplicated into the copy
  SELECT array_agg(id) INTO v_personal FROM public.home_items
    WHERE property_id = v_transfer.property_id AND item_type = 'personal_item';
  UPDATE public.home_items SET property_id = NULL, updated_at = now() WHERE id = ANY(COALESCE(v_personal, '{}'));

  -- Seller keeps a full, editable "Sold" copy
  v_copy := public.create_sold_copy(v_transfer.property_id, v_transfer.from_user_id);
  UPDATE public.home_items SET property_id = v_copy WHERE id = ANY(COALESCE(v_personal, '{}'));

  UPDATE public.properties SET user_id = v_transfer.to_user_id, updated_at = now() WHERE id = v_transfer.property_id;
  UPDATE public.home_items SET user_id = v_transfer.to_user_id WHERE property_id = v_transfer.property_id AND item_type = 'home_component';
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

  UPDATE public.property_transfers SET status = 'accepted', updated_at = now() WHERE id = p_transfer_id;
END;
$function$;