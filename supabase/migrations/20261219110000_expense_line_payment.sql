-- Expense lines: where the money came from, line by line, inside one bill (owner brief 2026-12-18 "Expense Allocation – Per-Row Account Selection").
--
-- What already worked, and stays as it is:
--   * Every line of a bill is its own expense_claims row with its own payment_method, bank_account_id and cash_wallet_id (expense_save).
--   * Posting (expense_post_one) moves the bank or cash book of THAT line: finance_bank_apply key 'EXPENSE:<claim>' or finance_cash_apply key
--     'CASHEXP:<claim>', once per line (idempotent: posting again returns 'already_posted', the same key never moves money twice).
--   * Reversal (expense_reverse) gives the same line's money back to the same bank / wallet ('EXPENSE_REVERSAL' / 'CASHEXP_REV:<claim>').
--   So one bill whose lines are paid from SCB, the cash wallet of Oil and KBANK already moves three books correctly, line by line.
--
-- What was missing, and is added here:
--   1. expense_claims.bill_id: the bill (one receipt) a line belongs to. The app put bills back together from what their lines share
--      (shop, tax ID, receipt no., way of paying, bank / wallet), so lines of ONE bill paid from different accounts fell apart into several bills
--      after a reload. Lines saved by the new app carry the bill's id; older lines (bill_id null) are grouped as before.
--   2. expense_save with 18 arguments = the 17-argument save (account per line, 20261218120000) + p_bill. It also refuses a cash line
--      without a cash wallet once the business has an active wallet (EXP_CASH_REQUIRED): "cash" must name which cash. A transfer / QR line
--      already must name an active bank account (expense_save_core). Card is unchanged.
--   3. expense_set_bill(p_ids, p_bill): puts already saved lines of one's own that have no bill yet into a bill, without saving them again
--      (saving again would reset the accountant's review of the line). Only own lines that can still be edited, only lines without a bill.
--   4. expense_line_payment_enabled(): tells the app this database has it (the app shows no by-line payment on an older database).
-- Nothing existing changes: the 11/13/14/16/17-argument saves, posting, reversal, the bank and cash books and every stored claim are untouched
-- (bill_id starts empty on every existing row).
-- Rollback: supabase/rollbacks/20261219110000_expense_line_payment_down.sql

alter table public.expense_claims add column if not exists bill_id uuid;
create index if not exists expense_claims_bill_idx on public.expense_claims (bill_id) where bill_id is not null;
comment on column public.expense_claims.bill_id is 'The bill (one receipt) this line belongs to, set by the expense sheet; null = an older line, grouped by its header fields';

create or replace function public.expense_save(p_id uuid, p_expense_date date, p_category uuid, p_description text, p_amount numeric, p_tax_type text,
  p_payment_method text, p_vendor text, p_vendor_tax_id text, p_reference_no text, p_notes text, p_sku text, p_bank_account uuid, p_cash_wallet uuid,
  p_quantity numeric, p_unit_price numeric, p_account text, p_bill uuid)
returns public.expense_claims
language plpgsql security definer set search_path = public as $$
declare cl public.expense_claims;
begin
  -- cash must say which cash, once there is a wallet to say it with (before the first wallet, cash on hand stays possible)
  if p_payment_method = 'cash' and p_cash_wallet is null and exists (select 1 from public.finance_cash_wallets where active) then
    raise exception 'EXP_CASH_REQUIRED: Choose the cash wallet the money was paid from' using errcode = '22023';
  end if;
  -- the save itself: every check, the amount, the account rights and the audit log of the 17-argument save
  cl := public.expense_save(p_id, p_expense_date, p_category, p_description, p_amount, p_tax_type, p_payment_method, p_vendor, p_vendor_tax_id,
    p_reference_no, p_notes, p_sku, p_bank_account, p_cash_wallet, p_quantity, p_unit_price, p_account);
  if p_bill is not null and p_bill is distinct from cl.bill_id then
    update public.expense_claims set bill_id = p_bill where id = cl.id returning * into cl;
  end if;
  return cl;
end $$;

create or replace function public.expense_set_bill(p_ids uuid[], p_bill uuid)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  perform public.expense_require('create', 'record expenses');
  if p_bill is null then raise exception 'EXP_BILL_REQUIRED: A bill is required' using errcode = '22023'; end if;
  if coalesce(array_length(p_ids, 1), 0) > 500 then raise exception 'EXP_TOO_MANY: At most 500 lines at a time' using errcode = '22023'; end if;
  update public.expense_claims set bill_id = p_bill
    where id = any (coalesce(p_ids, '{}')) and created_by = auth.uid() and bill_id is null and status in ('draft', 'rejected');
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.expense_line_payment_enabled() returns boolean language sql stable set search_path = public as $$ select true $$;

revoke all on function public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text, uuid) from public, anon;
grant execute on function public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text, uuid) to authenticated;
revoke all on function public.expense_set_bill(uuid[], uuid) from public, anon;
grant execute on function public.expense_set_bill(uuid[], uuid) to authenticated;
revoke all on function public.expense_line_payment_enabled() from public, anon;
grant execute on function public.expense_line_payment_enabled() to authenticated;

notify pgrst, 'reload schema';
