-- The bank book counts every movement of money, not only expenses (20261128160000_expense_bank_posting.sql).
--
-- What changes
--   * CUSTOMER MONEY. Every row of the accounting queue that names a bank account in a 'bank' line (a verified transfer for an invoice,
--     a wallet deposit, a receipt reversal / refund, ...) moves that bank's book in the same transaction as the row is written:
--     a debit to the bank = money in (RECEIPT), a credit = money out (RECEIPT_REVERSAL). Expense rows are left out: expense_post_one already
--     moves the bank (EXPENSE). The key 'GLQ:<queue row>:<line>' makes a second movement for the same line impossible.
--     If a queue row is VOIDED (the accountant decides it must not be in the books), its bank movements are reversed with it.
--     A movement that cannot be written (e.g. the bank account was removed) never blocks the customer's payment: it is logged
--     (finance_events 'bank.book_skipped') and finance_bank_book_check() lists it.
--   * MONEY MOVED ON A DEVICE. A supplier paid from a bank account (Purchasing) and a transfer / QR taken at the POS happen in the
--     device's own ledger. finance_bank_device_move() lets that device write the movement (SUPPLIER_PAYMENT out, POS_RECEIPT in) with
--     a key it generated once, so sending it again (retry after a lost connection) never moves the money twice; and
--     finance_bank_device_reverse() undoes one (a cancelled payment / voided receipt). Finance 'verify' or above.
--   * BACKFILL. The queue rows already written are put into the book now, dated their own day, in their order. Live 2026-12-02: 7 verified
--     transfers and 1 wallet deposit into SCB, 1,910.00 in all (SCB -209.00 -> 1,701.00); one verified transfer of 430.00 (PAY-000009)
--     names no bank account, so it cannot be put in any book: finance_bank_book_check() lists it as 'no_bank_account'.
--
-- Rollback: supabase/rollbacks/20261202100000_bank_book_complete_down.sql (appends a balancing ADJUSTMENT for every movement this
-- migration's code wrote; the book stays append-only).

-- ================================================================================================= 1. the movement types
alter table public.finance_bank_transactions drop constraint if exists finance_bank_transactions_txn_type_check;
alter table public.finance_bank_transactions add constraint finance_bank_transactions_txn_type_check check (txn_type in (
  'OPENING', 'EXPENSE', 'EXPENSE_REVERSAL', 'ADJUSTMENT', 'RECEIPT', 'RECEIPT_REVERSAL', 'SUPPLIER_PAYMENT', 'SUPPLIER_PAYMENT_REVERSAL', 'POS_RECEIPT', 'POS_RECEIPT_REVERSAL'));
alter table public.finance_bank_transactions drop constraint if exists finance_bank_transactions_ref_type_check;
alter table public.finance_bank_transactions add constraint finance_bank_transactions_ref_type_check check (ref_type is null or ref_type in ('expense', 'manual', 'finance_queue', 'device'));
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'finance_bank_transactions_kind_dir_check' and conrelid = 'public.finance_bank_transactions'::regclass) then
    alter table public.finance_bank_transactions add constraint finance_bank_transactions_kind_dir_check check (
      (txn_type not in ('SUPPLIER_PAYMENT', 'POS_RECEIPT_REVERSAL') or direction = 'out') and (txn_type not in ('POS_RECEIPT', 'SUPPLIER_PAYMENT_REVERSAL') or direction = 'in')
      and (txn_type not in ('SUPPLIER_PAYMENT_REVERSAL', 'POS_RECEIPT_REVERSAL') or reversal_of is not null)
      and (txn_type not in ('RECEIPT', 'RECEIPT_REVERSAL') or (ref_type = 'finance_queue' and gl_queue_id is not null)));
  end if;
end $$;

-- ================================================================================================= 2. customer money from the queue
-- The bank lines of one queue row into the book. Never raises: a problem is logged and shown by finance_bank_book_check().
create or replace function public.finance_bank_from_queue(q public.finance_gl_queue)
returns integer language plpgsql security definer set search_path = public as $$
declare l jsonb; i integer := 0; n integer := 0; v_bank uuid; v_amt numeric;
begin
  if q.event_type like 'EXPENSE%' or q.status = 'void' then return 0; end if;
  for l in select * from jsonb_array_elements(coalesce(q.plan, '[]'::jsonb)) loop
    i := i + 1;
    continue when l ->> 'role' is distinct from 'bank' or nullif(l ->> 'bank_account_id', '') is null;
    begin
      v_bank := (l ->> 'bank_account_id')::uuid; v_amt := (l ->> 'amount')::numeric;
      perform public.finance_bank_apply(v_bank, case when l ->> 'side' = 'dr' then 'RECEIPT' else 'RECEIPT_REVERSAL' end, case when l ->> 'side' = 'dr' then 'in' else 'out' end,
        v_amt, (q.event_date at time zone 'Asia/Bangkok')::date, 'finance_queue', q.ref_id, q.ref_no, 'GLQ:' || q.id::text || ':' || i, null, q.id, q.event_type);
      n := n + 1;
    exception when others then
      perform public.finance_log('gl', q.id, 'bank.book_skipped', jsonb_build_object('line', i, 'bank_account_id', l ->> 'bank_account_id', 'amount', l ->> 'amount', 'error', sqlerrm));
    end;
  end loop;
  return n;
end $$;

