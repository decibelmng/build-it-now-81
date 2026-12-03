UPDATE public.maintenance_logs SET category = 'outdoor' WHERE category = 'landscaping';

CREATE TABLE public.maintenance_recurring_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  contact_id uuid REFERENCES public.home_contacts(id) ON DELETE SET NULL,
  amount numeric NOT NULL CHECK (amount >= 0),
  frequency text NOT NULL CHECK (frequency IN ('monthly','quarterly','yearly')),
  start_date date NOT NULL,
  end_date date,
  auto_continue boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  generated_through date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.maintenance_recurring_series TO authenticated;
GRANT ALL ON public.maintenance_recurring_series TO service_role;
ALTER TABLE public.maintenance_recurring_series ENABLE ROW LEVEL SECURITY;
CREATE INDEX maintenance_recurring_series_property_idx ON public.maintenance_recurring_series(property_id);
CREATE POLICY "Home members can view series" ON public.maintenance_recurring_series FOR SELECT TO authenticated
  USING (public.has_property_access((select auth.uid()), property_id));
CREATE POLICY "Editors can add series" ON public.maintenance_recurring_series FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()) AND public.has_property_edit_access((select auth.uid()), property_id));
CREATE POLICY "Editors can update series" ON public.maintenance_recurring_series FOR UPDATE TO authenticated
  USING (public.has_property_edit_access((select auth.uid()), property_id))
  WITH CHECK (public.has_property_edit_access((select auth.uid()), property_id));
CREATE POLICY "Editors can delete series" ON public.maintenance_recurring_series FOR DELETE TO authenticated
  USING (public.has_property_edit_access((select auth.uid()), property_id));
CREATE TRIGGER update_maintenance_recurring_series_updated_at BEFORE UPDATE ON public.maintenance_recurring_series
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.maintenance_logs
  ADD COLUMN paid_with text NOT NULL DEFAULT 'unknown',
  ADD COLUMN paid_with_last4 text,
  ADD COLUMN recurring_series_id uuid REFERENCES public.maintenance_recurring_series(id) ON DELETE SET NULL;
ALTER TABLE public.maintenance_logs
  ADD CONSTRAINT maintenance_logs_paid_with_check CHECK (paid_with IN ('personal','business','mixed','unknown')),
  ADD CONSTRAINT maintenance_logs_paid_with_last4_check CHECK (paid_with_last4 IS NULL OR paid_with_last4 ~ '^[0-9]{4}$'),
  ADD CONSTRAINT maintenance_logs_recurring_not_capital CHECK (recurring_series_id IS NULL OR expense_type IS DISTINCT FROM 'capital_improvement');
CREATE UNIQUE INDEX maintenance_logs_series_date_uidx ON public.maintenance_logs(recurring_series_id, scheduled_date) WHERE recurring_series_id IS NOT NULL;

