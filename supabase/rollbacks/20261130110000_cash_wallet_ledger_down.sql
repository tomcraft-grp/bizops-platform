-- Rollback of 20261130110000_cash_wallet_ledger.sql.
-- Refuses once a cash movement exists (the cash ledger is the record of money; it is never thrown away) or an expense names a wallet,
-- unless run with: set local finance.force_down = '1' (then the cash ledger is LOST: export it first).
-- The expense functions go back to their 20261128160000 versions (copied below unchanged): a cash expense then posts to the cash role again.
do $$
declare n int; m int;
begin
  select count(*) into n from public.finance_cash_transactions;
  select count(*) into m from public.expense_claims where cash_wallet_id is not null;
  if (n > 0 or m > 0) and coalesce(current_setting('finance.force_down', true), '') <> '1' then
    raise exception 'ROLLBACK REFUSED: % cash movement(s), % expense(s) naming a wallet. Export them, then run with set local finance.force_down = ''1''', n, m;
  end if;
end $$;

drop function if exists public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid);
drop function if exists public.expense_cash_options();
drop function if exists public.finance_cash_adjust(uuid, text, numeric, text, text);
drop function if exists public.finance_cash_opening(uuid, numeric, date, text);
drop function if exists public.finance_cash_ledger(uuid, integer, integer);
drop function if exists public.finance_cash_overview();

-- ---------------------------------------------------------------- the expense functions as they were (20261128160000_expense_bank_posting.sql, unchanged)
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
  return null;
end $$;

-- What the confirmation shows before anything is done: each chosen expense with its problem (if any), and the totals.
create or replace function public.expense_post_preview(p_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.expense_require('approve_post', 'approve and post expenses to accounting');
  if p_ids is null or cardinality(p_ids) > 500 then raise exception 'At most 500 expenses at a time'; end if;
  return (with x as (
      select c.id, c.expense_no, c.description, c.expense_date, c.amount_paid, c.wht_amount, c.payment_method, c.bank_account_id, c.status, c.created_by_name,
             public.expense_post_problem(c) problem, b.code bank_code, b.bank_name_th, b.bank_name_en, right(b.account_no, 4) bank_last4
        from public.expense_claims c left join public.finance_bank_accounts b on b.id = c.bank_account_id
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
                          where problem is null and bank_account_id is not null and payment_method in ('bank_transfer', 'qr') group by 1, 2, 3, 4, 5) q), '[]'::jsonb)));
end $$;

-- Post ONE claim: claim -> posted, journal queued, bank moved, audit. Raises (nothing done) when it cannot be posted. Internal.
create or replace function public.expense_post_one(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); cl public.expense_claims; cat public.expense_categories; st public.expense_settings; bt public.finance_bank_transactions;
  v_prob text; v_paid numeric; v_vat numeric; v_wht numeric; v_creditable boolean; v_target text; v_plan jsonb; v_pay jsonb; v_q uuid; v_no text; v_n integer; v_from text;
  v_year integer := extract(year from (now() at time zone 'Asia/Bangkok'))::integer;
