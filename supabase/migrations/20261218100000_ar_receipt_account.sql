-- Opening AR receipts name the account the money went into, and move that account's book.
--
-- What changes
--   * RECEIVING ACCOUNT. public.ar_receipts gets bank_account_id (a bank account, for a transfer or a PromptPay QR) or cash_wallet_id
--     (a cash wallet, for cash). Never both. 'other' may name either or none. Both columns are part of the receipt's fixed money fields:
--     once posted they never change (a mistake is corrected by voiding the receipt and posting a new one, as before).
--   * BOOKS. Posting a receipt moves the chosen account's book in the same transaction: a bank movement AR_RECEIPT (in) through
--     finance_bank_apply(), or a cash movement AR_RECEIPT (in) through finance_cash_apply(). The key 'ARRC:<receipt id>' makes a second
--     movement for the same receipt impossible. Voiding the receipt writes AR_RECEIPT_REVERSAL (out) against that movement, key
--     'ARRCV:<receipt id>'. ref_type 'ar_receipt', ref_id = the receipt, ref_no = its number, note = the customer, so both books show it.
--   * FUNCTIONS. ar_receive_payment(...) gains two arguments (p_bank_account, p_cash_wallet). Cash needs an active cash wallet, transfer
--     and PromptPay an active bank account (AR_ACCOUNT_REQUIRED / AR_ACCOUNT_KIND / AR_ACCOUNT_INACTIVE). The old 8-argument version
--     stays for app builds already open and passes no account, so a cash / transfer / QR payment from an old build is refused with
--     AR_ACCOUNT_REQUIRED (reload the app) instead of being saved without its account. ar_receipt_accounts() lists the accounts for the
--     receive dialog (staff who can record payments; names and masked numbers only, never balances).
--   * CASH WALLETS. "บัญชีเงินสดออย" (CASH_OY) and "บัญชีเงินสดเอก" (CASH_EK), ledger account 1100 Cash on hand, active, created only if no
--     wallet with that name (or code) exists yet. Each starts with a zero balance of its own.
--   * HISTORY. Receipts already posted keep no account (both columns null) and nothing is written to any book for them. Live 2026-12-17:
--     0 opening AR receipts, so none exist.
--
-- Rollback: supabase/rollbacks/20261218100000_ar_receipt_account_down.sql (appends a balancing ADJUSTMENT per account for the AR
-- movements; the books stay append-only; the wallets stay if they hold any movement).

-- ================================================================================================= 1. the receipt's account
alter table public.ar_receipts add column if not exists bank_account_id uuid references public.finance_bank_accounts (id) on delete restrict;
alter table public.ar_receipts add column if not exists cash_wallet_id uuid references public.finance_cash_wallets (id) on delete restrict;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ar_receipts_one_account' and conrelid = 'public.ar_receipts'::regclass) then
    alter table public.ar_receipts add constraint ar_receipts_one_account check (bank_account_id is null or cash_wallet_id is null);
  end if;
end $$;
create index if not exists ar_receipts_bank_idx on public.ar_receipts (bank_account_id) where bank_account_id is not null;
create index if not exists ar_receipts_cash_idx on public.ar_receipts (cash_wallet_id) where cash_wallet_id is not null;

create or replace function public.ar_receipts_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'AR receipts and allocations cannot be deleted; void the receipt instead'; end if;
  if tg_table_name = 'ar_receipt_allocations' then raise exception 'AR receipt allocations cannot be changed'; end if;
  if (new.id, new.receipt_no, new.customer_id, new.received_date, new.amount, new.currency, new.method, new.created_at, new.bank_account_id, new.cash_wallet_id)
     is distinct from (old.id, old.receipt_no, old.customer_id, old.received_date, old.amount, old.currency, old.method, old.created_at, old.bank_account_id, old.cash_wallet_id)
     or old.status = 'voided' then
    raise exception 'AR receipts cannot be edited; void the receipt and post a new one';
  end if;
  return new;
end $$;

