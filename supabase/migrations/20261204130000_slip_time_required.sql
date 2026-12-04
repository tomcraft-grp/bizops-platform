-- A customer's slip must carry its transfer date and time (owner 2026-12-04): the time printed on the slip is what the checks compare (the customer's own slip check,
-- LINE quick approve, the duplicate check, the staff review), so a slip without it can no longer be sent.
--   finance_submit_evidence: refused without p_transfer_at when the customer pays their own invoice (this also covers a slip sent with an order: shop_place_order
--     passes it on). Staff entering a slip for a customer are not bound (they may not have the time).
--   finance_deposit_submit_slip (wallet top-up): always a customer, always refused without it.
-- Only one line is added to each live function, in front of the existing "in the future" check (the anchor must be found exactly once, or nothing changes).
-- Rollback: supabase/rollbacks/20261204130000_slip_time_required_down.sql.
do $p$ declare d text; a text := $a$  if p_transfer_at is not null and p_transfer_at > now() + interval '10 minutes' then raise exception 'The transfer time is in the future'; end if;$a$; b text;
begin
  d := pg_get_functiondef('public.finance_submit_evidence(uuid, text, text, text, numeric, timestamptz, text, text, uuid)'::regprocedure);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'finance_submit_evidence changed: anchor not found once'; end if;
  b := $b$  if p_transfer_at is null and i.customer_id is not distinct from public.finance_my_customer() then
    raise exception 'TRANSFER_TIME_REQUIRED: enter the transfer date and time shown on the slip' using errcode = '22023'; end if;
$b$ || a;
  execute replace(d, a, b);

  d := pg_get_functiondef('public.finance_deposit_submit_slip(uuid, text, text, text, timestamptz, text)'::regprocedure);
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'finance_deposit_submit_slip changed: anchor not found once'; end if;
  b := $b$  if p_transfer_at is null then raise exception 'TRANSFER_TIME_REQUIRED: enter the transfer date and time shown on the slip' using errcode = '22023'; end if;
$b$ || a;
  execute replace(d, a, b);
end $p$;
