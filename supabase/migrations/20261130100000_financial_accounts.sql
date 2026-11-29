-- Financial accounts: one place for the shop's bank accounts, its QR payment methods and any number of cash wallets, each linked
-- to an account of the chart of accounts, with a per-account switch for what customers see.
--
-- What changes
--   * BANK ACCOUNTS stay in public.finance_bank_accounts (same ids, so every slip, receipt, deposit, expense and bank movement keeps
--     pointing where it pointed). New columns: show_to_customers (independent of active), display_name, description, account_type.
--     Existing rows get show_to_customers = active, so customers see exactly what they saw before. A new account starts hidden.
--   * CUSTOMERS see a bank account only when it is active AND show_to_customers: finance_payment_methods() (checkout, wallet top-up)
--     and the table's read policy. Hiding an account changes no order, payment, slip or journal: it only stops offering it.
--   * CASH WALLETS live in the new public.finance_cash_wallets, as many as the owner creates. Each one must name its ledger account
--     (gl_account_code, the chart of accounts code). Cash wallets are internal: customers can never read them, and no customer
--     flow (checkout, top-up, slip check) uses them. They are a separate table on purpose: every existing bank flow reads
--     finance_bank_accounts and must never start offering a cash wallet as a place to transfer money to.
--   * QR PAYMENT METHODS stay in public.finance_payment_accounts, which already records the bank account that receives the money
--     (bank_account_id). No change there: a QR method is a way to pay INTO a bank account, never a second balance.
--   * SAVING goes through finance_bank_account_save(jsonb) and finance_cash_wallet_save(jsonb): finance 'manage' only, audited in
--     finance_events. The old finance_save_bank_account(...) stays for app builds already open on a device. An account that has
--     payments still cannot change its number, holder or code. Nothing is ever deleted: an account is switched off.
--   * Accounting: the chart of accounts lives in the accounting device's ledger (not in this database), so the database only checks
--     the code's shape; the app checks that the code exists, is a posting account and suits the account type before saving.
--
-- Rollback: supabase/rollbacks/20261130100000_financial_accounts_down.sql (refuses while a cash wallet exists, unless forced).

-- ================================================================================================= 1. bank accounts: new columns
alter table public.finance_bank_accounts add column if not exists show_to_customers boolean;
update public.finance_bank_accounts set show_to_customers = active where show_to_customers is null;   -- what customers see now stays the same
alter table public.finance_bank_accounts alter column show_to_customers set default false;
alter table public.finance_bank_accounts alter column show_to_customers set not null;
alter table public.finance_bank_accounts add column if not exists display_name text;
alter table public.finance_bank_accounts add column if not exists description text;
alter table public.finance_bank_accounts add column if not exists account_type text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'finance_bank_accounts_display_name_len') then
    alter table public.finance_bank_accounts add constraint finance_bank_accounts_display_name_len check (display_name is null or length(display_name) between 1 and 80);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'finance_bank_accounts_description_len') then
    alter table public.finance_bank_accounts add constraint finance_bank_accounts_description_len check (description is null or length(description) <= 300);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'finance_bank_accounts_account_type_ok') then
    alter table public.finance_bank_accounts add constraint finance_bank_accounts_account_type_ok check (account_type is null or account_type in ('savings', 'current', 'fixed', 'other'));
  end if;
end $$;

-- ================================================================================================= 2. what customers see
create or replace function public.finance_payment_methods()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_cust uuid;
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  v_cust := public.finance_my_customer();
  return jsonb_build_object(
    'banks', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'code', b.code, 'bank_name_en', b.bank_name_en, 'bank_name_th', b.bank_name_th, 'account_no', b.account_no,
        'account_name', b.account_name, 'logo_url', b.logo_url, 'instructions_th', b.instructions_th, 'instructions_en', b.instructions_en) order by b.sort_order, b.code), '[]'::jsonb)
      from public.finance_bank_accounts b where b.active and b.show_to_customers),
    'promptpay', exists (select 1 from public.finance_payment_accounts where is_default and active),
    'wallet', jsonb_build_object('balance', coalesce((select w.balance from public.finance_wallets w where w.customer_id = v_cust), 0),
      'min_deposit', (select min_deposit from public.finance_settings where id), 'max_deposit', (select max_deposit from public.finance_settings where id)));