begin
  select * into cl from public.expense_claims where id = p_id for update;
  if not found then raise exception 'EXP_NOT_FOUND: Expense not found'; end if;
  if cl.status = 'posted' then return jsonb_build_object('id', cl.id, 'result', 'already_posted', 'expense_no', cl.expense_no, 'amount', cl.amount_paid); end if;
  v_prob := public.expense_post_problem(cl);
  if v_prob is not null then raise exception using message = v_prob; end if;   -- already "EXP_CODE: text" (expense_post_problem)
  select * into cat from public.expense_categories where id = cl.category_id;
  select * into st from public.expense_settings where id = 1;
  v_paid := cl.amount_paid; v_vat := cl.vat_amount; v_wht := cl.wht_amount; v_from := cl.status;
  v_creditable := v_vat > 0 and cl.tax_type in ('vat_included', 'vat_excluded');           -- VAT that cannot be claimed stays in the cost
  v_target := coalesce(cl.account_override, cat.posting_role, cat.account_code);

  v_no := cl.expense_no;
  if v_no is null then
    insert into public.expense_counters (year, last_seq) values (v_year, 1) on conflict (year) do update set last_seq = public.expense_counters.last_seq + 1 returning last_seq into v_n;
    v_no := 'EXP-' || v_year || '-' || lpad(v_n::text, 6, '0');
  end if;

  -- the journal, as the accounting device will post it: Dr expense/stock (+ input VAT) / Cr cash or that bank (+ withholding tax payable)
  v_plan := jsonb_build_array(jsonb_build_object('side', 'dr', 'role', v_target, 'amount', case when v_creditable then v_paid - v_vat else v_paid end));
  if v_creditable then v_plan := v_plan || jsonb_build_array(jsonb_build_object('side', 'dr', 'role', 'input_vat', 'amount', v_vat)); end if;
  v_pay := jsonb_build_object('side', 'cr', 'role', case cl.paid_from when 'cash' then 'cash' else 'bank' end, 'amount', v_paid - v_wht);
  if cl.paid_from = 'bank' and cl.bank_account_id is not null then v_pay := v_pay || jsonb_build_object('bank_account_id', cl.bank_account_id); end if;
  v_plan := v_plan || jsonb_build_array(v_pay);
  if v_wht > 0 then v_plan := v_plan || jsonb_build_array(jsonb_build_object('side', 'cr', 'role', st.wht_account_code, 'amount', v_wht)); end if;

  insert into public.finance_gl_queue (event_type, ref_type, ref_id, ref_no, event_date, amount, plan, detail)
    values ('EXPENSE_PAYMENT', 'expense', cl.id, v_no, (cl.expense_date + time '12:00') at time zone 'Asia/Bangkok', v_paid, v_plan,
      jsonb_build_object('expense_no', v_no, 'description', cl.description, 'vendor', cl.vendor, 'vendor_tax_id', cl.vendor_tax_id, 'category_code', cat.code,
        'category_name_en', cat.name_en, 'category_name_th', cat.name_th, 'treatment', cl.treatment, 'tax_type', cl.tax_type, 'vat', case when v_creditable then v_vat else 0 end,
        'wht', v_wht, 'paid_from', cl.paid_from, 'payment_method', cl.payment_method, 'expense_date', cl.expense_date, 'branch_id', cl.branch_id, 'sku_code', cl.sku_code,
        'debit_account', v_target, 'claim_id', cl.id))
    returning id into v_q;

  if cl.bank_account_id is not null and cl.payment_method in ('bank_transfer', 'qr') then
    bt := public.finance_bank_apply(cl.bank_account_id, 'EXPENSE', 'out', v_paid - v_wht, cl.expense_date, 'expense', cl.id, v_no, 'EXPENSE:' || cl.id::text, null, v_q, left(cl.description, 200));
  end if;

  update public.expense_claims set status = 'posted', expense_no = v_no, posted_by = me, posted_at = now(), posting_date = cl.expense_date, posted_ref = 'EXPCLAIM:' || cl.id::text,
      gl_queue_id = v_q, bank_txn_id = bt.id, approved_by = coalesce(approved_by, me), approved_at = coalesce(approved_at, now())
    where id = cl.id returning * into cl;
  perform public.expense_log('expense', cl.id::text, cl.id, 'posted', v_from, 'posted', null,
    jsonb_build_object('via', 'accounting_approval', 'gl_queue_id', v_q, 'bank_txn_no', bt.txn_no, 'bank_account_id', cl.bank_account_id, 'bank_out', bt.amount,
      'balance_after', bt.balance_after, 'amount', v_paid, 'self_posted', cl.created_by = me));
  return jsonb_build_object('id', cl.id, 'result', 'posted', 'expense_no', v_no, 'amount', v_paid, 'description', cl.description,
    'bank_txn_no', bt.txn_no, 'bank_out', bt.amount, 'bank_balance_after', case when public.finance_bank_can_view() then bt.balance_after end);
