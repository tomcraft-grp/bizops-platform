-- Bank book check: see the customer money that did not reach a bank book, and put it there.
--
-- Why: the complete bank book (20261202100000) puts every confirmed customer payment into the book of the bank account it names. A payment
-- that names no bank account (live 2026-12-02: PAY-000009, 430.00, a slip confirmed by staff without choosing the account) cannot be put in
-- any book; finance_bank_book_check() lists it, but nothing let the owner fix it, and the ledger queue row it lives on cannot be changed.
--
-- What changes
--   * finance_guard_gl_queue(): a queue row still cannot be changed, with ONE narrow exception made for finance_bank_book_place(): filling
--     the bank account of a bank line that has none, on a row not yet posted to the ledger. Every other field and every other line stays as
--     it was; a bank account already named is never replaced.
--   * finance_bank_book_check(): each line now also says its date, document type and whether the ledger already took it.
--   * finance_bank_book_place(p_queue, p_line, p_bank, p_note): finance 'manage' (the owner). For a line with no bank account: names p_bank
--     (an active account) on the queue line and on the receipt itself (so a later reversal of that receipt leaves the same book), then puts
--     the money in the book, dated the payment's own day. For a line that was skipped (it names an account but writing failed): tries again.
--     A line already in the book returns it again and moves nothing. A row the ledger already took is refused: the ledger posted it to the
--     general bank account, so the book is corrected with an adjustment instead.
--
-- Rollback: supabase/rollbacks/20261203100000_bank_book_place_down.sql (the guard and the check as before, the function gone). Money put
-- in a book by it stays there: it is a true movement, and the book is append-only.

-- ================================================================================================= 1. the guard, with the one exception
create or replace function public.finance_guard_gl_queue()
returns trigger language plpgsql set search_path = public as $$
declare v_place boolean := false;
begin
  if tg_op = 'DELETE' then raise exception 'Ledger queue rows are never deleted'; end if;
  if new.plan is distinct from old.plan then
    -- finance_bank_book_place() only: same lines, a bank account filled where there was none, the row still pending
    v_place := coalesce(current_setting('finance.bank_place', true), '') = old.id::text and old.status = 'pending' and new.status = old.status
      and jsonb_array_length(new.plan) = jsonb_array_length(old.plan)
      and not exists (
        select 1 from jsonb_array_elements(old.plan) with ordinality o(l, n)
        where (o.l - 'bank_account_id') is distinct from ((new.plan -> (o.n::int - 1)) - 'bank_account_id')
           or (nullif(o.l ->> 'bank_account_id', '') is not null and (new.plan -> (o.n::int - 1) ->> 'bank_account_id') is distinct from (o.l ->> 'bank_account_id'))
           or (o.l ->> 'role' is distinct from 'bank' and (new.plan -> (o.n::int - 1)) is distinct from o.l));
  end if;
  if new.event_type is distinct from old.event_type or new.ref_id is distinct from old.ref_id or new.amount is distinct from old.amount or (new.plan is distinct from old.plan and not v_place)
     or new.customer_id is distinct from old.customer_id or new.depends_on is distinct from old.depends_on then
    raise exception 'A ledger queue row cannot be changed (void it and enqueue the correction)'; end if;
  if old.status <> 'pending' and new.status is distinct from old.status then raise exception 'This ledger row is already %', old.status; end if;
  return new;
end $$;

-- ================================================================================================= 2. the check says more
create or replace function public.finance_bank_book_check()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.finance_require('view', 'check the bank book');
  return coalesce((select jsonb_agg(jsonb_build_object('queue_id', q.id, 'event_type', q.event_type, 'ref_type', q.ref_type, 'ref_no', q.ref_no, 'line', l.n,
      'bank_account_id', nullif(l.v ->> 'bank_account_id', ''), 'amount', (l.v ->> 'amount')::numeric, 'side', l.v ->> 'side',
      'event_date', (q.event_date at time zone 'Asia/Bangkok')::date, 'queue_status', q.status,
      'problem', case when nullif(l.v ->> 'bank_account_id', '') is null then 'no_bank_account' else 'skipped' end,
      'error', (select e.detail ->> 'error' from public.finance_events e where e.entity = 'gl' and e.entity_id = q.id and e.action = 'bank.book_skipped'
                  and e.detail ->> 'line' = l.n::text order by e.at desc limit 1)) order by q.seq)
    from public.finance_gl_queue q cross join lateral jsonb_array_elements(q.plan) with ordinality l(v, n)
    where q.event_type not like 'EXPENSE%' and q.status <> 'void' and l.v ->> 'role' = 'bank'
      and not exists (select 1 from public.finance_bank_transactions t where t.idempotency_key = 'GLQ:' || q.id::text || ':' || l.n)), '[]'::jsonb);