create or replace function public.finance_gl_queue_bank_trg()
returns trigger language plpgsql security definer set search_path = public as $$
declare t public.finance_bank_transactions;
begin
  if tg_op = 'INSERT' then
    perform public.finance_bank_from_queue(new);
  elsif new.status = 'void' and old.status is distinct from 'void' then
    -- a voided row leaves the books: its bank movements are undone
    for t in select * from public.finance_bank_transactions x where x.gl_queue_id = new.id and x.ref_type = 'finance_queue' and x.reversal_of is null
               and not exists (select 1 from public.finance_bank_transactions y where y.reversal_of = x.id) order by seq loop
      perform public.finance_bank_apply(t.bank_account_id, case when t.direction = 'in' then 'RECEIPT_REVERSAL' else 'RECEIPT' end, case when t.direction = 'in' then 'out' else 'in' end,
        t.amount, (now() at time zone 'Asia/Bangkok')::date, 'finance_queue', t.ref_id, t.ref_no, 'GLQV:' || t.id::text, t.id, new.id, 'Voided: ' || coalesce(new.void_reason, ''));
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists finance_gl_queue_bank on public.finance_gl_queue;
create trigger finance_gl_queue_bank after insert or update of status on public.finance_gl_queue for each row execute function public.finance_gl_queue_bank_trg();

-- ================================================================================================= 3. money moved on a device
-- p_kind: SUPPLIER_PAYMENT (out) or POS_RECEIPT (in). p_key: made once by the device for this payment; the same key again returns the same movement.
create or replace function public.finance_bank_device_move(p_bank uuid, p_kind text, p_amount numeric, p_date date, p_ref_no text, p_key text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.finance_bank_transactions;
begin
  perform public.finance_require('verify', 'record bank movements');
  if p_kind not in ('SUPPLIER_PAYMENT', 'POS_RECEIPT') then raise exception 'BANK_KIND: Unknown kind of bank movement'; end if;
  if p_key is null or length(p_key) not between 8 and 100 then raise exception 'A request key is required'; end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Bangkok')::date then raise exception 'BANK_DATE: The date cannot be in the future'; end if;
  if not exists (select 1 from public.finance_bank_accounts where id = p_bank and active) then raise exception 'BANK_INACTIVE: Choose an active bank account'; end if;
  t := public.finance_bank_apply(p_bank, p_kind, case p_kind when 'SUPPLIER_PAYMENT' then 'out' else 'in' end, p_amount, p_date, 'device', null, left(p_ref_no, 60), 'DEV:' || p_key, null, null, p_note);
  perform public.finance_log('bank', t.id, 'bank.device_move', jsonb_build_object('kind', p_kind, 'txn_no', t.txn_no, 'amount', t.amount, 'ref_no', t.ref_no));
  return jsonb_build_object('txn_no', t.txn_no, 'id', t.id, 'balance_after', t.balance_after);
end $$;

-- undo one movement written by a device (the payment was cancelled / the receipt voided there); once only
create or replace function public.finance_bank_device_reverse(p_key text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.finance_bank_transactions; r public.finance_bank_transactions;
begin
  perform public.finance_require('verify', 'record bank movements');
  if coalesce(length(btrim(p_reason)), 0) < 5 then raise exception 'A reason is required (at least 5 characters)'; end if;
  select * into t from public.finance_bank_transactions where idempotency_key = 'DEV:' || p_key;
  if not found then return jsonb_build_object('result', 'not_found'); end if;   -- it never reached the book: nothing to undo
  r := public.finance_bank_apply(t.bank_account_id, t.txn_type || '_REVERSAL', case t.direction when 'in' then 'out' else 'in' end, t.amount, (now() at time zone 'Asia/Bangkok')::date,
    'device', null, t.ref_no, 'DEVR:' || p_key, t.id, null, btrim(p_reason));
  perform public.finance_log('bank', r.id, 'bank.device_reverse', jsonb_build_object('txn_no', r.txn_no, 'reverses', t.txn_no, 'reason', btrim(p_reason)));
  return jsonb_build_object('result', 'reversed', 'txn_no', r.txn_no, 'balance_after', r.balance_after);
end $$;

-- what should be in the book from the queue and is not, for the finance staff: a line that was skipped ('skipped'), or money that names
-- no bank account at all ('no_bank_account': the book cannot know which account received it; fix the payment's bank account)
create or replace function public.finance_bank_book_check()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.finance_require('view', 'check the bank book');
  return coalesce((select jsonb_agg(jsonb_build_object('queue_id', q.id, 'event_type', q.event_type, 'ref_no', q.ref_no, 'line', l.n, 'bank_account_id', l.v ->> 'bank_account_id', 'amount', (l.v ->> 'amount')::numeric,
      'problem', case when nullif(l.v ->> 'bank_account_id', '') is null then 'no_bank_account' else 'skipped' end) order by q.seq)
    from public.finance_gl_queue q cross join lateral jsonb_array_elements(q.plan) with ordinality l(v, n)
    where q.event_type not like 'EXPENSE%' and q.status <> 'void' and l.v ->> 'role' = 'bank'
      and not exists (select 1 from public.finance_bank_transactions t where t.idempotency_key = 'GLQ:' || q.id::text || ':' || l.n)), '[]'::jsonb);
end $$;

-- ================================================================================================= 4. backfill: the queue rows already written
do $$ declare q public.finance_gl_queue; begin
  for q in select * from public.finance_gl_queue where event_type not like 'EXPENSE%' and status <> 'void' order by seq loop
    perform public.finance_bank_from_queue(q);
  end loop;
end $$;

-- ================================================================================================= 5. grants
do $$ declare f text; begin
  foreach f in array array['finance_bank_from_queue(public.finance_gl_queue)', 'finance_gl_queue_bank_trg()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['finance_bank_device_move(uuid, text, numeric, date, text, text, text)', 'finance_bank_device_reverse(text, text)', 'finance_bank_book_check()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