-- ================================================================================================= 2. the movement types
alter table public.finance_bank_transactions drop constraint if exists finance_bank_transactions_txn_type_check;
alter table public.finance_bank_transactions add constraint finance_bank_transactions_txn_type_check check (txn_type in (
  'OPENING', 'EXPENSE', 'EXPENSE_REVERSAL', 'ADJUSTMENT', 'RECEIPT', 'RECEIPT_REVERSAL', 'SUPPLIER_PAYMENT', 'SUPPLIER_PAYMENT_REVERSAL', 'POS_RECEIPT', 'POS_RECEIPT_REVERSAL',
  'AR_RECEIPT', 'AR_RECEIPT_REVERSAL'));
alter table public.finance_bank_transactions drop constraint if exists finance_bank_transactions_ref_type_check;
alter table public.finance_bank_transactions add constraint finance_bank_transactions_ref_type_check check (ref_type is null or ref_type in ('expense', 'manual', 'finance_queue', 'device', 'ar_receipt'));
alter table public.finance_bank_transactions drop constraint if exists finance_bank_transactions_ar_check;
alter table public.finance_bank_transactions add constraint finance_bank_transactions_ar_check check (
  (txn_type <> 'AR_RECEIPT' or (direction = 'in' and ref_type = 'ar_receipt' and ref_id is not null))
  and (txn_type <> 'AR_RECEIPT_REVERSAL' or (direction = 'out' and ref_type = 'ar_receipt' and ref_id is not null and reversal_of is not null)));

alter table public.finance_cash_transactions drop constraint if exists finance_cash_transactions_txn_type_check;
alter table public.finance_cash_transactions add constraint finance_cash_transactions_txn_type_check check (txn_type in (
  'OPENING', 'EXPENSE', 'EXPENSE_REVERSAL', 'ADJUSTMENT', 'SUPPLIER_PAYMENT', 'SUPPLIER_PAYMENT_REVERSAL', 'AR_RECEIPT', 'AR_RECEIPT_REVERSAL'));
alter table public.finance_cash_transactions drop constraint if exists finance_cash_transactions_ref_type_check;
alter table public.finance_cash_transactions add constraint finance_cash_transactions_ref_type_check check (ref_type is null or ref_type in ('expense', 'manual', 'device', 'ar_receipt'));
alter table public.finance_cash_transactions drop constraint if exists finance_cash_transactions_ar_check;
alter table public.finance_cash_transactions add constraint finance_cash_transactions_ar_check check (
  (txn_type <> 'AR_RECEIPT' or (direction = 'in' and ref_type = 'ar_receipt' and ref_id is not null))
  and (txn_type <> 'AR_RECEIPT_REVERSAL' or (direction = 'out' and ref_type = 'ar_receipt' and ref_id is not null and reversal_of is not null)));

-- ================================================================================================= 3. the two cash wallets
insert into public.finance_cash_wallets (code, name, description, gl_account_code, sort_order, active)
select v.code, v.name, v.descr, '1100', v.so, true
from (values ('CASH_OY', 'บัญชีเงินสดออย', 'เงินสดที่ออยรับ', 210), ('CASH_EK', 'บัญชีเงินสดเอก', 'เงินสดที่เอกรับ', 220)) v (code, name, descr, so)
where not exists (select 1 from public.finance_cash_wallets w where lower(btrim(w.name)) = lower(v.name) or w.code = v.code)
  and not exists (select 1 from public.finance_bank_accounts b where b.code = v.code);
insert into public.finance_cash_balances (cash_wallet_id) select id from public.finance_cash_wallets on conflict do nothing;

-- ================================================================================================= 4. the accounts the dialog offers
create or replace function public.ar_receipt_accounts()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and status = 'active' and role in ('ADMIN', 'SUPER_ADMIN')) then
    raise exception 'Only staff can record payments' using errcode = '42501'; end if;
  return jsonb_build_object(
    'banks', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'code', b.code,
        'name', coalesce(nullif(btrim(b.display_name), ''), coalesce(b.bank_name_th, b.bank_name_en)),
        'bank', coalesce(b.bank_name_th, b.bank_name_en), 'bank_en', b.bank_name_en,
        'account_tail', right(regexp_replace(coalesce(b.account_no, ''), '\D', '', 'g'), 4), 'active', b.active) order by b.sort_order, b.code)
      from public.finance_bank_accounts b), '[]'::jsonb),
    'wallets', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'code', w.code, 'name', w.name, 'active', w.active) order by w.sort_order, w.code)
      from public.finance_cash_wallets w), '[]'::jsonb));
