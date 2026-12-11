-- "The shop confirmed your payment" (20261212100000): run in ONE transaction that always rolls back:
--   scripts/run-payment-notice-sql-tests.sh            (before the migration is applied: migration + this file)
--   scripts/run-payment-notice-sql-tests.sh applied    (afterwards: this file alone)
-- Every person, invoice and slip is made up inside the transaction. Nothing is sent: the request to the dispatcher is part of the transaction that is rolled back.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.c(k text) returns uuid language sql as $$ select v::uuid from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true); perform set_config('request.jwt.claim.sub', uid::text, true); end $$;
-- the statement must be refused; p_pat: what the message must look like
create or replace function pg_temp.refused(p_test text, p_sql text, p_pat text default '%') returns void language plpgsql as $$
declare m text; st text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'NOT refused');
  exception when others then get stacked diagnostics m = message_text, st = returned_sqlstate; perform pg_temp.chk(p_test, m ilike p_pat, st || ' ' || m); end;
end $$;
-- how many rows a statement reached (an error counts as -1)
create or replace function pg_temp.rows_of(p_sql text) returns integer language plpgsql as $$
declare n integer; begin execute p_sql; get diagnostics n = row_count; return n; exception when others then return -1; end $$;

-- ---------------------------------------------------------------- the people (made up)
create or replace function pg_temp.person(p_key text, p_role text, p_line boolean) returns void language plpgsql as $$
declare u uuid := gen_random_uuid(); begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'sec-' || p_key || '-' || left(u::text, 8) || '@test.invalid', '', now(), now(), now(), '{}', '{}');
  delete from public.profiles where id = u;                       -- made again with the role this test needs (a role cannot be given by an update without a SUPER_ADMIN)
  insert into public.profiles (id, email, display_name, role, status, phone, line_user_id)
    values (u, 'sec-' || p_key || '@test.invalid', 'Sec ' || p_key, p_role, 'active', '0800000000', case when p_line then 'Usec' || replace(u::text, '-', '') end);
  insert into t_ctx values (p_key, u::text);
end $$;
select pg_temp.person('super', 'SUPER_ADMIN', false), pg_temp.person('verifier', 'ADMIN', true), pg_temp.person('viewer', 'ADMIN', true), pg_temp.person('plain', 'ADMIN', true),
       pg_temp.person('alice', 'USER', true), pg_temp.person('bob', 'USER', false);
insert into public.finance_staff_roles (user_id, role) values (pg_temp.c('verifier'), 'verifier'), (pg_temp.c('viewer'), 'viewer');
insert into public.finance_customers (code, name, profile_id) values ('PVN-A', 'คุณ Alice ทดสอบ', pg_temp.c('alice')), ('PVN-B', 'Bob NoLine', pg_temp.c('bob'));
select set_config('finance.defer_gl', 'on', true);
update public.line_settings set enabled = true, events = events || '{"payment_verified": true}' where id;
insert into public.finance_bank_accounts (code, bank_name_en, bank_name_th, account_no, account_name, active) values ('PVNB', 'Test bank', 'ธนาคารทดสอบ', '9998765432', 'นาย ทดสอบ ระบบดี', true);
insert into t_ctx select 'bank', id::text from public.finance_bank_accounts where account_no = '9998765432';
-- one invoice and one slip per scenario
create or replace function pg_temp.slip(p_key text, p_cust text default 'A', p_amount numeric default 100, p_paid numeric default 100) returns void language plpgsql as $$
declare i uuid; e uuid; c uuid := (select id from public.finance_customers where code = 'PVN-' || p_cust); begin
  insert into public.finance_invoices (invoice_no, customer_id, issue_date, due_date, amount, description) values ('PVN-INV-' || p_key, c, current_date, current_date, p_amount, 'payment notice test') returning id into i;
  insert into public.finance_payment_evidence (invoice_id, customer_id, file_path, file_sha256, file_type, claimed_amount, claimed_transfer_at, bank_account_id)
    values (i, c, p_key || '/x.jpg', md5(p_key) || md5('b' || p_key), 'image/jpeg', p_paid, now() - interval '1 minute' * (10 + 5 * (select count(*) from t_ctx)), pg_temp.c('bank')) returning id into e;
  insert into t_ctx values ('i' || p_key, i::text), ('e' || p_key, e::text);
