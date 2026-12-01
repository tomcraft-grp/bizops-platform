-- Rollback of 20261201100000_expense_line_qty.sql.
-- Refuses once a claim has a quantity (that would be thrown away), unless run with: set local finance.force_down = '1'.
-- The 14-argument expense_save goes back to its 20261130110000 version (copied below unchanged).
do $$
declare n int;
begin
  select count(*) into n from public.expense_claims where quantity is not null;
  if n > 0 and coalesce(current_setting('finance.force_down', true), '') <> '1' then
    raise exception 'ROLLBACK REFUSED: % expense(s) have a quantity and unit price. Export them, then run with set local finance.force_down = ''1''', n;
  end if;
end $$;

drop function if exists public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric);

create or replace function public.expense_save(
  p_id uuid, p_expense_date date, p_category uuid, p_description text, p_amount numeric, p_tax_type text,
  p_payment_method text, p_vendor text, p_vendor_tax_id text, p_reference_no text, p_notes text, p_sku text, p_bank_account uuid, p_cash_wallet uuid)
returns public.expense_claims language plpgsql security definer set search_path = public as $$
declare cl public.expense_claims;
begin
  if p_payment_method = 'cash' and p_cash_wallet is not null and not exists (select 1 from public.finance_cash_wallets where id = p_cash_wallet and active) then
    raise exception 'EXP_CASH_INACTIVE: Choose an active cash wallet'; end if;
  cl := public.expense_save_core(p_id, p_expense_date, p_category, p_description, p_amount, p_tax_type, p_payment_method, p_vendor, p_vendor_tax_id, p_reference_no, p_notes, p_sku, p_bank_account, false);
  update public.expense_claims set cash_wallet_id = case when p_payment_method = 'cash' then p_cash_wallet end where id = cl.id returning * into cl;
  return cl;
end $$;
revoke execute on function public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid) from public, anon;
grant execute on function public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid) to authenticated;

alter table public.expense_claims drop constraint if exists expense_claims_qty_check;
alter table public.expense_claims drop column if exists unit_price;
alter table public.expense_claims drop column if exists quantity;

notify pgrst, 'reload schema';
