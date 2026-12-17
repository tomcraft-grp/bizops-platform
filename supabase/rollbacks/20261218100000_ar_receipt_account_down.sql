-- Rollback of 20261218100000_ar_receipt_account.sql. Nothing in a book is deleted: one balancing ADJUSTMENT per bank account and per cash
-- wallet takes back the net of the AR receipt movements (and their reversals). The functions go back to their previous bodies (no
-- receiving account). The receipts keep their account columns (data, never edited); the two cash wallets are switched off if they hold
-- any movement, removed otherwise. The widened movement types stay in the history.

-- 1. take the AR money back out of the books
do $$ declare r record; begin
  for r in select bank_account_id id, round(sum(case when direction = 'in' then amount else -amount end), 2) net from public.finance_bank_transactions
            where txn_type in ('AR_RECEIPT', 'AR_RECEIPT_REVERSAL') group by bank_account_id having round(sum(case when direction = 'in' then amount else -amount end), 2) <> 0 loop
    perform public.finance_bank_apply(r.id, 'ADJUSTMENT', case when r.net > 0 then 'out' else 'in' end, abs(r.net), (now() at time zone 'Asia/Bangkok')::date,
      'manual', null, null, 'ROLLBACK:20261218100000:' || r.id::text, null, null, 'Rollback of 20261218100000_ar_receipt_account: takes back opening AR receipts');
  end loop;
  for r in select cash_wallet_id id, round(sum(case when direction = 'in' then amount else -amount end), 2) net from public.finance_cash_transactions
            where txn_type in ('AR_RECEIPT', 'AR_RECEIPT_REVERSAL') group by cash_wallet_id having round(sum(case when direction = 'in' then amount else -amount end), 2) <> 0 loop
    perform public.finance_cash_apply(r.id, 'ADJUSTMENT', case when r.net > 0 then 'out' else 'in' end, abs(r.net), (now() at time zone 'Asia/Bangkok')::date,
      'manual', null, null, 'ROLLBACK:20261218100000:' || r.id::text, null, null, 'Rollback of 20261218100000_ar_receipt_account: takes back opening AR receipts');
  end loop;
end $$;