end $$;
create or replace function pg_temp.ob(p_key text) returns integer language sql as $$ select count(*)::int from public.line_outbox where evidence_id = pg_temp.c('e' || p_key) and event = 'payment_verified' $$;
create or replace function pg_temp.nt(p_key text) returns integer language sql as $$ select count(*)::int from public.finance_payment_notices where evidence_id = pg_temp.c('e' || p_key) $$;
create or replace function pg_temp.st(p_key text) returns text language sql as $$ select status from public.line_outbox where evidence_id = pg_temp.c('e' || p_key) and event = 'payment_verified' $$;
create or replace function pg_temp.confirm(p_key text, p_amount numeric default 100) returns jsonb language sql as $$
  select public.finance_confirm_evidence(pg_temp.c('e' || p_key), p_amount, 'PVNREF' || p_key || '01', (select claimed_transfer_at from public.finance_payment_evidence where id = pg_temp.c('e' || p_key))) $$;
grant select on public.finance_payment_notices, public.line_outbox, public.finance_payment_evidence to authenticated;      -- for the checks of this test only (rolled back)
alter table public.finance_payment_notices disable row level security; alter table public.line_outbox disable row level security;

select pg_temp.slip('A1'), pg_temp.slip('A2'), pg_temp.slip('A3'), pg_temp.slip('B1'), pg_temp.slip('C1'), pg_temp.slip('C2'), pg_temp.slip('D1'), pg_temp.slip('D2'), pg_temp.slip('E1', 'B'), pg_temp.slip('F1', 'A', 100, 60), pg_temp.slip('G1'), pg_temp.slip('H1'), pg_temp.slip('J1');

-- ================================================================ T what must NOT send anything
select pg_temp.chk('T1 sending a slip sends no confirmation', pg_temp.ob('A1') = 0 and pg_temp.nt('A1') = 0);
set local role authenticated; select pg_temp.as_user(pg_temp.c('verifier'));
select public.finance_review_detail(pg_temp.c('eA1'));
select pg_temp.chk('T2 opening a slip sends nothing', pg_temp.ob('A1') = 0 and pg_temp.nt('A1') = 0);
select public.finance_reject_evidence(pg_temp.c('eB1'), 'Test: wrong amount');
select pg_temp.chk('B1 rejecting a slip sends no confirmation', pg_temp.ob('B1') = 0 and pg_temp.nt('B1') = 0 and (select status from public.finance_payment_evidence where id = pg_temp.c('eB1')) = 'rejected');
reset role;
update public.finance_payment_evidence set claimed_ref = 'changed' where id = pg_temp.c('eA1'); update public.finance_invoices set description = 'other text' where id = pg_temp.c('iA1');
select pg_temp.chk('T3 unrelated changes send nothing', pg_temp.ob('A1') = 0 and pg_temp.nt('A1') = 0);

-- ================================================================ A approve: exactly one message, whichever way
set local role authenticated; select pg_temp.as_user(pg_temp.c('verifier'));
select pg_temp.confirm('A1');
select pg_temp.chk('A1 Confirm queues exactly one LINE message to that customer and one notice', pg_temp.ob('A1') = 1 and pg_temp.nt('A1') = 1 and pg_temp.st('A1') = 'queued'
  and (select target_type = 'user' and target_id = (select line_user_id from public.profiles where id = pg_temp.c('alice')) from public.line_outbox where evidence_id = pg_temp.c('eA1') and event = 'payment_verified'));
