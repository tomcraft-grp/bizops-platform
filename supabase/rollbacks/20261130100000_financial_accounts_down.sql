-- Rollback of 20261130100000_financial_accounts.sql.
-- Refuses while a cash wallet exists (its configuration would be lost) unless run with: set local finance.force_down = '1';
-- Bank accounts keep their rows and ids; only the new columns go. After the rollback customers again see every ACTIVE bank account,
-- so an account that was hidden but active becomes visible: the notice lists them.
do $$
declare n int; hidden text;
begin
  select count(*) into n from public.finance_cash_wallets;
  if n > 0 and coalesce(current_setting('finance.force_down', true), '') <> '1' then
    raise exception 'ROLLBACK REFUSED: % cash wallet(s) exist. Write them down, then run with set local finance.force_down = ''1''', n;
  end if;
  select string_agg(code, ', ') into hidden from public.finance_bank_accounts where active and not show_to_customers;
  if hidden is not null then raise notice 'These active bank accounts were hidden from customers and will be shown again: %', hidden; end if;
end $$;

drop function if exists public.finance_cash_wallet_set(uuid, boolean, integer);
drop function if exists public.finance_cash_wallet_save(jsonb);
drop function if exists public.finance_bank_account_set(uuid, boolean, boolean, integer);
drop function if exists public.finance_bank_account_save(jsonb);
drop table if exists public.finance_cash_wallets;

drop policy if exists "finance banks: shown or staff" on public.finance_bank_accounts;
drop policy if exists "finance banks: active or staff" on public.finance_bank_accounts;
create policy "finance banks: active or staff" on public.finance_bank_accounts for select to authenticated using (active or public.finance_can('view'));

create or replace function public.finance_payment_methods()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_cust uuid;
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  v_cust := public.finance_my_customer();
  return jsonb_build_object(
    'banks', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'code', b.code, 'bank_name_en', b.bank_name_en, 'bank_name_th', b.bank_name_th, 'account_no', b.account_no,
        'account_name', b.account_name, 'logo_url', b.logo_url, 'instructions_th', b.instructions_th, 'instructions_en', b.instructions_en) order by b.sort_order, b.code), '[]'::jsonb)
      from public.finance_bank_accounts b where b.active),
    'promptpay', exists (select 1 from public.finance_payment_accounts where is_default and active),
    'wallet', jsonb_build_object('balance', coalesce((select w.balance from public.finance_wallets w where w.customer_id = v_cust), 0),
      'min_deposit', (select min_deposit from public.finance_settings where id), 'max_deposit', (select max_deposit from public.finance_settings where id)));
end $$;

alter table public.finance_bank_accounts drop constraint if exists finance_bank_accounts_display_name_len;
alter table public.finance_bank_accounts drop constraint if exists finance_bank_accounts_description_len;
alter table public.finance_bank_accounts drop constraint if exists finance_bank_accounts_account_type_ok;
alter table public.finance_bank_accounts drop column if exists account_type;
alter table public.finance_bank_accounts drop column if exists description;
alter table public.finance_bank_accounts drop column if exists display_name;
alter table public.finance_bank_accounts drop column if exists show_to_customers;

notify pgrst, 'reload schema';
