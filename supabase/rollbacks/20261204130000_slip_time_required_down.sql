-- Rollback of 20261204130000_slip_time_required.sql: takes the two added checks out of the live functions again (a slip may be sent without its time).
-- Then delete version 20261204130000 from supabase_migrations.schema_migrations.
do $p$ declare d text; a1 text := $a$  if p_transfer_at is null and i.customer_id is not distinct from public.finance_my_customer() then
    raise exception 'TRANSFER_TIME_REQUIRED: enter the transfer date and time shown on the slip' using errcode = '22023'; end if;
$a$; a2 text := $a$  if p_transfer_at is null then raise exception 'TRANSFER_TIME_REQUIRED: enter the transfer date and time shown on the slip' using errcode = '22023'; end if;
$a$;
begin
  a1 := replace(a1, chr(13), ''); a2 := replace(a2, chr(13), '');                           -- the file may have been checked out with CRLF; the function has LF
  d := replace(pg_get_functiondef('public.finance_submit_evidence(uuid, text, text, text, numeric, timestamptz, text, text, uuid)'::regprocedure), chr(13), '');
  if position(a1 in d) = 0 then raise exception 'finance_submit_evidence: the added check is not there'; end if;
  execute replace(d, a1, '');
  d := replace(pg_get_functiondef('public.finance_deposit_submit_slip(uuid, text, text, text, timestamptz, text)'::regprocedure), chr(13), '');
  if position(a2 in d) = 0 then raise exception 'finance_deposit_submit_slip: the added check is not there'; end if;
  execute replace(d, a2, '');
end $p$;