select pg_temp.chk('A1 the record says who approved it, when, and for whom', (select approved_by = pg_temp.c('verifier') and approved_at is not null and amount = 100 and customer_name = 'คุณ Alice ทดสอบ' and invoice_no = 'PVN-INV-A1'
  from public.finance_payment_notices where evidence_id = pg_temp.c('eA1')));
select public.finance_post_evidence(pg_temp.c('eA1'));
select pg_temp.chk('A2 posting the confirmed slip later sends no second message', pg_temp.ob('A1') = 1 and pg_temp.nt('A1') = 1 and (select status from public.finance_payment_evidence where id = pg_temp.c('eA1')) = 'verified');
select public.finance_verify_evidence(pg_temp.c('eA2'), 100, 'PVNREFA201', (select claimed_transfer_at from public.finance_payment_evidence where id = pg_temp.c('eA2')));
select pg_temp.chk('A3 the one-step verify queues one message too', pg_temp.ob('A2') = 1 and pg_temp.nt('A2') = 1);
reset role; select public.finance_quick_confirm_evidence(pg_temp.c('eA3')); set local role authenticated;   -- line-webhook calls it as the linked member of staff
select pg_temp.chk('A4 and so does the quick approve from LINE', pg_temp.ob('A3') = 1 and (select amount from public.finance_payment_notices where evidence_id = pg_temp.c('eA3')) = 100);

-- ================================================================ C twice
select pg_temp.confirm('C1');
select pg_temp.refused('C1 a second Confirm is refused', 'select pg_temp.confirm(''C1'')', 'This slip is already confirmed%');
select public.finance_post_evidence(pg_temp.c('eC1')); select public.finance_post_evidence(pg_temp.c('eC1'));
select pg_temp.chk('C1 clicking again and again leaves one message, one notice and one receipt', pg_temp.ob('C1') = 1 and pg_temp.nt('C1') = 1 and (select count(*) from public.finance_receipts where evidence_id = pg_temp.c('eC1')) = 1);
reset role;
do $$ declare st text; begin
  begin insert into public.line_outbox (event, evidence_id, target_type, target_id, payload) values ('payment_verified', pg_temp.c('eC1'), 'user', 'Ux', '{}'); exception when others then st := sqlstate; end;
  perform pg_temp.chk('C2 the database itself refuses a second message for one slip', st = '23505', st); end $$;
select public.finance_notice_queue(pg_temp.c('eC1'));
select pg_temp.chk('C3 queueing again while it waits changes nothing', pg_temp.ob('C1') = 1 and pg_temp.st('C1') = 'queued');

-- ================================================================ D LINE is down
set local role authenticated; select pg_temp.as_user(pg_temp.c('verifier')); select pg_temp.confirm('D1'); select public.finance_post_evidence(pg_temp.c('eD1')); reset role;
insert into t_ctx select 'obD1', id::text from public.line_outbox where evidence_id = pg_temp.c('eD1') and event = 'payment_verified';
update public.line_outbox set status = 'sent' where status in ('queued', 'failed') and evidence_id is distinct from pg_temp.c('eD1');
select pg_temp.chk('D1 the dispatcher gets the message with its text', (select count(*) = 1 and bool_and(x ->> 'event' = 'payment_verified' and x ->> 'target_type' = 'user' and x -> 'payload' ->> 'invoice_no' = 'PVN-INV-D1')
  from jsonb_array_elements(public.line_claim_outbox(50)) x));
select public.line_complete_outbox(pg_temp.c('obD1'), false, true, 'HTTP 503: LINE is down', null);
select pg_temp.chk('D2 a failed send is recorded and tried again later; the payment stays verified with one receipt', (select status = 'failed' and attempts = 1 and last_error like 'HTTP 503%' and next_attempt_at > now() from public.line_outbox where id = pg_temp.c('obD1'))
  and (select status from public.finance_payment_evidence where id = pg_temp.c('eD1')) = 'verified' and (select count(*) from public.finance_receipts where evidence_id = pg_temp.c('eD1')) = 1);
