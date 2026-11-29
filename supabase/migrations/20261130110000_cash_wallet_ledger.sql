-- Cash wallets get a balance: a cash ledger per wallet, built like the bank ledger (20261128160000_expense_bank_posting.sql).
--
-- What changes
--   * LEDGER. public.finance_cash_transactions is append-only (balance before / after, the expense it belongs to, the queue row, an
--     idempotency key); public.finance_cash_balances holds the running balance and can ONLY change through finance_cash_apply().
--     Movement types: OPENING (once per wallet), ADJUSTMENT (a cash count that differs, always with a reason), EXPENSE (a cash expense
--     posted from this wallet), EXPENSE_REVERSAL (the money back when that expense is reversed). The key 'CASHEXP:<claim id>' makes a
--     second deduction for the same expense impossible.
--   * EXPENSES. A cash expense may name the wallet it was paid from (expense_claims.cash_wallet_id; the new 14-argument expense_save).
--     When it is approved & posted, in the same transaction: the wallet balance goes down, and the journal's credit line is the
--     wallet's own ledger account (gl_account_code) instead of the general cash role. Reversing it puts the money back with a
--     reversal row. A cash expense without a wallet (old app builds, or no wallet chosen) posts exactly as before. Transfers / QR
--     still use the bank ledger; nothing about them changes.
--   * VISIBILITY: like bank balances, finance staff and the people who post expenses (finance_bank_can_view()); never customers.
--   * Opening balance and adjustments: finance 'manage' only, audited in finance_events. A cash count adjustment moves only the cash
--     ledger (like a bank adjustment): the accountant books the shortage / overage in the ledger if needed.
--
-- Rollback: supabase/rollbacks/20261130110000_cash_wallet_ledger_down.sql (refuses once a cash movement exists).

-- ================================================================================================= 1. the cash ledger
create sequence if not exists public.finance_cash_txn_seq;
create table if not exists public.finance_cash_transactions (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  txn_no text not null unique,
  cash_wallet_id uuid not null references public.finance_cash_wallets (id) on delete restrict,
  txn_type text not null check (txn_type in ('OPENING', 'EXPENSE', 'EXPENSE_REVERSAL', 'ADJUSTMENT')),
  direction text not null check (direction in ('in', 'out')),
  amount numeric(14, 2) not null check (amount > 0),
  balance_before numeric(14, 2) not null,
  balance_after numeric(14, 2) not null,
  value_date date not null,
  ref_type text check (ref_type is null or ref_type in ('expense', 'manual')),
  ref_id uuid, ref_no text,
  gl_queue_id uuid references public.finance_gl_queue (id) on delete restrict,
  reversal_of uuid unique references public.finance_cash_transactions (id) on delete restrict,
  idempotency_key text not null unique check (length(idempotency_key) between 8 and 120),
  note text check (note is null or length(note) <= 500),
  created_by uuid default auth.uid(), created_by_name text,
  created_at timestamptz not null default now(),
  check ((direction = 'in' and balance_after = balance_before + amount) or (direction = 'out' and balance_after = balance_before - amount)),
  check (txn_type <> 'EXPENSE' or (direction = 'out' and ref_type = 'expense' and ref_id is not null)),
  check (txn_type <> 'EXPENSE_REVERSAL' or (direction = 'in' and reversal_of is not null)),
  check (txn_type <> 'OPENING' or direction = 'in')
);
create index if not exists finance_cash_txn_wallet_idx on public.finance_cash_transactions (cash_wallet_id, seq desc);
create index if not exists finance_cash_txn_ref_idx on public.finance_cash_transactions (ref_type, ref_id);
create unique index if not exists finance_cash_txn_one_opening on public.finance_cash_transactions (cash_wallet_id) where txn_type = 'OPENING';

