-- Rollback of 20261203100000_bank_book_place.sql: the guard and the check exactly as before, the place function gone.
-- Money already put in a bank book by it stays there (a true movement; the book is append-only). The bank account it named on a
-- queue line and on a receipt stays named too: the guard below refuses any further change, as before.
drop function if exists public.finance_bank_book_place(uuid, integer, uuid, text);

create or replace function public.finance_guard_gl_queue()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Ledger queue rows are never deleted'; end if;
  if new.event_type is distinct from old.event_type or new.ref_id is distinct from old.ref_id or new.amount is distinct from old.amount or new.plan is distinct from old.plan
     or new.customer_id is distinct from old.customer_id or new.depends_on is distinct from old.depends_on then
    raise exception 'A ledger queue row cannot be changed (void it and enqueue the correction)'; end if;
  if old.status <> 'pending' and new.status is distinct from old.status then raise exception 'This ledger row is already %', old.status; end if;
  return new;
end $$;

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
revoke execute on function public.finance_bank_book_check() from public, anon;
grant execute on function public.finance_bank_book_check() to authenticated;