update public.line_outbox set next_attempt_at = now() - interval '1 second' where id = pg_temp.c('obD1');
select pg_temp.chk('D3 the retry sends the same message (same id), not a new one', (select count(*) = 1 and bool_and((x ->> 'id')::uuid = pg_temp.c('obD1')) from jsonb_array_elements(public.line_claim_outbox(50)) x));
select public.line_complete_outbox(pg_temp.c('obD1'), false, false, 'LINE_NOT_FRIEND', null);
set local role authenticated; select pg_temp.as_user(pg_temp.c('viewer'));
select pg_temp.chk('D4 staff see that it was not delivered, and why', (select x ->> 'line_status' = 'dead' and x ->> 'last_error' = 'LINE_NOT_FRIEND' and x ->> 'verification_status' = 'verified' and x ->> 'receipt_no' is not null
  and x ->> 'approved_by' = 'Sec verifier' and x ->> 'invoice_no' = 'PVN-INV-D1' and (x ->> 'attempts')::int = 2 from (select public.finance_payment_notices_for(array[pg_temp.c('eD1')]) -> 0 x) z));
select pg_temp.refused('D5 a viewer cannot send it again', format('select public.finance_notice_resend(%L)', pg_temp.c('eD1')), '%not allowed%');
select pg_temp.as_user(pg_temp.c('verifier'));
select pg_temp.chk('D6 a verifier can: it waits again, still one message', public.finance_notice_resend(pg_temp.c('eD1')) ->> 'line_status' = 'queued' and pg_temp.ob('D1') = 1);
select pg_temp.refused('D7 not twice while it waits', format('select public.finance_notice_resend(%L)', pg_temp.c('eD1')), 'NOTICE_ON_ITS_WAY%');
reset role; select public.line_complete_outbox(pg_temp.c('obD1'), true, false, null, 'req-1');
set local role authenticated; select pg_temp.as_user(pg_temp.c('verifier'));
select pg_temp.refused('D8 and never after it was sent', format('select public.finance_notice_resend(%L)', pg_temp.c('eD1')), 'NOTICE_ALREADY_SENT%');
select pg_temp.chk('D9 the log keeps the resend and the time it was sent', (public.finance_payment_notices_for(array[pg_temp.c('eD1')]) -> 0 ->> 'sent_at') is not null and exists (select 1 from jsonb_array_elements(public.finance_review_detail(pg_temp.c('eD1')) -> 'events') v where v ->> 'action' = 'evidence.notice_resend'));
reset role;
-- the queue itself breaks: the approval must go through
alter table public.line_outbox add constraint pvn_break check (event <> 'payment_verified') not valid;
set local role authenticated; select pg_temp.as_user(pg_temp.c('verifier')); select pg_temp.confirm('D2'); reset role;
select pg_temp.chk('D10 when the message cannot even be queued the payment is still confirmed, and the reason is recorded', (select status from public.finance_payment_evidence where id = pg_temp.c('eD2')) = 'confirmed' and pg_temp.ob('D2') = 0
  and (select line_note from public.finance_payment_notices where evidence_id = pg_temp.c('eD2')) = 'QUEUE_ERROR');
alter table public.line_outbox drop constraint pvn_break;