create table if not exists public.finance_cash_balances (
  cash_wallet_id uuid primary key references public.finance_cash_wallets (id) on delete restrict,
  balance numeric(14, 2) not null default 0,
  last_txn_id uuid references public.finance_cash_transactions (id) on delete restrict,
  updated_at timestamptz not null default now()
);
insert into public.finance_cash_balances (cash_wallet_id) select id from public.finance_cash_wallets on conflict do nothing;

create or replace function public.finance_cash_txn_immutable()
returns trigger language plpgsql as $$ begin raise exception 'Cash movements are never changed or deleted: correct them with a reversal or an adjustment'; end $$;
drop trigger if exists finance_cash_txn_no_change on public.finance_cash_transactions;
create trigger finance_cash_txn_no_change before update or delete on public.finance_cash_transactions for each row execute function public.finance_cash_txn_immutable();

create or replace function public.finance_cash_balance_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'A cash balance is never deleted'; end if;
  if new.cash_wallet_id is distinct from old.cash_wallet_id then raise exception 'A cash balance cannot move to another wallet'; end if;
  if (new.balance, new.last_txn_id) is distinct from (old.balance, old.last_txn_id) and coalesce(current_setting('finance.cash_write', true), '') <> '1' then
    raise exception 'A cash balance can only change through a cash movement'; end if;
  return new;
end $$;
drop trigger if exists finance_cash_balances_guard on public.finance_cash_balances;
create trigger finance_cash_balances_guard before update or delete on public.finance_cash_balances for each row execute function public.finance_cash_balance_guard();

-- a new wallet starts with a zero balance row
create or replace function public.finance_cash_wallet_balance_row()
returns trigger language plpgsql security definer set search_path = public as $$
begin insert into public.finance_cash_balances (cash_wallet_id) values (new.id) on conflict do nothing; return new; end $$;
drop trigger if exists finance_cash_wallet_balance_row on public.finance_cash_wallets;
create trigger finance_cash_wallet_balance_row after insert on public.finance_cash_wallets for each row execute function public.finance_cash_wallet_balance_row();

-- the ONLY writer of a cash balance: lock the balance row, append the movement, move the balance. Idempotent per key.
create or replace function public.finance_cash_apply(p_wallet uuid, p_type text, p_dir text, p_amount numeric, p_value_date date, p_ref_type text, p_ref_id uuid, p_ref_no text,
  p_key text, p_reversal_of uuid default null, p_gl_queue uuid default null, p_note text default null)
returns public.finance_cash_transactions language plpgsql security definer set search_path = public as $$
declare t public.finance_cash_transactions; v_amt numeric := round(p_amount, 2); v_bal numeric;
begin
  if v_amt is null or v_amt <= 0 then raise exception 'The cash amount must be greater than zero'; end if;
  if not exists (select 1 from public.finance_cash_wallets where id = p_wallet) then raise exception 'Cash wallet not found'; end if;
  insert into public.finance_cash_balances (cash_wallet_id) values (p_wallet) on conflict do nothing;
  select balance into v_bal from public.finance_cash_balances where cash_wallet_id = p_wallet for update;
  select * into t from public.finance_cash_transactions where idempotency_key = p_key;
  if found then
    if t.cash_wallet_id <> p_wallet or t.amount <> v_amt or t.direction <> p_dir then raise exception 'CASH_IDEMPOTENCY_CONFLICT: % was already used for a different movement', p_key; end if;
    return t;
  end if;
  insert into public.finance_cash_transactions (txn_no, cash_wallet_id, txn_type, direction, amount, balance_before, balance_after, value_date, ref_type, ref_id, ref_no,
      gl_queue_id, reversal_of, idempotency_key, note, created_by_name)
    values ('CTX-' || to_char(now() at time zone 'Asia/Bangkok', 'YYYY') || '-' || lpad(nextval('public.finance_cash_txn_seq')::text, 6, '0'), p_wallet, p_type, p_dir, v_amt, v_bal,
      case p_dir when 'in' then v_bal + v_amt else v_bal - v_amt end, coalesce(p_value_date, (now() at time zone 'Asia/Bangkok')::date), p_ref_type, p_ref_id, p_ref_no,
      p_gl_queue, p_reversal_of, p_key, nullif(left(btrim(coalesce(p_note, '')), 500), ''), public.expense_actor_name())
    returning * into t;
  perform set_config('finance.cash_write', '1', true);
  update public.finance_cash_balances set balance = t.balance_after, last_txn_id = t.id, updated_at = now() where cash_wallet_id = p_wallet;
  perform set_config('finance.cash_write', '', true);
  return t;
