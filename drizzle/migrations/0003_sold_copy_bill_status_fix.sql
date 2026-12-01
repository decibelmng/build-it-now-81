DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.create_sold_copy(uuid,uuid)'::regprocedure);
  IF position('''closed''' in d) = 0 THEN RAISE EXCEPTION 'pattern not found'; END IF;
  EXECUTE replace(d, '''closed''', '''cancelled''');
END $$;