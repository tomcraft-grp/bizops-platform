-- The cash book counts a supplier paid from a cash wallet (like the bank book of 20261202100000 for bank accounts).
--
-- What changes
--   * finance_cash_transactions gets SUPPLIER_PAYMENT (out) and SUPPLIER_PAYMENT_REVERSAL (in, reversing one), ref_type 'device'.
--   * finance_cash_device_move(): the device that paid a supplier from a cash wallet (Purchasing) writes the movement with a key it made
--     once, so sending it again after a lost connection never takes the money twice. finance_cash_device_reverse(): the payment was cancelled.
--     Finance 'verify' or above, an active wallet, never a future date.
--   * No backfill: live 2026-12-02 there is no cash wallet and no cash movement yet.
--
-- Rollback: supabase/rollbacks/20261202110000_cash_book_device_down.sql (appends a balancing ADJUSTMENT per wallet; the book stays append-only).

alter table public.finance_cash_transactions drop constraint if exists finance_cash_transactions_txn_type_check;
alter table public.finance_cash_transactions add constraint finance_cash_transactions_txn_type_check check (txn_type in (
  'OPENING', 'EXPENSE', 'EXPENSE_REVERSAL', 'ADJUSTMENT', 'SUPPLIER_PAYMENT', 'SUPPLIER_PAYMENT_REVERSAL'));
alter table public.finance_cash_transactions drop constraint if exists finance_cash_transactions_ref_type_check;
alter table public.finance_cash_transactions add constraint finance_cash_transactions_ref_type_check check (ref_type is null or ref_type in ('expense', 'manual', 'device'));
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'finance_cash_transactions_supplier_check' and conrelid = 'public.finance_cash_transactions'::regclass) then
    alter table public.finance_cash_transactions add constraint finance_cash_transactions_supplier_check check (
      (txn_type <> 'SUPPLIER_PAYMENT' or direction = 'out') and (txn_type <> 'SUPPLIER_PAYMENT_REVERSAL' or (direction = 'in' and reversal_of is not null)));
  end if;
end $$;

create or replace function public.finance_cash_device_move(p_wallet uuid, p_kind text, p_amount numeric, p_date date, p_ref_no text, p_key text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.finance_cash_transactions;
begin
  perform public.finance_require('verify', 'record cash movements');
  if p_kind is distinct from 'SUPPLIER_PAYMENT' then raise exception 'CASH_KIND: Unknown kind of cash movement'; end if;
  if p_key is null or length(p_key) not between 8 and 100 then raise exception 'A request key is required'; end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Bangkok')::date then raise exception 'CASH_DATE: The date cannot be in the future'; end if;
  if not exists (select 1 from public.finance_cash_wallets where id = p_wallet and active) then raise exception 'EXP_CASH_INACTIVE: Choose an active cash wallet'; end if;
  t := public.finance_cash_apply(p_wallet, p_kind, 'out', p_amount, p_date, 'device', null, left(p_ref_no, 60), 'DEV:' || p_key, null, null, p_note);
  perform public.finance_log('cash', t.id, 'cash.device_move', jsonb_build_object('kind', p_kind, 'txn_no', t.txn_no, 'amount', t.amount, 'ref_no', t.ref_no));
  return jsonb_build_object('txn_no', t.txn_no, 'id', t.id, 'balance_after', t.balance_after);
end $$;

create or replace function public.finance_cash_device_reverse(p_key text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.finance_cash_transactions; r public.finance_cash_transactions;
begin
  perform public.finance_require('verify', 'record cash movements');
  if coalesce(length(btrim(p_reason)), 0) < 5 then raise exception 'A reason is required (at least 5 characters)'; end if;
  select * into t from public.finance_cash_transactions where idempotency_key = 'DEV:' || p_key;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  r := public.finance_cash_apply(t.cash_wallet_id, t.txn_type || '_REVERSAL', 'in', t.amount, (now() at time zone 'Asia/Bangkok')::date, 'device', null, t.ref_no, 'DEVR:' || p_key, t.id, null, btrim(p_reason));
  perform public.finance_log('cash', r.id, 'cash.device_reverse', jsonb_build_object('txn_no', r.txn_no, 'reverses', t.txn_no, 'reason', btrim(p_reason)));
  return jsonb_build_object('result', 'reversed', 'txn_no', r.txn_no, 'balance_after', r.balance_after);
end $$;

do $$ declare f text; begin
  foreach f in array array['finance_cash_device_move(uuid, text, numeric, date, text, text, text)', 'finance_cash_device_reverse(text, text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