end $$;

alter table public.finance_cash_transactions enable row level security;
alter table public.finance_cash_balances enable row level security;
drop policy if exists "cash transactions: finance or posters" on public.finance_cash_transactions;
create policy "cash transactions: finance or posters" on public.finance_cash_transactions for select to authenticated using (public.finance_bank_can_view());
drop policy if exists "cash balances: finance or posters" on public.finance_cash_balances;
create policy "cash balances: finance or posters" on public.finance_cash_balances for select to authenticated using (public.finance_bank_can_view());
revoke all on public.finance_cash_transactions, public.finance_cash_balances from public, anon;
revoke insert, update, delete, truncate, references, trigger on public.finance_cash_transactions, public.finance_cash_balances from authenticated;
grant select on public.finance_cash_transactions, public.finance_cash_balances to authenticated;
revoke all on sequence public.finance_cash_txn_seq from public, anon, authenticated;

-- ================================================================================================= 2. reading the cash books
-- wallets with their balance, and whether the balance equals the sum of the ledger (finance staff / expense posters)
create or replace function public.finance_cash_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.finance_bank_can_view() then raise exception 'You are not allowed to see cash balances' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'code', w.code, 'name', w.name, 'gl_account_code', w.gl_account_code, 'active', w.active,
      'balance', coalesce(cb.balance, 0), 'updated_at', cb.updated_at,
      'has_opening', exists (select 1 from public.finance_cash_transactions t where t.cash_wallet_id = w.id and t.txn_type = 'OPENING'),
      'txns', (select count(*) from public.finance_cash_transactions t where t.cash_wallet_id = w.id),
      'expense_out', coalesce((select sum(t.amount) from public.finance_cash_transactions t where t.cash_wallet_id = w.id and t.txn_type = 'EXPENSE'), 0),
      'ledger', coalesce((select sum(case t.direction when 'in' then t.amount else -t.amount end) from public.finance_cash_transactions t where t.cash_wallet_id = w.id), 0))
    order by w.sort_order, w.code) from public.finance_cash_wallets w left join public.finance_cash_balances cb on cb.cash_wallet_id = w.id), '[]'::jsonb);
end $$;

-- one wallet's movements, newest first, each with the expense it belongs to and whether it was reversed
create or replace function public.finance_cash_ledger(p_wallet uuid, p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.finance_bank_can_view() then raise exception 'You are not allowed to see cash movements' using errcode = '42501'; end if;
  return jsonb_build_object(
    'balance', (select balance from public.finance_cash_balances where cash_wallet_id = p_wallet),
    'total', (select count(*) from public.finance_cash_transactions where cash_wallet_id = p_wallet),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'txn_no', t.txn_no, 'txn_type', t.txn_type, 'direction', t.direction, 'amount', t.amount,
        'balance_before', t.balance_before, 'balance_after', t.balance_after, 'value_date', t.value_date, 'created_at', t.created_at, 'created_by_name', t.created_by_name,
        'note', t.note, 'ref_type', t.ref_type, 'ref_id', t.ref_id, 'ref_no', t.ref_no,
        'expense', (select jsonb_build_object('id', c.id, 'expense_no', c.expense_no, 'description', c.description, 'status', c.status, 'expense_date', c.expense_date)
                      from public.expense_claims c where t.ref_type = 'expense' and c.id = t.ref_id),
        'reversal_of_no', (select o.txn_no from public.finance_cash_transactions o where o.id = t.reversal_of),
        'reversed_by_no', (select r.txn_no from public.finance_cash_transactions r where r.reversal_of = t.id)) order by t.seq desc)
      from (select * from public.finance_cash_transactions where cash_wallet_id = p_wallet order by seq desc
             limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) t), '[]'::jsonb));
