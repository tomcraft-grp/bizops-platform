-- Expense lines get a quantity and a unit price, like the lines of a purchase document: Qty × Unit price = Line amount.
--
-- What changes
--   * expense_claims.quantity numeric(14,3) and expense_claims.unit_price numeric(14,4): both empty (a line with only an amount, as before)
--     or both filled. Nothing existing changes: every current claim keeps both empty.
--   * expense_save gets a 16-argument version (the 14 arguments of 20261130110000 + p_quantity, p_unit_price, no defaults so the
--     14-argument call of the app that is live today still finds exactly one function). With a quantity and a unit price the DATABASE
--     computes the amount: round(quantity × unit price, 2) (the client never sends a computed amount as truth). It then saves through the
--     14-argument version, so every rule, the cash wallet and the audit trail stay exactly as they are.
--   * The 14-argument version (live app, full form) now clears quantity and unit price when it saves: a line saved without them has an
--     amount that was typed directly, so an old quantity must not stay next to it. The 11- and 13-argument versions are left as they are
--     (they cannot have saved a quantity).
--
-- Rollback: supabase/rollbacks/20261201100000_expense_line_qty_down.sql (refuses once a claim has a quantity, unless forced).

-- ================================================================================================= 1. the columns
alter table public.expense_claims add column if not exists quantity numeric(14, 3);
alter table public.expense_claims add column if not exists unit_price numeric(14, 4);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'expense_claims_qty_check' and conrelid = 'public.expense_claims'::regclass) then
    alter table public.expense_claims add constraint expense_claims_qty_check check (
      (quantity is null and unit_price is null)
      or (quantity is not null and unit_price is not null and quantity > 0 and quantity <= 9999999 and unit_price >= 0 and unit_price <= 99999999));   -- not null spelled out: a NULL comparison would let a CHECK pass
  end if;
end $$;
comment on column public.expense_claims.quantity is 'Line quantity (with unit_price): amount = round(quantity × unit_price, 2), computed by expense_save. Null: a line with only an amount.';
comment on column public.expense_claims.unit_price is 'Price of one unit, with quantity. Null together with quantity.';

-- ================================================================================================= 2. saving
-- The live app's 14-argument version, unchanged except the last update, which also clears a quantity left from an earlier save.
create or replace function public.expense_save(
  p_id uuid, p_expense_date date, p_category uuid, p_description text, p_amount numeric, p_tax_type text,
  p_payment_method text, p_vendor text, p_vendor_tax_id text, p_reference_no text, p_notes text, p_sku text, p_bank_account uuid, p_cash_wallet uuid)
returns public.expense_claims language plpgsql security definer set search_path = public as $$
declare cl public.expense_claims;
begin
  if p_payment_method = 'cash' and p_cash_wallet is not null and not exists (select 1 from public.finance_cash_wallets where id = p_cash_wallet and active) then
    raise exception 'EXP_CASH_INACTIVE: Choose an active cash wallet'; end if;
  cl := public.expense_save_core(p_id, p_expense_date, p_category, p_description, p_amount, p_tax_type, p_payment_method, p_vendor, p_vendor_tax_id, p_reference_no, p_notes, p_sku, p_bank_account, false);
  update public.expense_claims set cash_wallet_id = case when p_payment_method = 'cash' then p_cash_wallet end, quantity = null, unit_price = null where id = cl.id returning * into cl;
  return cl;
end $$;

-- The current app: the same, plus the quantity and unit price of the line (both or neither). With them the amount is computed here.
create or replace function public.expense_save(
  p_id uuid, p_expense_date date, p_category uuid, p_description text, p_amount numeric, p_tax_type text,
  p_payment_method text, p_vendor text, p_vendor_tax_id text, p_reference_no text, p_notes text, p_sku text, p_bank_account uuid, p_cash_wallet uuid,
  p_quantity numeric, p_unit_price numeric)
returns public.expense_claims language plpgsql security definer set search_path = public as $$
declare cl public.expense_claims; v_amount numeric := p_amount;
begin
  if (p_quantity is null) <> (p_unit_price is null) then raise exception 'EXP_QTY_PAIR: Enter both the quantity and the unit price, or neither'; end if;
  if p_quantity is not null then
    if p_quantity <= 0 or p_quantity > 9999999 then raise exception 'EXP_QTY: The quantity must be greater than zero'; end if;
    if round(p_quantity, 3) <> p_quantity then raise exception 'EXP_QTY: The quantity can have at most 3 decimals'; end if;
    if p_unit_price < 0 or p_unit_price > 99999999 then raise exception 'EXP_UNIT_PRICE: The unit price cannot be negative'; end if;
    if round(p_unit_price, 4) <> p_unit_price then raise exception 'EXP_UNIT_PRICE: The unit price can have at most 4 decimals'; end if;
    v_amount := round(p_quantity * p_unit_price, 2);
  end if;
  cl := public.expense_save(p_id, p_expense_date, p_category, p_description, v_amount, p_tax_type, p_payment_method, p_vendor, p_vendor_tax_id, p_reference_no, p_notes, p_sku, p_bank_account, p_cash_wallet);
  if p_quantity is not null then
    update public.expense_claims set quantity = p_quantity, unit_price = p_unit_price where id = cl.id returning * into cl;
  end if;
  return cl;
end $$;

-- ================================================================================================= 3. grants
do $$ declare f text; begin
  foreach f in array array['expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid)',
                           'expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
