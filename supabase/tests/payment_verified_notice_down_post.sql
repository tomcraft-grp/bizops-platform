-- Down proof, part 2: after the rollback file everything must be as it was.
do $$ declare a jsonb := (select f from t_fp); b jsonb := pg_temp.fp(); k text; v text := ''; bad int := 0; begin
  for k in select jsonb_object_keys(a) order by 1 loop
    if a -> k is distinct from b -> k then bad := bad + 1; v := v || E'\nDIFFERENT ' || k || ': ' || left((a -> k)::text, 200) || ' / ' || left((b -> k)::text, 200); else v := v || E'\nsame ' || k; end if;
  end loop;
  if to_regclass('public.finance_payment_notices') is not null then bad := bad + 1; v := v || E'\nthe table is still there'; end if;
  raise exception E'PAYMENT_NOTICE_DOWN % difference(s)%', bad, v; end $$;
