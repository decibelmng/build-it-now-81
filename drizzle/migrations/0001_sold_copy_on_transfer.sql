ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS ownership_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS sold_date date,
  ADD COLUMN IF NOT EXISTS source_property_id uuid;

CREATE OR REPLACE FUNCTION public.validate_ownership_status()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF NEW.ownership_status NOT IN ('active','sold') THEN
    RAISE EXCEPTION 'invalid ownership_status %', NEW.ownership_status;
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_validate_ownership_status ON public.properties;
CREATE TRIGGER trg_validate_ownership_status BEFORE INSERT OR UPDATE ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.validate_ownership_status();

CREATE OR REPLACE FUNCTION public.create_sold_copy(p_property_id uuid, p_seller uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_new uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.properties (
    id, user_id, name, address, city, state, zip, property_type, bedrooms, bathrooms, sqft, year_built,
    image_url, latitude, longitude, purchase_price, purchase_date, purchase_closing_costs, sale_price,
    sale_date, sale_closing_costs, agent_commissions, home_systems, registry_completed,
    current_estimated_value, value_last_updated, mortgage_balance, mortgage_last_updated, mortgage_rate,
    mortgage_payment, original_loan_amount, loan_term_months, monthly_deposit, home_office_sqft,
    residency_type, ownership_status, sold_date, source_property_id)
  SELECT v_new, p_seller, name, address, city, state, zip, property_type, bedrooms, bathrooms, sqft, year_built,
    image_url, latitude, longitude, purchase_price, purchase_date, purchase_closing_costs, sale_price,
    sale_date, sale_closing_costs, agent_commissions, home_systems, registry_completed,
    current_estimated_value, value_last_updated, mortgage_balance, mortgage_last_updated, mortgage_rate,
    mortgage_payment, original_loan_amount, loan_term_months, monthly_deposit, home_office_sqft,
    residency_type, 'sold', COALESCE(sale_date, current_date), id
  FROM public.properties WHERE id = p_property_id;

  CREATE TEMP TABLE _m (kind text, old_id uuid, new_id uuid) ON COMMIT DROP;
  INSERT INTO _m SELECT 'c', id, gen_random_uuid() FROM public.home_contacts WHERE property_id = p_property_id;
  INSERT INTO _m SELECT 'i', id, gen_random_uuid() FROM public.home_items WHERE property_id = p_property_id;
  INSERT INTO _m SELECT 'l', id, gen_random_uuid() FROM public.maintenance_logs WHERE property_id = p_property_id;
  INSERT INTO _m SELECT 'd', id, gen_random_uuid() FROM public.documents WHERE property_id = p_property_id;
  INSERT INTO _m SELECT 'u', id, gen_random_uuid() FROM public.property_utilities WHERE property_id = p_property_id;

  INSERT INTO public.home_contacts (id, user_id, property_id, name, role, company, phone, email, notes, website_url, is_preferred, is_archived, share_to_directory)
  SELECT m.new_id, p_seller, v_new, c.name, c.role, c.company, c.phone, c.email, c.notes, c.website_url, c.is_preferred, c.is_archived, false
  FROM public.home_contacts c JOIN _m m ON m.kind='c' AND m.old_id=c.id;

  INSERT INTO public.home_items (id, property_id, user_id, name, category, brand, model, serial_number, install_date, last_maintained,
    expected_replacement, warranty_expiry, notes, item_type, estimated_value, data_completeness, system_key, is_registry_skeleton,
    is_active, system_instance, status, retired_at)
  SELECT m.new_id, v_new, p_seller, i.name, i.category, i.brand, i.model, i.serial_number, i.install_date, i.last_maintained,
    i.expected_replacement, i.warranty_expiry, i.notes, i.item_type, i.estimated_value, i.data_completeness, i.system_key, i.is_registry_skeleton,
    i.is_active, i.system_instance, i.status, i.retired_at
  FROM public.home_items i JOIN _m m ON m.kind='i' AND m.old_id=i.id;

  INSERT INTO public.maintenance_logs (id, user_id, property_id, title, description, category, status, cost, scheduled_date, completed_date,
    image_url, is_recurring, recurrence_interval, contact_id, scope, expense_type, tax_notes, component_id, component_updated,
    component_update_skipped, system_key, contact_name_snapshot, created_at)
  SELECT m.new_id, p_seller, v_new, l.title, l.description, l.category, l.status, l.cost, l.scheduled_date, l.completed_date,
    l.image_url, l.is_recurring, l.recurrence_interval, mc.new_id, l.scope, l.expense_type, l.tax_notes, mi.new_id, l.component_updated,
    l.component_update_skipped, l.system_key, l.contact_name_snapshot, l.created_at
  FROM public.maintenance_logs l JOIN _m m ON m.kind='l' AND m.old_id=l.id
  LEFT JOIN _m mc ON mc.kind='c' AND mc.old_id=l.contact_id
  LEFT JOIN _m mi ON mi.kind='i' AND mi.old_id=l.component_id;

  UPDATE public.home_items n SET
    replaced_by_item_id = (SELECT r.new_id FROM _m r WHERE r.kind='i' AND r.old_id=o.replaced_by_item_id),
    last_updated_from_log_id = (SELECT r.new_id FROM _m r WHERE r.kind='l' AND r.old_id=o.last_updated_from_log_id),
    retirement_log_id = (SELECT r.new_id FROM _m r WHERE r.kind='l' AND r.old_id=o.retirement_log_id)
  FROM public.home_items o JOIN _m m ON m.kind='i' AND m.old_id=o.id
  WHERE n.id = m.new_id;

  INSERT INTO public.maintenance_log_components (log_id, component_id)
  SELECT ml.new_id, mi.new_id FROM public.maintenance_log_components x
  JOIN _m ml ON ml.kind='l' AND ml.old_id=x.log_id JOIN _m mi ON mi.kind='i' AND mi.old_id=x.component_id;

  INSERT INTO public.home_item_attachments (home_item_id, user_id, file_name, file_path, file_type, file_size, created_at)
  SELECT mi.new_id, p_seller, a.file_name, a.file_path, a.file_type, a.file_size, a.created_at
  FROM public.home_item_attachments a JOIN _m mi ON mi.kind='i' AND mi.old_id=a.home_item_id;

  INSERT INTO public.documents (id, user_id, property_id, name, file_path, file_type, file_size, category, created_at, file_name,
    display_type, title, description, tags, is_important, maintenance_log_id, contractor_submission_id, home_item_id, contact_id,
    uploaded_at, document_date, system_key)
  SELECT m.new_id, p_seller, v_new, d.name, d.file_path, d.file_type, d.file_size, d.category, d.created_at, d.file_name,
    d.display_type, d.title, d.description, d.tags, d.is_important, ml.new_id, d.contractor_submission_id, mi.new_id, mc.new_id,
    d.uploaded_at, d.document_date, d.system_key
  FROM public.documents d JOIN _m m ON m.kind='d' AND m.old_id=d.id
  LEFT JOIN _m ml ON ml.kind='l' AND ml.old_id=d.maintenance_log_id
  LEFT JOIN _m mi ON mi.kind='i' AND mi.old_id=d.home_item_id
  LEFT JOIN _m mc ON mc.kind='c' AND mc.old_id=d.contact_id;

  UPDATE public.properties SET mortgage_document_id =
    (SELECT r.new_id FROM _m r JOIN public.properties o ON o.id = p_property_id WHERE r.kind='d' AND r.old_id=o.mortgage_document_id)
  WHERE id = v_new;

  INSERT INTO public.property_valuations (property_id, user_id, valuation_type, valuation_date, value, source, notes, document_id, created_at)
  SELECT v_new, p_seller, v.valuation_type, v.valuation_date, v.value, v.source, v.notes, md.new_id, v.created_at
  FROM public.property_valuations v LEFT JOIN _m md ON md.kind='d' AND md.old_id=v.document_id
  WHERE v.property_id = p_property_id;

  INSERT INTO public.property_tax_year (property_id, user_id, tax_year, mortgage_interest, real_estate_taxes, homeowners_insurance, notes)
  SELECT v_new, p_seller, tax_year, mortgage_interest, real_estate_taxes, homeowners_insurance, notes
  FROM public.property_tax_year WHERE property_id = p_property_id;

  INSERT INTO public.home_quick_refs (property_id, user_id, label, value, category)
  SELECT v_new, p_seller, label, value, category FROM public.home_quick_refs WHERE property_id = p_property_id;

  INSERT INTO public.property_utilities (id, user_id, property_id, service_type, provider_name, account_number, monthly_cost, vendor_url,
    contact_name, contact_phone, contact_email, notes, budget_amount, is_income, paid_via, status, status_date, status_note, login_url,
    username, email_on_account, password_hint, policy_number, current_balance, balance_as_of, contract_end_date, due_day_of_month,
    is_autopay, include_in_transfer)
  SELECT m.new_id, p_seller, v_new, u.service_type, u.provider_name, u.account_number, u.monthly_cost, u.vendor_url,
    u.contact_name, u.contact_phone, u.contact_email, u.notes, u.budget_amount, u.is_income, u.paid_via, 'closed', current_date, 'Home sold', u.login_url,
    u.username, u.email_on_account, u.password_hint, u.policy_number, u.current_balance, u.balance_as_of, u.contract_end_date, u.due_day_of_month,
    false, false
  FROM public.property_utilities u JOIN _m m ON m.kind='u' AND m.old_id=u.id;

  -- Seller's payment history moves to the sold copy
  UPDATE public.utility_payments p SET utility_id = m.new_id, property_id = v_new
  FROM _m m WHERE m.kind='u' AND m.old_id = p.utility_id AND p.property_id = p_property_id;

  -- Personal items already detached stay with seller; attach them to the sold copy
  RETURN v_new;
END; $$;
REVOKE EXECUTE ON FUNCTION public.create_sold_copy(uuid, uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.accept_property_transfer(p_transfer_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_transfer RECORD;
  v_copy uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT * INTO v_transfer FROM public.property_transfers WHERE id = p_transfer_id AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Transfer not found or already processed'; END IF;
  IF v_transfer.to_user_id IS NULL THEN RAISE EXCEPTION 'Transfer recipient not set'; END IF;
  IF v_transfer.to_user_id != auth.uid() THEN RAISE EXCEPTION 'You are not the recipient of this transfer'; END IF;

  -- Seller keeps a full, editable "Sold" copy
  v_copy := public.create_sold_copy(v_transfer.property_id, v_transfer.from_user_id);

  -- Personal items go to the seller's sold copy (not the buyer)
  UPDATE public.home_items SET property_id = v_copy, updated_at = now()
    WHERE property_id = v_transfer.property_id AND item_type = 'personal_item';
  DELETE FROM public.home_items WHERE property_id = v_copy AND item_type = 'personal_item'
    AND id NOT IN (SELECT id FROM public.home_items WHERE user_id = v_transfer.from_user_id AND property_id = v_copy AND item_type='personal_item' AND created_at < now() - interval '0 second');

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

  -- Seller-only financial history stays with the sold copy, not the buyer
  DELETE FROM public.property_tax_year WHERE property_id = v_transfer.property_id;

  UPDATE public.property_transfers SET status = 'accepted', updated_at = now() WHERE id = p_transfer_id;
END;
$function$;