end $$;

drop policy if exists "finance banks: active or staff" on public.finance_bank_accounts;
drop policy if exists "finance banks: shown or staff" on public.finance_bank_accounts;
create policy "finance banks: shown or staff" on public.finance_bank_accounts for select to authenticated using ((active and show_to_customers) or public.finance_can('view'));

-- ================================================================================================= 3. saving a bank account
create or replace function public.finance_bank_account_save(p jsonb)
returns public.finance_bank_accounts language plpgsql security definer set search_path = public as $$
declare v_old public.finance_bank_accounts; v_new public.finance_bank_accounts; v_used boolean; v_id uuid;
  v_code text; v_no text; v_holder text; v_gl text;
begin
  perform public.finance_require('manage', 'manage financial accounts');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  v_id := nullif(p ->> 'id', '')::uuid;
  v_code := upper(btrim(coalesce(p ->> 'code', '')));
  v_no := regexp_replace(coalesce(p ->> 'account_no', ''), '[^0-9]', '', 'g');
  v_holder := btrim(coalesce(p ->> 'account_name', ''));
  v_gl := nullif(btrim(coalesce(p ->> 'gl_account_code', '')), '');
  if v_code !~ '^[A-Z0-9_]{2,12}$' then raise exception 'FA_CODE: The code must be 2 to 12 letters, digits or _'; end if;
  if v_no !~ '^[0-9]{6,20}$' then raise exception 'FA_ACCOUNT_NO: The account number must be 6 to 20 digits'; end if;
  if v_holder = '' then raise exception 'FA_HOLDER: The account holder name is required'; end if;
  if coalesce(btrim(p ->> 'bank_name_th'), '') = '' or coalesce(btrim(p ->> 'bank_name_en'), '') = '' then raise exception 'FA_BANK: The bank name is required'; end if;
  if v_gl is null and v_id is null then raise exception 'FA_GL_REQUIRED: Choose the ledger account of this bank account'; end if;
  if v_gl is not null and v_gl !~ '^[0-9]{3,8}$' then raise exception 'FA_GL: The ledger account code must be 3 to 8 digits'; end if;
  if exists (select 1 from public.finance_bank_accounts where code = v_code and id is distinct from v_id) then raise exception 'FA_CODE_TAKEN: Another bank account already uses this code'; end if;
  if exists (select 1 from public.finance_bank_accounts where account_no = v_no and id is distinct from v_id) then raise exception 'FA_NO_TAKEN: This account number is already registered'; end if;
  if exists (select 1 from public.finance_cash_wallets where code = v_code) then raise exception 'FA_CODE_TAKEN: A cash wallet already uses this code'; end if;

  if v_id is null then
    insert into public.finance_bank_accounts (code, bank_name_en, bank_name_th, account_no, account_name, branch, logo_url, instructions_th, instructions_en, gl_account_code, sort_order, active,
                                              show_to_customers, display_name, description, account_type)
      values (v_code, btrim(p ->> 'bank_name_en'), btrim(p ->> 'bank_name_th'), v_no, v_holder, nullif(btrim(p ->> 'branch'), ''), nullif(btrim(p ->> 'logo_url'), ''),
              nullif(btrim(p ->> 'instructions_th'), ''), nullif(btrim(p ->> 'instructions_en'), ''), v_gl, coalesce((p ->> 'sort_order')::int, 100), coalesce((p ->> 'active')::boolean, true),
              coalesce((p ->> 'show_to_customers')::boolean, false), nullif(btrim(p ->> 'display_name'), ''), nullif(btrim(p ->> 'description'), ''), nullif(p ->> 'account_type', ''))
      returning * into v_new;
    insert into public.finance_bank_balances (bank_account_id) values (v_new.id) on conflict do nothing;
    perform public.finance_log('bank_account', v_new.id, 'bank.create', jsonb_build_object('code', v_new.code, 'account_no', v_new.account_no, 'gl', v_new.gl_account_code, 'shown', v_new.show_to_customers));
    return v_new;
  end if;

  select * into v_old from public.finance_bank_accounts where id = v_id for update;
  if not found then raise exception 'Bank account not found'; end if;
  v_used := exists (select 1 from public.finance_wallet_deposits where bank_account_id = v_id) or exists (select 1 from public.finance_payment_evidence where bank_account_id = v_id)
         or exists (select 1 from public.finance_receipts where bank_account_id = v_id) or exists (select 1 from public.finance_bank_transactions where bank_account_id = v_id)
         or exists (select 1 from public.expense_claims where bank_account_id = v_id);
  if v_used and (v_no <> v_old.account_no or v_holder <> v_old.account_name or v_code <> v_old.code) then
    raise exception 'FA_USED: Payments are recorded on this account: add a new account and switch this one off instead of changing its number, holder or code'; end if;
  update public.finance_bank_accounts set code = v_code, bank_name_en = btrim(p ->> 'bank_name_en'), bank_name_th = btrim(p ->> 'bank_name_th'), account_no = v_no, account_name = v_holder,
    branch = nullif(btrim(p ->> 'branch'), ''), logo_url = nullif(btrim(p ->> 'logo_url'), ''), instructions_th = nullif(btrim(p ->> 'instructions_th'), ''), instructions_en = nullif(btrim(p ->> 'instructions_en'), ''),
    gl_account_code = v_gl, sort_order = coalesce((p ->> 'sort_order')::int, sort_order), active = coalesce((p ->> 'active')::boolean, active),
    show_to_customers = coalesce((p ->> 'show_to_customers')::boolean, show_to_customers), display_name = nullif(btrim(p ->> 'display_name'), ''),
    description = nullif(btrim(p ->> 'description'), ''), account_type = nullif(p ->> 'account_type', ''), updated_at = now()
    where id = v_id returning * into v_new;
  perform public.finance_log('bank_account', v_id, 'bank.update', jsonb_build_object('code', v_new.code, 'active', v_new.active, 'shown', v_new.show_to_customers, 'gl', v_new.gl_account_code,
    'gl_before', v_old.gl_account_code, 'active_before', v_old.active, 'shown_before', v_old.show_to_customers));
  return v_new;