-- 2. the functions as they were before
drop function if exists public.ar_receipt_accounts();
drop function if exists public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text);
drop function if exists public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text, uuid, uuid);
create function public.ar_receive_payment(
  p_customer uuid, p_amount numeric, p_method text, p_date date default current_date,
  p_reference text default null, p_note text default null, p_allocations jsonb default null, p_idempotency_key text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_me        public.profiles;
  v_rc        public.ar_receipts;
  v_amount    numeric(14, 2) := round(coalesce(p_amount, 0), 2);
  v_left      numeric(14, 2);
  v_take      numeric(14, 2);
  v_total_bal numeric(14, 2);
  v_item      record;
  v_alloc     jsonb;
  v_sum       numeric(14, 2) := 0;
  v_out       jsonb := '[]'::jsonb;
begin
  select * into v_me from public.profiles where id = auth.uid() and status = 'active' and role in ('ADMIN', 'SUPER_ADMIN');
  if v_me.id is null then raise exception 'Only staff can record payments' using errcode = '42501'; end if;
  if v_amount <= 0 then raise exception 'Payment amount must be greater than zero'; end if;
  if p_method not in ('cash', 'transfer', 'promptpay', 'other') then raise exception 'Unknown payment method %', p_method; end if;
  if p_date is null or p_date > current_date then raise exception 'Payment date cannot be in the future'; end if;
  if not exists (select 1 from public.customers where id = p_customer) then raise exception 'Unknown customer'; end if;

  perform pg_advisory_xact_lock(hashtext('ar_customer:' || p_customer::text));

  if p_idempotency_key is not null then
    select * into v_rc from public.ar_receipts where idempotency_key = p_idempotency_key;
    if v_rc.id is not null then
      return jsonb_build_object('receipt_id', v_rc.id, 'receipt_no', v_rc.receipt_no, 'amount', v_rc.amount, 'already_recorded', true);
    end if;
  end if;

  select coalesce(sum(balance_amount), 0) into v_total_bal from public.ar_open_item_status where customer_id = p_customer;
  if v_amount > v_total_bal then
    raise exception 'Payment of % is more than the customer owes (%). Overpayment/credit is not supported yet.', v_amount, v_total_bal;
  end if;

  insert into public.ar_receipts (receipt_no, customer_id, received_date, amount, method, reference, note, idempotency_key, created_by, created_by_label)
  values (public.next_doc_no('AR_RECEIPT'), p_customer, p_date, v_amount, p_method,
          left(nullif(trim(p_reference), ''), 120), left(nullif(trim(p_note), ''), 500), left(p_idempotency_key, 80),
          v_me.id, coalesce(v_me.display_name, v_me.email))
  returning * into v_rc;

  if p_allocations is null then
    -- FIFO: oldest document first (undated last), then source row order.
    v_left := v_amount;
    for v_item in
      select id, balance_amount from public.ar_open_item_status
      where customer_id = p_customer and balance_amount > 0
      order by doc_date asc nulls last, source_row asc
    loop
      exit when v_left <= 0;
      v_take := least(v_left, v_item.balance_amount);
      insert into public.ar_receipt_allocations (receipt_id, open_item_id, amount) values (v_rc.id, v_item.id, v_take);
      v_out := v_out || jsonb_build_object('open_item_id', v_item.id, 'amount', v_take);
      v_left := v_left - v_take;
    end loop;
    v_sum := v_amount - v_left;
  else
    for v_alloc in select * from jsonb_array_elements(p_allocations) loop
      v_take := round((v_alloc->>'amount')::numeric, 2);
      if v_take is null or v_take <= 0 then raise exception 'Each allocation must be greater than zero'; end if;
      insert into public.ar_receipt_allocations (receipt_id, open_item_id, amount) values (v_rc.id, (v_alloc->>'open_item_id')::uuid, v_take);
      v_out := v_out || jsonb_build_object('open_item_id', v_alloc->>'open_item_id', 'amount', v_take);
      v_sum := v_sum + v_take;
    end loop;
  end if;

  if v_sum <> v_amount then raise exception 'Allocations (%) must add up to the payment amount (%)', v_sum, v_amount; end if;

  insert into public.auth_audit_logs (actor_id, action, detail)
  values (v_me.id, 'ar.receipt.posted', jsonb_build_object('receipt_no', v_rc.receipt_no, 'customer_id', p_customer, 'amount', v_amount, 'method', p_method));

  return jsonb_build_object('receipt_id', v_rc.id, 'receipt_no', v_rc.receipt_no, 'amount', v_amount, 'allocations', v_out, 'already_recorded', false);
end $$;

create or replace function public.ar_void_receipt(p_receipt uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_me public.profiles; v_rc public.ar_receipts;
begin
  select * into v_me from public.profiles where id = auth.uid() and status = 'active' and role in ('ADMIN', 'SUPER_ADMIN');
  if v_me.id is null then raise exception 'Only staff can void receipts' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'A reason is required to void a receipt'; end if;
  select * into v_rc from public.ar_receipts where id = p_receipt for update;
  if v_rc.id is null then raise exception 'Receipt not found'; end if;
  if v_rc.status = 'voided' then raise exception 'Receipt % is already voided', v_rc.receipt_no; end if;
  update public.ar_receipts set status = 'voided', voided_at = now(), voided_by = v_me.id, void_reason = left(trim(p_reason), 500) where id = p_receipt;
  insert into public.auth_audit_logs (actor_id, action, detail)
  values (v_me.id, 'ar.receipt.voided', jsonb_build_object('receipt_no', v_rc.receipt_no, 'amount', v_rc.amount, 'reason', left(trim(p_reason), 500)));
  return jsonb_build_object('receipt_id', v_rc.id, 'receipt_no', v_rc.receipt_no, 'status', 'voided');
end $$;

revoke all on function public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text) from public, anon;
revoke all on function public.ar_void_receipt(uuid, text) from public, anon;
grant execute on function public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text) to authenticated;
grant execute on function public.ar_void_receipt(uuid, text) to authenticated;

-- 3. the two wallets: removed if never used, switched off otherwise
do $$ declare w record; begin
  for w in select id, code from public.finance_cash_wallets where code in ('CASH_OY', 'CASH_EK') loop
    if exists (select 1 from public.finance_cash_transactions where cash_wallet_id = w.id)
       or exists (select 1 from public.ar_receipts where cash_wallet_id = w.id)
       or exists (select 1 from public.expense_claims where cash_wallet_id = w.id) then
      update public.finance_cash_wallets set active = false, updated_at = now() where id = w.id;
    else
      alter table public.finance_cash_balances disable trigger finance_cash_balances_guard;   -- an unused zero balance row; the guard refuses every delete
      delete from public.finance_cash_balances where cash_wallet_id = w.id and balance = 0 and last_txn_id is null;
      alter table public.finance_cash_balances enable trigger finance_cash_balances_guard;
      delete from public.finance_cash_wallets where id = w.id;
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