end $$;

-- the cash the wallet held when its ledger starts (once per wallet; later corrections are adjustments)
create or replace function public.finance_cash_opening(p_wallet uuid, p_amount numeric, p_date date, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.finance_cash_transactions;
begin
  perform public.finance_require('manage', 'set a cash opening balance');
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the opening balance (greater than zero)'; end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Bangkok')::date then raise exception 'The opening date cannot be in the future'; end if;
  if exists (select 1 from public.finance_cash_transactions where cash_wallet_id = p_wallet and txn_type = 'OPENING') then raise exception 'CASH_HAS_OPENING: This wallet already has an opening balance: correct it with an adjustment'; end if;
  t := public.finance_cash_apply(p_wallet, 'OPENING', 'in', p_amount, p_date, 'manual', null, null, 'CASHOPEN:' || p_wallet::text, null, null, coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Opening balance'));
  perform public.finance_log('cash_wallet', p_wallet, 'cash.opening', jsonb_build_object('txn_no', t.txn_no, 'amount', t.amount, 'date', p_date));
  return to_jsonb(t);
end $$;

-- a cash count that differs from the book: money in or out that has no document here, always with a reason
create or replace function public.finance_cash_adjust(p_wallet uuid, p_direction text, p_amount numeric, p_reason text, p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.finance_cash_transactions; v_again boolean;
begin
  perform public.finance_require('manage', 'adjust a cash balance');
  if p_direction not in ('in', 'out') then raise exception 'Choose money in or money out'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount greater than zero'; end if;
  if coalesce(length(btrim(p_reason)), 0) < 10 then raise exception 'REASON_TOO_SHORT'; end if;
  if coalesce(length(p_key), 0) not between 8 and 100 then raise exception 'A request key is required'; end if;
  v_again := exists (select 1 from public.finance_cash_transactions where idempotency_key = 'CASHADJ:' || p_key);   -- a retry of the same request: same answer, no second log line
  t := public.finance_cash_apply(p_wallet, 'ADJUSTMENT', p_direction, p_amount, null, 'manual', null, null, 'CASHADJ:' || p_key, null, null, p_reason);
  if not v_again then perform public.finance_log('cash_wallet', p_wallet, 'cash.adjust', jsonb_build_object('txn_no', t.txn_no, 'direction', p_direction, 'amount', t.amount, 'reason', btrim(p_reason))); end if;
  return to_jsonb(t);
end $$;

-- ================================================================================================= 3. expenses paid from a cash wallet
alter table public.expense_claims add column if not exists cash_wallet_id uuid references public.finance_cash_wallets (id) on delete restrict;
alter table public.expense_claims add column if not exists cash_txn_id uuid references public.finance_cash_transactions (id) on delete restrict;

-- active wallets for the expense screen (code and name only, no balance)
create or replace function public.expense_cash_options()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.expense_require('create', 'record expenses');
  return coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'code', w.code, 'name', w.name) order by w.sort_order, w.code)
    from public.finance_cash_wallets w where w.active), '[]'::jsonb);
end $$;

-- the current app: product, bank account (transfer / QR) and cash wallet (cash). The 13- and 11-argument versions stay for older builds
-- (a claim saved by them keeps the wallet it had while it stays a cash expense).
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