end $$;
revoke all on function public.ar_receipt_accounts() from public, anon;
grant execute on function public.ar_receipt_accounts() to authenticated;

-- ================================================================================================= 5. receiving a payment
create or replace function public.ar_receive_payment(
  p_customer uuid, p_amount numeric, p_method text, p_date date,
  p_reference text, p_note text, p_allocations jsonb, p_idempotency_key text, p_bank_account uuid, p_cash_wallet uuid)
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
  v_cust      text;
  v_book      text;
  v_txn_no    text;
begin
  select * into v_me from public.profiles where id = auth.uid() and status = 'active' and role in ('ADMIN', 'SUPER_ADMIN');
  if v_me.id is null then raise exception 'Only staff can record payments' using errcode = '42501'; end if;
  if v_amount <= 0 then raise exception 'Payment amount must be greater than zero'; end if;
  if p_method not in ('cash', 'transfer', 'promptpay', 'other') then raise exception 'Unknown payment method %', p_method; end if;
  if p_date is null or p_date > current_date then raise exception 'Payment date cannot be in the future'; end if;
  select name into v_cust from public.customers where id = p_customer;
  if not found then raise exception 'Unknown customer'; end if;

  -- the receiving account must suit the method and be switched on
  if p_bank_account is not null and p_cash_wallet is not null then raise exception 'AR_ACCOUNT_KIND: Choose one receiving account'; end if;
  if p_method = 'cash' and p_bank_account is not null then raise exception 'AR_ACCOUNT_KIND: Cash goes into a cash account'; end if;
  if p_method in ('transfer', 'promptpay') and p_cash_wallet is not null then raise exception 'AR_ACCOUNT_KIND: A transfer goes into a bank account'; end if;
  if p_method = 'cash' and p_cash_wallet is null then raise exception 'AR_ACCOUNT_REQUIRED: Choose the cash account that received the money'; end if;
  if p_method in ('transfer', 'promptpay') and p_bank_account is null then raise exception 'AR_ACCOUNT_REQUIRED: Choose the bank account that received the money'; end if;
  if p_bank_account is not null and not exists (select 1 from public.finance_bank_accounts where id = p_bank_account and active) then
    raise exception 'AR_ACCOUNT_INACTIVE: This bank account is not in use'; end if;
  if p_cash_wallet is not null and not exists (select 1 from public.finance_cash_wallets where id = p_cash_wallet and active) then
    raise exception 'AR_ACCOUNT_INACTIVE: This cash account is not in use'; end if;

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

  insert into public.ar_receipts (receipt_no, customer_id, received_date, amount, method, reference, note, idempotency_key, created_by, created_by_label,
                                  bank_account_id, cash_wallet_id)
  values (public.next_doc_no('AR_RECEIPT'), p_customer, p_date, v_amount, p_method,
          left(nullif(trim(p_reference), ''), 120), left(nullif(trim(p_note), ''), 500), left(p_idempotency_key, 80),
          v_me.id, coalesce(v_me.display_name, v_me.email), p_bank_account, p_cash_wallet)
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

  -- the money into the receiving account's book, in this same transaction
  if p_bank_account is not null then
    v_book := 'bank';
    v_txn_no := (public.finance_bank_apply(p_bank_account, 'AR_RECEIPT', 'in', v_amount, p_date, 'ar_receipt', v_rc.id, v_rc.receipt_no,
                                           'ARRC:' || v_rc.id::text, null, null, left(v_cust, 200))).txn_no;
  elsif p_cash_wallet is not null then
    v_book := 'cash';
    v_txn_no := (public.finance_cash_apply(p_cash_wallet, 'AR_RECEIPT', 'in', v_amount, p_date, 'ar_receipt', v_rc.id, v_rc.receipt_no,
                                           'ARRC:' || v_rc.id::text, null, null, left(v_cust, 200))).txn_no;
  end if;

  insert into public.auth_audit_logs (actor_id, action, detail)
  values (v_me.id, 'ar.receipt.posted', jsonb_build_object('receipt_no', v_rc.receipt_no, 'customer_id', p_customer, 'amount', v_amount, 'method', p_method,
          'bank_account_id', p_bank_account, 'cash_wallet_id', p_cash_wallet, 'book_txn_no', v_txn_no));

  return jsonb_build_object('receipt_id', v_rc.id, 'receipt_no', v_rc.receipt_no, 'amount', v_amount, 'allocations', v_out, 'already_recorded', false,
                            'book', v_book, 'book_txn_no', v_txn_no);