end $$;

-- the two switches and the order, without resending the whole account (row actions on the page)
create or replace function public.finance_bank_account_set(p_id uuid, p_active boolean default null, p_show boolean default null, p_sort_order integer default null)
returns public.finance_bank_accounts language plpgsql security definer set search_path = public as $$
declare v_old public.finance_bank_accounts; v_new public.finance_bank_accounts;
begin
  perform public.finance_require('manage', 'manage financial accounts');
  select * into v_old from public.finance_bank_accounts where id = p_id for update;
  if not found then raise exception 'Bank account not found'; end if;
  update public.finance_bank_accounts set active = coalesce(p_active, active), show_to_customers = coalesce(p_show, show_to_customers), sort_order = coalesce(p_sort_order, sort_order), updated_at = now()
    where id = p_id returning * into v_new;
  perform public.finance_log('bank_account', p_id, 'bank.set', jsonb_build_object('code', v_new.code, 'active', v_new.active, 'shown', v_new.show_to_customers, 'sort', v_new.sort_order,
    'active_before', v_old.active, 'shown_before', v_old.show_to_customers, 'sort_before', v_old.sort_order));
  return v_new;
end $$;

-- ================================================================================================= 4. cash wallets
create table if not exists public.finance_cash_wallets (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9_]{2,12}$'),
  name text not null check (length(btrim(name)) between 1 and 80),
  description text check (description is null or length(description) <= 300),
  gl_account_code text not null check (gl_account_code ~ '^[0-9]{3,8}$'),   -- the chart of accounts code of this wallet (required)
  sort_order integer not null default 100,
  active boolean not null default true,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz not null default now()
);
create unique index if not exists finance_cash_wallets_name on public.finance_cash_wallets (lower(btrim(name)));

alter table public.finance_cash_wallets enable row level security;
drop policy if exists "finance cash wallets: staff" on public.finance_cash_wallets;
create policy "finance cash wallets: staff" on public.finance_cash_wallets for select to authenticated using (public.finance_can('view'));
revoke all on public.finance_cash_wallets from anon;
revoke insert, update, delete, truncate on public.finance_cash_wallets from authenticated;
grant select on public.finance_cash_wallets to authenticated;