-- Fill in one completed entry per period up to today (or the end date)
CREATE OR REPLACE FUNCTION public.generate_recurring_entries(p_series_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.maintenance_recurring_series;
  d date;
  step interval;
  stop_at date;
  n integer := 0;
  k integer := 0;
  inserted integer;
BEGIN
  SELECT * INTO s FROM public.maintenance_recurring_series WHERE id = p_series_id;
  IF s.id IS NULL THEN RAISE EXCEPTION 'Series not found'; END IF;
  IF NOT public.has_property_edit_access(auth.uid(), s.property_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT s.active THEN RETURN 0; END IF;
  IF s.generated_through IS NOT NULL AND NOT s.auto_continue THEN RETURN 0; END IF;
  step := CASE s.frequency WHEN 'monthly' THEN interval '1 month' WHEN 'quarterly' THEN interval '3 months' ELSE interval '1 year' END;
  stop_at := LEAST(current_date, COALESCE(s.end_date, current_date));
  LOOP
    d := (s.start_date + step * k)::date;
    EXIT WHEN d > stop_at OR k > 600;
    INSERT INTO public.maintenance_logs (user_id, property_id, title, category, cost, scheduled_date, completed_date, status, scope, expense_type, contact_id, recurring_series_id)
    VALUES (s.user_id, s.property_id, s.title, s.category, s.amount, d, d, 'completed', 'routine', 'repair', s.contact_id, s.id)
    ON CONFLICT (recurring_series_id, scheduled_date) WHERE recurring_series_id IS NOT NULL DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    n := n + inserted;
    k := k + 1;
  END LOOP;
  UPDATE public.maintenance_recurring_series SET generated_through = stop_at,
    active = CASE WHEN end_date IS NOT NULL AND end_date <= current_date THEN false ELSE active END
  WHERE id = s.id;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.catch_up_recurring_entries(p_property_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; total integer := 0;
BEGIN
  IF NOT public.has_property_edit_access(auth.uid(), p_property_id) THEN RETURN 0; END IF;
  FOR r IN SELECT id FROM public.maintenance_recurring_series WHERE property_id = p_property_id AND active AND auto_continue LOOP
    total := total + public.generate_recurring_entries(r.id);
  END LOOP;
  RETURN total;
END $$;

-- Split one entry into several; the original is removed only after every line is saved (single transaction)
CREATE OR REPLACE FUNCTION public.split_maintenance_log(p_log_id uuid, p_lines jsonb)
RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o public.maintenance_logs;
  line jsonb;
  new_id uuid;
  ids uuid[] := '{}';
  total numeric := 0;
BEGIN
  SELECT * INTO o FROM public.maintenance_logs WHERE id = p_log_id;
  IF o.id IS NULL THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF NOT public.has_property_edit_access(auth.uid(), o.property_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) < 2 THEN RAISE EXCEPTION 'Add at least 2 lines'; END IF;
  SELECT COALESCE(SUM((l->>'cost')::numeric), 0) INTO total FROM jsonb_array_elements(p_lines) l;
  IF round(total, 2) <> round(COALESCE(o.cost, 0), 2) THEN RAISE EXCEPTION 'Line costs (%) must add up to the original cost (%)', total, COALESCE(o.cost, 0); END IF;

  FOR line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    IF COALESCE(trim(line->>'title'), '') = '' THEN RAISE EXCEPTION 'Every line needs a title'; END IF;
    IF (line->>'expense_type') NOT IN ('capital_improvement','repair') THEN RAISE EXCEPTION 'Invalid expense type'; END IF;
    INSERT INTO public.maintenance_logs (user_id, property_id, title, description, category, cost, scheduled_date, completed_date, status, scope,
      expense_type, tax_notes, contact_id, contact_name_snapshot, image_url, component_id, system_key, paid_with, paid_with_last4)
    VALUES (o.user_id, o.property_id, trim(line->>'title'), o.description, o.category, (line->>'cost')::numeric,
      COALESCE(NULLIF(line->>'completed_date','')::date, o.scheduled_date),
      COALESCE(NULLIF(line->>'completed_date','')::date, o.completed_date),
      'completed', CASE WHEN line->>'expense_type' = 'capital_improvement' THEN 'improvement' ELSE 'routine' END,
      line->>'expense_type', o.tax_notes, o.contact_id, o.contact_name_snapshot, o.image_url, o.component_id, o.system_key, o.paid_with, o.paid_with_last4)
    RETURNING id INTO new_id;
    ids := ids || new_id;
    INSERT INTO public.maintenance_log_components (log_id, component_id)
      SELECT new_id, component_id FROM public.maintenance_log_components WHERE log_id = o.id;
    INSERT INTO public.documents (user_id, property_id, name, file_path, file_type, file_size, category, file_name, display_type, title, description,
      tags, is_important, maintenance_log_id, contractor_submission_id, home_item_id, contact_id, uploaded_at, document_date, system_key)
      SELECT user_id, property_id, name, file_path, file_type, file_size, category, file_name, display_type, title, description,
      tags, is_important, new_id, contractor_submission_id, home_item_id, contact_id, uploaded_at, document_date, system_key
      FROM public.documents WHERE maintenance_log_id = o.id;
  END LOOP;

  DELETE FROM public.documents WHERE maintenance_log_id = o.id;
  DELETE FROM public.maintenance_logs WHERE id = o.id;
  RETURN ids;
END $$;

REVOKE EXECUTE ON FUNCTION public.generate_recurring_entries(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.catch_up_recurring_entries(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.split_maintenance_log(uuid, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.generate_recurring_entries(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.catch_up_recurring_entries(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.split_maintenance_log(uuid, jsonb) TO authenticated, service_role;