end $$;

-- Bulk: each expense is posted in its own sub-transaction (all of its records or none of them); the result lists every one.
create or replace function public.expense_post_bulk(p_ids uuid[], p_request text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid; r jsonb; v_posted jsonb := '[]'::jsonb; v_skipped jsonb := '[]'::jsonb; v_failed jsonb := '[]'::jsonb; v_total numeric := 0; m text;
begin
  perform public.expense_require('approve_post', 'approve and post expenses to accounting');
  if p_ids is null or cardinality(p_ids) = 0 then raise exception 'Choose at least one expense'; end if;
  if cardinality(p_ids) > 500 then raise exception 'At most 500 expenses at a time'; end if;
  for v_id in select distinct i from unnest(p_ids) i order by 1 loop                     -- one fixed order: two concurrent runs never deadlock
    begin
      r := public.expense_post_one(v_id);
      if r ->> 'result' = 'posted' then v_posted := v_posted || jsonb_build_array(r); v_total := v_total + (r ->> 'amount')::numeric;
      else v_skipped := v_skipped || jsonb_build_array(r); end if;
    exception when others then
      m := sqlerrm;
      v_failed := v_failed || jsonb_build_array(jsonb_build_object('id', v_id, 'code', coalesce(substring(m from '^(EXP_[A-Z_]+):'), 'ERROR'), 'reason', m,
        'expense_no', (select expense_no from public.expense_claims where id = v_id), 'description', (select description from public.expense_claims where id = v_id),
        'amount', (select amount_paid from public.expense_claims where id = v_id)));
    end;
  end loop;
  perform public.expense_log('batch', left(coalesce(p_request, ''), 100), null, 'post.batch', null, null, null,
    jsonb_build_object('requested', cardinality(p_ids), 'posted', jsonb_array_length(v_posted), 'skipped', jsonb_array_length(v_skipped), 'failed', jsonb_array_length(v_failed), 'total', v_total));
  return jsonb_build_object('posted', v_posted, 'skipped', v_skipped, 'failed', v_failed, 'total_posted', v_total, 'request', p_request);
end $$;

-- ================================================================================================= 10. reversal
create or replace function public.expense_reverse(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cl public.expense_claims; q public.finance_gl_queue; ot public.finance_bank_transactions; bt public.finance_bank_transactions; v_rq uuid; v_plan jsonb; v_voided boolean := false;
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

  update public.expense_claims set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = btrim(p_reason) where id = p_id returning * into cl;
  perform public.expense_log('expense', cl.id::text, cl.id, 'reversed', 'posted', 'cancelled', p_reason,
    jsonb_build_object('gl_voided', v_voided, 'reversal_queue_id', v_rq, 'bank_txn_no', bt.txn_no, 'bank_back', bt.amount, 'balance_after', bt.balance_after));
  return jsonb_build_object('id', cl.id, 'status', cl.status, 'gl_voided', v_voided, 'reversal_queue_id', v_rq, 'bank_txn_no', bt.txn_no, 'bank_back', bt.amount);
end $$;

alter table public.expense_claims drop column if exists cash_txn_id;
alter table public.expense_claims drop column if exists cash_wallet_id;
drop trigger if exists finance_cash_wallet_balance_row on public.finance_cash_wallets;
drop function if exists public.finance_cash_wallet_balance_row();
drop function if exists public.finance_cash_apply(uuid, text, text, numeric, date, text, uuid, text, text, uuid, uuid, text);
drop table if exists public.finance_cash_balances;
drop table if exists public.finance_cash_transactions;
drop function if exists public.finance_cash_balance_guard();
drop function if exists public.finance_cash_txn_immutable();
drop sequence if exists public.finance_cash_txn_seq;
-- then: delete from supabase_migrations.schema_migrations where version = '20261130110000';
notify pgrst, 'reload schema';