create or replace function public.finance_cash_wallet_save(p jsonb)
returns public.finance_cash_wallets language plpgsql security definer set search_path = public as $$
declare v_old public.finance_cash_wallets; v_new public.finance_cash_wallets; v_id uuid; v_code text; v_name text; v_gl text;
begin
  perform public.finance_require('manage', 'manage financial accounts');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  v_id := nullif(p ->> 'id', '')::uuid;
  v_code := upper(btrim(coalesce(p ->> 'code', '')));
  v_name := btrim(coalesce(p ->> 'name', ''));
  v_gl := nullif(btrim(coalesce(p ->> 'gl_account_code', '')), '');
  if v_code !~ '^[A-Z0-9_]{2,12}$' then raise exception 'FA_CODE: The code must be 2 to 12 letters, digits or _'; end if;
  if v_name = '' or length(v_name) > 80 then raise exception 'FA_NAME: The wallet name is required (at most 80 characters)'; end if;
  if v_gl is null then raise exception 'FA_GL_REQUIRED: Choose the ledger account of this cash wallet'; end if;
  if v_gl !~ '^[0-9]{3,8}$' then raise exception 'FA_GL: The ledger account code must be 3 to 8 digits'; end if;
  if exists (select 1 from public.finance_cash_wallets where code = v_code and id is distinct from v_id) or exists (select 1 from public.finance_bank_accounts where code = v_code) then
    raise exception 'FA_CODE_TAKEN: Another account already uses this code'; end if;
  if exists (select 1 from public.finance_cash_wallets where lower(btrim(name)) = lower(v_name) and id is distinct from v_id) then raise exception 'FA_NAME_TAKEN: Another cash wallet already has this name'; end if;
  if v_id is null then
    insert into public.finance_cash_wallets (code, name, description, gl_account_code, sort_order, active)
      values (v_code, v_name, nullif(btrim(p ->> 'description'), ''), v_gl, coalesce((p ->> 'sort_order')::int, 100), coalesce((p ->> 'active')::boolean, true))
      returning * into v_new;
    perform public.finance_log('cash_wallet', v_new.id, 'cash.create', jsonb_build_object('code', v_new.code, 'name', v_new.name, 'gl', v_new.gl_account_code));
    return v_new;
  end if;
  select * into v_old from public.finance_cash_wallets where id = v_id for update;
  if not found then raise exception 'Cash wallet not found'; end if;
  update public.finance_cash_wallets set code = v_code, name = v_name, description = nullif(btrim(p ->> 'description'), ''), gl_account_code = v_gl,
    sort_order = coalesce((p ->> 'sort_order')::int, sort_order), active = coalesce((p ->> 'active')::boolean, active), updated_by = auth.uid(), updated_at = now()
    where id = v_id returning * into v_new;
  perform public.finance_log('cash_wallet', v_id, 'cash.update', jsonb_build_object('code', v_new.code, 'name', v_new.name, 'active', v_new.active, 'gl', v_new.gl_account_code,
    'gl_before', v_old.gl_account_code, 'active_before', v_old.active));
  return v_new;
end $$;

create or replace function public.finance_cash_wallet_set(p_id uuid, p_active boolean default null, p_sort_order integer default null)
returns public.finance_cash_wallets language plpgsql security definer set search_path = public as $$
declare v_old public.finance_cash_wallets; v_new public.finance_cash_wallets;
begin
  perform public.finance_require('manage', 'manage financial accounts');
  select * into v_old from public.finance_cash_wallets where id = p_id for update;
  if not found then raise exception 'Cash wallet not found'; end if;
  update public.finance_cash_wallets set active = coalesce(p_active, active), sort_order = coalesce(p_sort_order, sort_order), updated_by = auth.uid(), updated_at = now()
    where id = p_id returning * into v_new;
  perform public.finance_log('cash_wallet', p_id, 'cash.set', jsonb_build_object('code', v_new.code, 'active', v_new.active, 'sort', v_new.sort_order, 'active_before', v_old.active, 'sort_before', v_old.sort_order));
  return v_new;
end $$;

-- ================================================================================================= 5. grants
do $$ declare f text; begin
  foreach f in array array['finance_bank_account_save(jsonb)', 'finance_bank_account_set(uuid, boolean, boolean, integer)', 'finance_cash_wallet_save(jsonb)', 'finance_cash_wallet_set(uuid, boolean, integer)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