-- ================================================================ E no LINE, LINE off
set local role authenticated; select pg_temp.as_user(pg_temp.c('verifier')); select pg_temp.confirm('E1');
select pg_temp.chk('E1 a customer without LINE: confirmed, no LINE message, and staff see why', pg_temp.ob('E1') = 0 and (select x ->> 'line_status' = 'none' and x ->> 'line_note' = 'NO_LINE' from (select public.finance_payment_notices_for(array[pg_temp.c('eE1')]) -> 0 x) z));
select pg_temp.as_user(pg_temp.c('bob'));
select pg_temp.chk('E2 and the notice waits in the customer app', (select count(*) = 1 and bool_and(x ->> 'invoice_no' = 'PVN-INV-E1' and (x ->> 'amount')::numeric = 100) from jsonb_array_elements(public.finance_my_payment_notices()) x));
reset role; select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true); update public.profiles set line_user_id = 'Upvnbob00000000000000000000000001' where id = pg_temp.c('bob');
set local role authenticated; select pg_temp.as_user(pg_temp.c('verifier'));
select pg_temp.chk('E3 when they link LINE later, staff can send it', public.finance_notice_resend(pg_temp.c('eE1')) ->> 'line_status' = 'queued' and pg_temp.ob('E1') = 1);
reset role; update public.line_settings set events = events || '{"payment_verified": false}' where id;
set local role authenticated; select pg_temp.as_user(pg_temp.c('verifier')); select pg_temp.confirm('G1');
select pg_temp.chk('E4 switched off in Settings: no LINE message, the app notice stays', pg_temp.ob('G1') = 0 and (select line_note from public.finance_payment_notices where evidence_id = pg_temp.c('eG1')) = 'EVENT_OFF');
reset role; update public.line_settings set events = events || '{"payment_verified": true}' where id;

-- ================================================================ F the same numbers everywhere
set local role authenticated; select pg_temp.as_user(pg_temp.c('verifier')); select pg_temp.confirm('F1', 60); select public.finance_post_evidence(pg_temp.c('eF1')); reset role;
select pg_temp.chk('F1 message, notice, receipt and slip carry the same amount, invoice and transfer time', (select (o.payload ->> 'amount')::numeric = 60 and n.amount = 60 and r.amount = 60 and e.verified_amount = 60 and o.payload ->> 'invoice_no' = n.invoice_no
  and (o.payload ->> 'transfer_at')::timestamptz = r.received_at and (o.payload ->> 'approved_at')::timestamptz = n.approved_at and n.approved_at = e.confirmed_at
  from public.line_outbox o join public.finance_payment_notices n on n.outbox_id = o.id join public.finance_receipts r on r.evidence_id = n.evidence_id join public.finance_payment_evidence e on e.id = n.evidence_id where n.evidence_id = pg_temp.c('eF1')));
select pg_temp.chk('F2 the receiver is shown as banks do: last four digits, first name only', (select payload -> 'receiver' = '{"bank": "PVNB", "last4": "5432", "name": "นาย ทดสอบ ***"}'::jsonb from public.line_outbox where evidence_id = pg_temp.c('eF1') and event = 'payment_verified'),
  (select payload::text from public.line_outbox where evidence_id = pg_temp.c('eF1') and event = 'payment_verified'));
select pg_temp.chk('F2 names without a title', public.finance_mask_name('Somchai Jaidee') = 'Somchai ***' and public.finance_mask_name('ร้านทดสอบ') = 'ร้านทดสอบ' and public.finance_mask_name('  ') is null and public.finance_mask_name('MR. A B') = 'MR. A ***');
set local role authenticated; select pg_temp.as_user(pg_temp.c('alice'));
select pg_temp.chk('F3 the customer reads the same: status, amount and time of the confirmation', (select status = 'verified' and approved_amount = 60 and approved_at = (select approved_at from public.finance_payment_notices where evidence_id = pg_temp.c('eF1')) from public.finance_my_evidence(pg_temp.c('iF1'))));
select pg_temp.chk('F4 a rejected slip has no confirmation time', (select status = 'rejected' and approved_at is null and approved_amount is null from public.finance_my_evidence(pg_temp.c('iB1'))));
select pg_temp.chk('F5 the notes of the shop stay out of it', public.finance_my_payment_notices()::text not like '%approved_by%' and public.finance_my_payment_notices()::text not like '%Sec verifier%');