create or replace function public.expense_post_problem(cl public.expense_claims)
returns text language plpgsql stable security definer set search_path = public as $$
declare cat public.expense_categories;
begin
  if cl.status = 'posted' then return 'EXP_ALREADY_POSTED: This expense is already posted'; end if;
  if cl.status = 'cancelled' then return 'EXP_CANCELLED: This expense was cancelled'; end if;
  if cl.status = 'rejected' then return 'EXP_SENT_BACK: This expense was sent back to the employee to fix'; end if;
  if cl.status not in ('draft', 'submitted', 'approved') then return 'EXP_STATUS: This expense cannot be posted (' || cl.status || ')'; end if;
  if cl.expense_date > (now() at time zone 'Asia/Bangkok')::date then return 'EXP_FUTURE_DATE: The expense date is in the future'; end if;
  if not (cl.amount_paid > 0) or cl.vat_amount < 0 or cl.vat_amount >= cl.amount_paid or cl.wht_amount > cl.amount_paid - cl.vat_amount then return 'EXP_BAD_AMOUNT: The amounts are not consistent'; end if;
  select * into cat from public.expense_categories where id = cl.category_id;
  if coalesce(cl.account_override, cat.posting_role, cat.account_code) is null then return 'EXP_NOT_MAPPED: The category “' || cat.name_en || '” has no account yet (Settings → Categories)'; end if;
  if cl.payment_method in ('bank_transfer', 'qr') then
    if cl.bank_account_id is null then return 'EXP_BANK_REQUIRED: Choose the bank account the money was paid from'; end if;
    if not exists (select 1 from public.finance_bank_accounts where id = cl.bank_account_id and active) then return 'EXP_BANK_INACTIVE: The bank account is no longer active'; end if;
  end if;
  if cl.payment_method = 'cash' and cl.cash_wallet_id is not null and not exists (select 1 from public.finance_cash_wallets where id = cl.cash_wallet_id and active) then
    return 'EXP_CASH_INACTIVE: The cash wallet is no longer active'; end if;
  return null;
end $$;