end $$;

-- app builds already open: same arguments as before, no receiving account
create or replace function public.ar_receive_payment(
  p_customer uuid, p_amount numeric, p_method text, p_date date default current_date,
  p_reference text default null, p_note text default null, p_allocations jsonb default null, p_idempotency_key text default null)
returns jsonb
language sql
security definer
set search_path to 'public'
as $$
  select public.ar_receive_payment(p_customer, p_amount, p_method, p_date, p_reference, p_note, p_allocations, p_idempotency_key, null::uuid, null::uuid)
$$;

-- ================================================================================================= 6. voiding gives the money back
create or replace function public.ar_void_receipt(p_receipt uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_me public.profiles; v_rc public.ar_receipts; v_bt public.finance_bank_transactions; v_ct public.finance_cash_transactions; v_txn_no text;
begin
  select * into v_me from public.profiles where id = auth.uid() and status = 'active' and role in ('ADMIN', 'SUPER_ADMIN');
  if v_me.id is null then raise exception 'Only staff can void receipts' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'A reason is required to void a receipt'; end if;
  select * into v_rc from public.ar_receipts where id = p_receipt for update;
  if v_rc.id is null then raise exception 'Receipt not found'; end if;
  if v_rc.status = 'voided' then raise exception 'Receipt % is already voided', v_rc.receipt_no; end if;
  update public.ar_receipts set status = 'voided', voided_at = now(), voided_by = v_me.id, void_reason = left(trim(p_reason), 500) where id = p_receipt;

  select * into v_bt from public.finance_bank_transactions where idempotency_key = 'ARRC:' || v_rc.id::text;
  if v_bt.id is not null then
    v_txn_no := (public.finance_bank_apply(v_bt.bank_account_id, 'AR_RECEIPT_REVERSAL', 'out', v_bt.amount, (now() at time zone 'Asia/Bangkok')::date, 'ar_receipt', v_rc.id,
                                           v_rc.receipt_no, 'ARRCV:' || v_rc.id::text, v_bt.id, null, left(trim(p_reason), 500))).txn_no;
  end if;
  select * into v_ct from public.finance_cash_transactions where idempotency_key = 'ARRC:' || v_rc.id::text;
  if v_ct.id is not null then
    v_txn_no := (public.finance_cash_apply(v_ct.cash_wallet_id, 'AR_RECEIPT_REVERSAL', 'out', v_ct.amount, (now() at time zone 'Asia/Bangkok')::date, 'ar_receipt', v_rc.id,
                                           v_rc.receipt_no, 'ARRCV:' || v_rc.id::text, v_ct.id, null, left(trim(p_reason), 500))).txn_no;
  end if;

  insert into public.auth_audit_logs (actor_id, action, detail)
  values (v_me.id, 'ar.receipt.voided', jsonb_build_object('receipt_no', v_rc.receipt_no, 'amount', v_rc.amount, 'reason', left(trim(p_reason), 500), 'book_txn_no', v_txn_no));
  return jsonb_build_object('receipt_id', v_rc.id, 'receipt_no', v_rc.receipt_no, 'status', 'voided', 'book_txn_no', v_txn_no);
end $$;

revoke all on function public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text, uuid, uuid) from public, anon;
revoke all on function public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text) from public, anon;
revoke all on function public.ar_void_receipt(uuid, text) from public, anon;
grant execute on function public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text, uuid, uuid) to authenticated;
grant execute on function public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text) to authenticated;
grant execute on function public.ar_void_receipt(uuid, text) to authenticated;

notify pgrst, 'reload schema';