end $$;

-- ================================================================================================= 3. put a line in the book
create or replace function public.finance_bank_book_place(p_queue uuid, p_line integer, p_bank uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare q public.finance_gl_queue; l jsonb; v_cur uuid; v_bank uuid; t public.finance_bank_transactions; v_key text; v_err text; v_named boolean := false;
begin
  perform public.finance_require('manage', 'put a payment in the bank book');
  select * into q from public.finance_gl_queue where id = p_queue for update;
  if not found then raise exception 'BANK_PLACE_NOT_FOUND: This payment was not found'; end if;
  if q.status = 'void' or q.event_type like 'EXPENSE%' then raise exception 'BANK_PLACE_NOT_FOUND: This payment was not found'; end if;
  l := q.plan -> (p_line - 1);
  if p_line is null or p_line < 1 or l is null or l ->> 'role' is distinct from 'bank' then raise exception 'BANK_PLACE_NOT_FOUND: This payment was not found'; end if;
  v_key := 'GLQ:' || q.id::text || ':' || p_line;
  select * into t from public.finance_bank_transactions where idempotency_key = v_key;
  if found then return to_jsonb(t) || jsonb_build_object('already', true); end if;

  v_cur := nullif(l ->> 'bank_account_id', '')::uuid;
  if v_cur is not null and p_bank is not null and p_bank <> v_cur then raise exception 'BANK_PLACE_HAS_BANK: This payment already names a bank account'; end if;
  v_bank := coalesce(v_cur, p_bank);
  if v_bank is null then raise exception 'BANK_PLACE_BANK: Choose the bank account the money went into'; end if;
  if not exists (select 1 from public.finance_bank_accounts where id = v_bank and active) then raise exception 'BANK_PLACE_BANK: Choose the bank account the money went into'; end if;

  if v_cur is null then
    if q.status <> 'pending' then raise exception 'BANK_PLACE_POSTED: The ledger already took this payment: correct the bank book with an adjustment'; end if;
    perform set_config('finance.bank_place', q.id::text, true);
    update public.finance_gl_queue set plan = jsonb_set(plan, array[(p_line - 1)::text, 'bank_account_id'], to_jsonb(v_bank::text)) where id = q.id returning * into q;
    perform set_config('finance.bank_place', '', true);
    if q.ref_type = 'receipt' then
      update public.finance_receipts set bank_account_id = v_bank where id = q.ref_id and bank_account_id is null;
    end if;
    v_named := true;
  end if;

  perform public.finance_bank_from_queue(q);
  select * into t from public.finance_bank_transactions where idempotency_key = v_key;
  if not found then
    select e.detail ->> 'error' into v_err from public.finance_events e where e.entity = 'gl' and e.entity_id = q.id and e.action = 'bank.book_skipped'
      and e.detail ->> 'line' = p_line::text order by e.at desc limit 1;
    raise exception 'BANK_PLACE_FAILED: The bank book did not take it: %', coalesce(v_err, 'unknown');
  end if;
  perform public.finance_log('gl', q.id, 'bank.book_placed', jsonb_build_object('line', p_line, 'bank_account_id', v_bank, 'amount', t.amount, 'txn_no', t.txn_no,
    'named_bank', v_named, 'ref_no', q.ref_no, 'note', nullif(left(btrim(coalesce(p_note, '')), 500), '')));
  return to_jsonb(t) || jsonb_build_object('already', false);
end $$;

-- ================================================================================================= 4. grants
revoke execute on function public.finance_bank_book_place(uuid, integer, uuid, text) from public, anon;
grant execute on function public.finance_bank_book_place(uuid, integer, uuid, text) to authenticated;
revoke execute on function public.finance_bank_book_check() from public, anon;
grant execute on function public.finance_bank_book_check() to authenticated;
