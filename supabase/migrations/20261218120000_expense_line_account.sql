-- Expense lines keep the account chosen for them (owner brief 2026-12-18 "Expense Account Allocation & F8 Copy Line").
--
-- The account a line posts to was already per line: expense_post_one debits coalesce(account_override, category posting role, category account).
-- Until now only the accountant's review (expense_review) could set account_override, and every save from the expense sheet cleared it
-- (expense_save_core sets account_override = null). The sheet now offers an account per bill (header mode) or per line (by-line mode); both
-- end up in the same column, line by line, so posting, the review screen and the reports need no change.
--
-- New: expense_save with 17 arguments = the 16-argument save + p_account (an account code; null = the category's account).
--   * Only accounting (expense_can('post'): accountant or admin; SUPER_ADMIN is admin) may choose or change the account. Anyone else may
--     only send back the account the line already has, which keeps it (before, their save cleared it silently).
--   * Stock lines (category treatment 'inventory') always post to their product category: the account is ignored for them, as in the review.
--   * The account must be a code of 3 to 8 digits. The chart of accounts lives on the accounting device, not in this database, so the code
--     itself is checked there when the journal is posted (the same as the review's account today).
--   * A change of account is written to the expense audit log ('account').
-- expense_line_account_enabled() tells the app this database has it (the app shows no account fields on an older database).
-- Nothing existing changes: the 11/13/14/16-argument saves, the review, posting and every stored claim are untouched.
-- Rollback: supabase/rollbacks/20261218120000_expense_line_account_down.sql

create or replace function public.expense_save(p_id uuid, p_expense_date date, p_category uuid, p_description text, p_amount numeric, p_tax_type text,
  p_payment_method text, p_vendor text, p_vendor_tax_id text, p_reference_no text, p_notes text, p_sku text, p_bank_account uuid, p_cash_wallet uuid,
  p_quantity numeric, p_unit_price numeric, p_account text)
returns public.expense_claims
language plpgsql security definer set search_path = public as $$
declare cl public.expense_claims; v_acct text := nullif(btrim(coalesce(p_account, '')), ''); v_old text; v_treat text;
begin
  if v_acct is not null and v_acct !~ '^[0-9]{3,8}$' then
    raise exception 'EXP_ACCOUNT_CODE: An account is a code of 3 to 8 digits' using errcode = '22023';
  end if;
  if p_id is not null then select account_override into v_old from public.expense_claims where id = p_id; end if;
  -- only accounting chooses accounts; anyone else may only keep the one the line has
  if v_acct is distinct from v_old and not public.expense_can('post') then
    raise exception 'EXP_ACCOUNT_RIGHTS: Only accounting can choose the account of an expense' using errcode = '42501';
  end if;
  -- the save itself (its checks, the amount, the audit log): the 16-argument save with a quantity, the 14-argument one without
  if p_quantity is null and p_unit_price is null then
    cl := public.expense_save(p_id, p_expense_date, p_category, p_description, p_amount, p_tax_type, p_payment_method, p_vendor, p_vendor_tax_id, p_reference_no, p_notes, p_sku, p_bank_account, p_cash_wallet);
  else
    cl := public.expense_save(p_id, p_expense_date, p_category, p_description, p_amount, p_tax_type, p_payment_method, p_vendor, p_vendor_tax_id, p_reference_no, p_notes, p_sku, p_bank_account, p_cash_wallet, p_quantity, p_unit_price);
  end if;
  select treatment into v_treat from public.expense_categories where id = cl.category_id;
  if v_treat = 'inventory' then v_acct := null; end if;   -- stock posts to its product category, like the review
  if v_acct is not null then
    update public.expense_claims set account_override = v_acct where id = cl.id returning * into cl;
  end if;
  if v_acct is distinct from v_old then
    perform public.expense_log('expense', cl.id::text, cl.id, 'account', cl.status, cl.status, null, jsonb_build_object('account_override', v_acct, 'was', v_old));
  end if;
  return cl;
end $$;

create or replace function public.expense_line_account_enabled() returns boolean language sql stable set search_path = public as $$ select true $$;

revoke all on function public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text) from public, anon;
grant execute on function public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text) to authenticated;
revoke all on function public.expense_line_account_enabled() from public, anon;
grant execute on function public.expense_line_account_enabled() to authenticated;

notify pgrst, 'reload schema';