-- ================================================================ H the approval is taken back
select pg_temp.as_user(pg_temp.c('verifier')); select pg_temp.confirm('H1'); select public.finance_reject_evidence(pg_temp.c('eH1'), 'Test: the bank has no such transfer');
select pg_temp.chk('H1 rejected before the message went out: it is not sent', pg_temp.st('H1') = 'skipped' and (select line_note from public.finance_payment_notices where evidence_id = pg_temp.c('eH1')) = 'WITHDRAWN');
select pg_temp.refused('H2 it cannot be sent again from the delivery log', format('select public.line_admin_resend(%L)', (select outbox_id from public.finance_payment_notices where evidence_id = pg_temp.c('eH1'))), '%not confirmed any more%');
select public.finance_notice_resend(pg_temp.c('eH1'));
select pg_temp.chk('H3 nor from the payment', pg_temp.st('H1') = 'skipped');
select pg_temp.as_user(pg_temp.c('alice'));
select pg_temp.chk('H4 and the customer app does not show it', public.finance_my_payment_notices()::text not like '%PVN-INV-H1%' and public.finance_my_payment_notices()::text like '%PVN-INV-F1%');

-- ================================================================ P who may see and do what
select public.finance_my_payment_notice_seen(array[pg_temp.c('eF1'), pg_temp.c('eE1')]);
select pg_temp.chk('P1 closing a notice closes it for good', public.finance_my_payment_notices()::text not like '%PVN-INV-F1%');
select pg_temp.chk('P2 but not somebody else''s', (select seen_at is null from public.finance_payment_notices where evidence_id = pg_temp.c('eE1')));
select pg_temp.refused('P3 a customer cannot read the staff list', 'select public.finance_payment_notices_for(null)', '%not allowed%');
select pg_temp.refused('P4 nor send anything', format('select public.finance_notice_resend(%L)', pg_temp.c('eF1')), '%not allowed%');
select pg_temp.as_user(pg_temp.c('plain'));
select pg_temp.refused('P5 nor an ADMIN without a finance role', 'select public.finance_payment_notices_for(null)', '%not allowed%');
reset role;
select pg_temp.chk('P6 the queue functions are closed to every client', not has_function_privilege('authenticated', 'public.finance_notice_queue(uuid)', 'execute') and not has_function_privilege('anon', 'public.finance_my_payment_notices()', 'execute')
  and not has_function_privilege('anon', 'public.finance_payment_notices_for(uuid[])', 'execute') and not has_function_privilege('authenticated', 'public.finance_trg_payment_notice()', 'execute'));
set local role authenticated; select pg_temp.as_user(pg_temp.c('super'));
select pg_temp.chk('P7 the switch is in the LINE settings', (public.line_admin_save_settings('{"events": {"payment_verified": false}}') -> 'events' ->> 'payment_verified') = 'false');
reset role;
-- a payment a member of staff typed in has no slip of the customer
insert into public.finance_payment_evidence (invoice_id, customer_id, claimed_amount, claimed_transfer_at, source, method, status) values (pg_temp.c('iJ1'), (select id from public.finance_customers where code = 'PVN-A'), 5, now(), 'staff_entry', 'cash', 'submitted');
update public.finance_payment_evidence set status = 'confirmed', confirmed_amount = 5, confirmed_at = now() where invoice_id = pg_temp.c('iJ1') and source = 'staff_entry';
select pg_temp.chk('P8 a payment recorded by staff sends nothing', not exists (select 1 from public.finance_payment_notices n join public.finance_payment_evidence e on e.id = n.evidence_id where e.source = 'staff_entry'));

do $$ declare v text; n int; f int; begin
  select count(*), count(*) filter (where not ok) into n, f from t_res;
  select string_agg((case when ok then 'PASS ' else 'FAIL ' end) || test || case when ok then '' else ' -- ' || left(coalesce(detail, ''), 900) end, E'\n' order by t_res.n) into v from t_res;
  raise exception E'PAYMENT_NOTICE_TESTS % of % passed (% failed)\n%', n - f, n, f, v; end $$;
