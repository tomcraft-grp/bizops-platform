-- Tests for 20261203110000_qr_slip_bank.sql, after the migration, in ONE transaction that always rolls back (scripts/run-qr-slip-bank-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN (finance staff may send a slip for a customer), the real open invoices, the real default QR
-- (KASIKORN BANK, not linked), the real SCB and BBL. The QR is linked to BBL here only for the test. Everything written disappears.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.as_user(uid text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
-- send one slip as S, to the open invoice with the fewest slips waiting (an invoice takes at most 5 waiting slips); returns the evidence id
create or replace function pg_temp.send(p_bank text, p_bank_account text) returns text language sql as $$
  select public.finance_submit_evidence((select i.id from public.finance_invoices i where i.status = 'open' order by (select count(*) from public.finance_payment_evidence e where e.invoice_id = i.id and e.status = 'submitted'), i.created_at desc limit 1), pg_temp.c('S') || '/test-qr-slip/' || gen_random_uuid() || '.jpg', md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text),
    'image/jpeg', 10, now() - interval '5 minutes', p_bank, null, p_bank_account::uuid)::text $$;
create or replace function pg_temp.bank_of(p_e text) returns text language sql as $$ select bank_account_id::text from public.finance_payment_evidence where id = p_e::uuid $$;
create or replace function pg_temp.from_qr(p_e text) returns text language sql as $$
  select detail ->> 'bank_from_qr' from public.finance_events where entity = 'evidence' and entity_id = p_e::uuid and action = 'evidence.submit' order by at desc limit 1 $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('I', (select id::text from public.finance_invoices where invoice_no = 'INV-000024' and status = 'open'));
select pg_temp.put('Q', (select id::text from public.finance_payment_accounts where is_default and active order by created_at limit 1));
select pg_temp.put('SCB', (select id::text from public.finance_bank_accounts where code = 'SCB'));
select pg_temp.put('BBL', (select id::text from public.finance_bank_accounts where code = 'BBL'));
select pg_temp.chk('F0 fixtures: admin, an open invoice, the default QR, SCB, BBL', (select count(*) from t_ctx where v is not null) = 5);
select pg_temp.chk('M1 who may send a slip is unchanged: signed-in yes, anon no',
  has_function_privilege('authenticated', 'public.finance_submit_evidence(uuid, text, text, text, numeric, timestamp with time zone, text, text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.finance_submit_evidence(uuid, text, text, text, numeric, timestamp with time zone, text, text, uuid)', 'execute'));

select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.chk('Q0 live: the QR is not linked to a bank account yet', (select bank_account_id from public.finance_payment_accounts where id = pg_temp.c('Q')::uuid) is null);
select pg_temp.put('e1', pg_temp.send('PromptPay', null));
select pg_temp.chk('Q1 QR not linked: a QR slip has no bank account, as before', pg_temp.bank_of(pg_temp.c('e1')) is null and pg_temp.from_qr(pg_temp.c('e1')) = 'false');
select pg_temp.put('e2', pg_temp.send('SCB', pg_temp.c('SCB')));
select pg_temp.chk('Q2 a slip that names a bank account keeps it', pg_temp.bank_of(pg_temp.c('e2')) = pg_temp.c('SCB') and pg_temp.from_qr(pg_temp.c('e2')) = 'false');

select public.finance_set_payment_account_bank(pg_temp.c('Q')::uuid, pg_temp.c('BBL')::uuid);
select pg_temp.put('e3', pg_temp.send('PromptPay', null));
select pg_temp.chk('Q3 QR linked to BBL: a QR slip gets BBL, and the log says it came from the QR', pg_temp.bank_of(pg_temp.c('e3')) = pg_temp.c('BBL') and pg_temp.from_qr(pg_temp.c('e3')) = 'true');
select pg_temp.put('e3b', pg_temp.send('KBank', null));
select pg_temp.chk('Q3b the sender''s bank the customer typed does not matter: no account named = the QR''s', pg_temp.bank_of(pg_temp.c('e3b')) = pg_temp.c('BBL'));
select pg_temp.put('e4', pg_temp.send('SCB', pg_temp.c('SCB')));
select pg_temp.chk('Q4 QR linked, but the customer named SCB: SCB stays', pg_temp.bank_of(pg_temp.c('e4')) = pg_temp.c('SCB') and pg_temp.from_qr(pg_temp.c('e4')) = 'false');

update public.finance_bank_accounts set active = false where id = pg_temp.c('BBL')::uuid;
select pg_temp.put('e5', pg_temp.send('PromptPay', null));
select pg_temp.chk('Q5 the linked account was closed: the slip gets no bank account (never a closed one)', pg_temp.bank_of(pg_temp.c('e5')) is null and pg_temp.from_qr(pg_temp.c('e5')) = 'false');
update public.finance_bank_accounts set active = true where id = pg_temp.c('BBL')::uuid;

update public.finance_payment_accounts set active = false where id = pg_temp.c('Q')::uuid;
select pg_temp.put('e6', pg_temp.send('PromptPay', null));
select pg_temp.chk('Q6 the QR itself was switched off: no bank account', pg_temp.bank_of(pg_temp.c('e6')) is null);

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'QR_SLIP_BANK_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