-- What the confirmation shows before anything is done: as before, plus the cash wallets that will be charged.
create or replace function public.expense_post_preview(p_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.expense_require('approve_post', 'approve and post expenses to accounting');
  if p_ids is null or cardinality(p_ids) > 500 then raise exception 'At most 500 expenses at a time'; end if;
  return (with x as (
      select c.id, c.expense_no, c.description, c.expense_date, c.amount_paid, c.wht_amount, c.payment_method, c.bank_account_id, c.cash_wallet_id, c.status, c.created_by_name,
             public.expense_post_problem(c) problem, b.code bank_code, b.bank_name_th, b.bank_name_en, right(b.account_no, 4) bank_last4, w.code cash_code, w.name cash_name
        from public.expense_claims c left join public.finance_bank_accounts b on b.id = c.bank_account_id left join public.finance_cash_wallets w on w.id = c.cash_wallet_id
       where c.id = any(p_ids))
    select jsonb_build_object(
      'items', coalesce((select jsonb_agg(to_jsonb(x) order by x.expense_date, x.id) from x), '[]'::jsonb),
      'missing', (select count(*) from unnest(p_ids) i where not exists (select 1 from x where x.id = i)),
      'ok_count', (select count(*) from x where problem is null),
      'ok_total', (select coalesce(sum(amount_paid), 0) from x where problem is null),
      'by_method', coalesce((select jsonb_agg(jsonb_build_object('method', payment_method, 'n', n, 'amount', amt)) from (select payment_method, count(*) n, sum(amount_paid) amt from x where problem is null group by 1) m), '[]'::jsonb),
      'by_bank', coalesce((select jsonb_agg(jsonb_build_object('bank_account_id', bank_account_id, 'code', bank_code, 'bank_name_th', bank_name_th, 'bank_name_en', bank_name_en, 'last4', bank_last4, 'n', n, 'out', amt,
                     'balance', case when public.finance_bank_can_view() then (select balance from public.finance_bank_balances bb where bb.bank_account_id = q.bank_account_id) end))
                   from (select bank_account_id, bank_code, bank_name_th, bank_name_en, bank_last4, count(*) n, sum(amount_paid - wht_amount) amt from x
                          where problem is null and bank_account_id is not null and payment_method in ('bank_transfer', 'qr') group by 1, 2, 3, 4, 5) q), '[]'::jsonb),
      'by_cash', coalesce((select jsonb_agg(jsonb_build_object('cash_wallet_id', cash_wallet_id, 'code', cash_code, 'name', cash_name, 'n', n, 'out', amt,
                     'balance', case when public.finance_bank_can_view() then (select balance from public.finance_cash_balances cb where cb.cash_wallet_id = q.cash_wallet_id) end))
                   from (select cash_wallet_id, cash_code, cash_name, count(*) n, sum(amount_paid - wht_amount) amt from x
                          where problem is null and cash_wallet_id is not null and payment_method = 'cash' group by 1, 2, 3) q), '[]'::jsonb)));
end $$;

-- Post ONE claim: as before; a cash expense with a wallet also moves that wallet and credits the wallet's own ledger account.
create or replace function public.expense_post_one(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); cl public.expense_claims; cat public.expense_categories; st public.expense_settings; bt public.finance_bank_transactions; ct public.finance_cash_transactions;
  w public.finance_cash_wallets;
  v_prob text; v_paid numeric; v_vat numeric; v_wht numeric; v_creditable boolean; v_target text; v_plan jsonb; v_pay jsonb; v_q uuid; v_no text; v_n integer; v_from text;
  v_year integer := extract(year from (now() at time zone 'Asia/Bangkok'))::integer;
begin
  select * into cl from public.expense_claims where id = p_id for update;
  if not found then raise exception 'EXP_NOT_FOUND: Expense not found'; end if;
  if cl.status = 'posted' then return jsonb_build_object('id', cl.id, 'result', 'already_posted', 'expense_no', cl.expense_no, 'amount', cl.amount_paid); end if;
  v_prob := public.expense_post_problem(cl);
  if v_prob is not null then raise exception using message = v_prob; end if;
  select * into cat from public.expense_categories where id = cl.category_id;
  select * into st from public.expense_settings where id = 1;
  if cl.payment_method = 'cash' and cl.cash_wallet_id is not null then select * into w from public.finance_cash_wallets where id = cl.cash_wallet_id; end if;
  v_paid := cl.amount_paid; v_vat := cl.vat_amount; v_wht := cl.wht_amount; v_from := cl.status;
  v_creditable := v_vat > 0 and cl.tax_type in ('vat_included', 'vat_excluded');
  v_target := coalesce(cl.account_override, cat.posting_role, cat.account_code);

  v_no := cl.expense_no;
  if v_no is null then
    insert into public.expense_counters (year, last_seq) values (v_year, 1) on conflict (year) do update set last_seq = public.expense_counters.last_seq + 1 returning last_seq into v_n;
    v_no := 'EXP-' || v_year || '-' || lpad(v_n::text, 6, '0');
  end if;

  -- Dr expense/stock (+ input VAT) / Cr the wallet's account, cash or that bank (+ withholding tax payable)
  v_plan := jsonb_build_array(jsonb_build_object('side', 'dr', 'role', v_target, 'amount', case when v_creditable then v_paid - v_vat else v_paid end));
  if v_creditable then v_plan := v_plan || jsonb_build_array(jsonb_build_object('side', 'dr', 'role', 'input_vat', 'amount', v_vat)); end if;
  v_pay := jsonb_build_object('side', 'cr', 'role', case when w.id is not null then w.gl_account_code when cl.paid_from = 'cash' then 'cash' else 'bank' end, 'amount', v_paid - v_wht);
  if cl.paid_from = 'bank' and cl.bank_account_id is not null then v_pay := v_pay || jsonb_build_object('bank_account_id', cl.bank_account_id); end if;
  if w.id is not null then v_pay := v_pay || jsonb_build_object('cash_wallet_id', w.id); end if;
  v_plan := v_plan || jsonb_build_array(v_pay);
  if v_wht > 0 then v_plan := v_plan || jsonb_build_array(jsonb_build_object('side', 'cr', 'role', st.wht_account_code, 'amount', v_wht)); end if;

  insert into public.finance_gl_queue (event_type, ref_type, ref_id, ref_no, event_date, amount, plan, detail)
    values ('EXPENSE_PAYMENT', 'expense', cl.id, v_no, (cl.expense_date + time '12:00') at time zone 'Asia/Bangkok', v_paid, v_plan,
      jsonb_build_object('expense_no', v_no, 'description', cl.description, 'vendor', cl.vendor, 'vendor_tax_id', cl.vendor_tax_id, 'category_code', cat.code,
        'category_name_en', cat.name_en, 'category_name_th', cat.name_th, 'treatment', cl.treatment, 'tax_type', cl.tax_type, 'vat', case when v_creditable then v_vat else 0 end,
        'wht', v_wht, 'paid_from', cl.paid_from, 'payment_method', cl.payment_method, 'expense_date', cl.expense_date, 'branch_id', cl.branch_id, 'sku_code', cl.sku_code,
        'debit_account', v_target, 'claim_id', cl.id, 'cash_wallet_code', w.code))
    returning id into v_q;

  if cl.bank_account_id is not null and cl.payment_method in ('bank_transfer', 'qr') then
    bt := public.finance_bank_apply(cl.bank_account_id, 'EXPENSE', 'out', v_paid - v_wht, cl.expense_date, 'expense', cl.id, v_no, 'EXPENSE:' || cl.id::text, null, v_q, left(cl.description, 200));
  end if;
  if w.id is not null then
    ct := public.finance_cash_apply(w.id, 'EXPENSE', 'out', v_paid - v_wht, cl.expense_date, 'expense', cl.id, v_no, 'CASHEXP:' || cl.id::text, null, v_q, left(cl.description, 200));
  end if;

  update public.expense_claims set status = 'posted', expense_no = v_no, posted_by = me, posted_at = now(), posting_date = cl.expense_date, posted_ref = 'EXPCLAIM:' || cl.id::text,
      gl_queue_id = v_q, bank_txn_id = bt.id, cash_txn_id = ct.id, approved_by = coalesce(approved_by, me), approved_at = coalesce(approved_at, now())
    where id = cl.id returning * into cl;
  perform public.expense_log('expense', cl.id::text, cl.id, 'posted', v_from, 'posted', null,
    jsonb_build_object('via', 'accounting_approval', 'gl_queue_id', v_q, 'bank_txn_no', bt.txn_no, 'bank_account_id', cl.bank_account_id, 'bank_out', bt.amount,
      'balance_after', bt.balance_after, 'cash_txn_no', ct.txn_no, 'cash_wallet_id', cl.cash_wallet_id, 'cash_out', ct.amount, 'cash_balance_after', ct.balance_after,
      'amount', v_paid, 'self_posted', cl.created_by = me));
  return jsonb_build_object('id', cl.id, 'result', 'posted', 'expense_no', v_no, 'amount', v_paid, 'description', cl.description,
    'bank_txn_no', bt.txn_no, 'bank_out', bt.amount, 'bank_balance_after', case when public.finance_bank_can_view() then bt.balance_after end,
    'cash_txn_no', ct.txn_no, 'cash_out', ct.amount, 'cash_balance_after', case when public.finance_bank_can_view() then ct.balance_after end);
end $$;

create or replace function public.expense_reverse(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cl public.expense_claims; q public.finance_gl_queue; ot public.finance_bank_transactions; bt public.finance_bank_transactions;
  oc public.finance_cash_transactions; ct public.finance_cash_transactions; v_rq uuid; v_plan jsonb; v_voided boolean := false;
begin
  perform public.expense_require('post', 'reverse posted expenses');
  if coalesce(length(btrim(p_reason)), 0) < 5 then raise exception 'A reason is required (at least 5 characters)'; end if;
  select * into cl from public.expense_claims where id = p_id for update;
  if not found then raise exception 'Expense not found'; end if;
  if cl.status = 'cancelled' and cl.posted_ref is not null then raise exception 'EXP_ALREADY_REVERSED: This expense was already reversed'; end if;
  if cl.status <> 'posted' then raise exception 'Only posted expenses can be reversed (this one is %)', cl.status; end if;
  if cl.gl_queue_id is null then raise exception 'EXP_LEDGER_DEVICE: This expense was posted on the accounting device: reverse it there'; end if;

  select * into q from public.finance_gl_queue where id = cl.gl_queue_id for update;
  if q.status = 'posted' then
    select jsonb_agg(l || jsonb_build_object('side', case l ->> 'side' when 'dr' then 'cr' else 'dr' end)) into v_plan from jsonb_array_elements(q.plan) l;
    insert into public.finance_gl_queue (event_type, ref_type, ref_id, ref_no, amount, plan, depends_on, detail)
      values ('EXPENSE_REVERSAL', 'expense', cl.id, cl.expense_no, q.amount, v_plan, q.id,
        coalesce(q.detail, '{}'::jsonb) || jsonb_build_object('reason', btrim(p_reason), 'reverses_queue_id', q.id, 'reverses_journal_no', q.journal_no))
      returning id into v_rq;
  elsif q.status = 'pending' then
    update public.finance_gl_queue set status = 'void', void_reason = left('Expense reversed before it reached the ledger: ' || btrim(p_reason), 500) where id = q.id;
    v_voided := true;
  end if;

  if cl.bank_txn_id is not null then
    select * into ot from public.finance_bank_transactions where id = cl.bank_txn_id;
    bt := public.finance_bank_apply(ot.bank_account_id, 'EXPENSE_REVERSAL', 'in', ot.amount, null, 'expense', cl.id, cl.expense_no, 'EXPENSE_REV:' || cl.id::text, ot.id, v_rq,
      left('Reversal of ' || ot.txn_no || ': ' || btrim(p_reason), 500));
  end if;
  if cl.cash_txn_id is not null then
    select * into oc from public.finance_cash_transactions where id = cl.cash_txn_id;
    ct := public.finance_cash_apply(oc.cash_wallet_id, 'EXPENSE_REVERSAL', 'in', oc.amount, null, 'expense', cl.id, cl.expense_no, 'CASHEXP_REV:' || cl.id::text, oc.id, v_rq,
      left('Reversal of ' || oc.txn_no || ': ' || btrim(p_reason), 500));
  end if;

  update public.expense_claims set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = btrim(p_reason) where id = p_id returning * into cl;
  perform public.expense_log('expense', cl.id::text, cl.id, 'reversed', 'posted', 'cancelled', p_reason,
    jsonb_build_object('gl_voided', v_voided, 'reversal_queue_id', v_rq, 'bank_txn_no', bt.txn_no, 'bank_back', bt.amount, 'balance_after', bt.balance_after,
      'cash_txn_no', ct.txn_no, 'cash_back', ct.amount, 'cash_balance_after', ct.balance_after));
  return jsonb_build_object('id', cl.id, 'status', cl.status, 'gl_voided', v_voided, 'reversal_queue_id', v_rq, 'bank_txn_no', bt.txn_no, 'bank_back', bt.amount,
    'cash_txn_no', ct.txn_no, 'cash_back', ct.amount);
end $$;

-- ================================================================================================= 4. grants
do $$ declare f text; begin
  foreach f in array array['finance_cash_apply(uuid, text, text, numeric, date, text, uuid, text, text, uuid, uuid, text)', 'finance_cash_wallet_balance_row()', 'finance_cash_balance_guard()',
                           'finance_cash_txn_immutable()', 'expense_post_problem(public.expense_claims)', 'expense_post_one(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['finance_cash_overview()', 'finance_cash_ledger(uuid, integer, integer)', 'finance_cash_opening(uuid, numeric, date, text)',
                           'finance_cash_adjust(uuid, text, numeric, text, text)', 'expense_cash_options()',
                           'expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid)', 'expense_post_preview(uuid[])', 'expense_reverse(uuid, text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
