-- Tests for 20261209100000_report_schedules.sql, run after the migration in ONE transaction that always rolls back (scripts/run-report-schedules-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN, A = a real ADMIN (when there is one), U = a real USER. LINE / Telegram queue rows written here vanish with the rollback:
-- pg_net only sends what was committed, so nothing reaches a group.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.as_user(uid text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return ''; exception when others then return sqlerrm; end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('A', (select id::text from public.profiles where role = 'ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('U', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
select pg_temp.chk('F0 fixtures: an owner and a customer', pg_temp.c('S') is not null and pg_temp.c('U') is not null);
-- the channels as they are live (LINE on with a group, Telegram on with a group): both ready for these tests
update public.line_settings set enabled = true, group_id = coalesce(group_id, 'Ctestgroup');
update public.tg_settings set enabled = true, group_chat_id = coalesce(group_chat_id, '-100123');

-- periods (Bangkok calendar)
select pg_temp.chk('P1 daily, previous: yesterday 00:00–24:00 Bangkok', public.report_period('daily', 'previous', '2026-12-09 01:00+00') @> '{"key":"2026-12-08","label":"วันที่ 8 ธ.ค. 2026"}'
  and (public.report_period('daily', 'previous', '2026-12-09 01:00+00') ->> 'from')::timestamptz = '2026-12-07 17:00+00' and (public.report_period('daily', 'previous', '2026-12-09 01:00+00') ->> 'to')::timestamptz = '2026-12-08 17:00+00',
  public.report_period('daily', 'previous', '2026-12-09 01:00+00')::text);
select pg_temp.chk('P2 just after Bangkok midnight it is already the next day', public.report_period('daily', 'previous', '2026-12-08 17:30+00') ->> 'key' = '2026-12-08');
select pg_temp.chk('P3 daily, current: today up to the send time', public.report_period('daily', 'current', '2026-12-09 14:00+00') ->> 'key' = '2026-12-09'
  and (public.report_period('daily', 'current', '2026-12-09 14:00+00') ->> 'to')::timestamptz = '2026-12-09 14:00+00' and public.report_period('daily', 'current', '2026-12-09 14:00+00') ->> 'label' like '%(ถึง 21:00 น.)');
select pg_temp.chk('P4 weekly, previous: last Monday to Sunday', public.report_period('weekly', 'previous', '2026-12-09 01:00+00') @> '{"key":"2026-W49","from_date":"2026-11-30","to_date":"2026-12-07"}',
  public.report_period('weekly', 'previous', '2026-12-09 01:00+00')::text);
select pg_temp.chk('P5 monthly, previous: last month, Thai month name', public.report_period('monthly', 'previous', '2026-12-01 02:00+00') @> '{"key":"2026-11","label":"เดือน พฤศจิกายน 2026"}');
select pg_temp.chk('P6 January''s previous month is last December', public.report_period('monthly', 'previous', '2027-01-01 02:00+00') ->> 'key' = '2026-12');

-- the owner creates schedules; the job follows
set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('d', public.report_admin_save('{"name":"สรุปเมื่อวาน","frequency":"daily","covers":"previous","hour":8,"sections":["sales","payments","expenses","bank","activity"],"send_line":true,"send_telegram":true}')::text);
select pg_temp.chk('S1 a daily schedule is saved, with when in words', pg_temp.c('d')::jsonb ->> 'when_text' = 'ทุกวัน เวลา 08:00 น.' and (pg_temp.c('d')::jsonb ->> 'active')::boolean, pg_temp.c('d'));
select pg_temp.put('w', public.report_admin_save('{"name":"สรุปสัปดาห์","frequency":"weekly","weekday":1,"hour":9,"sections":["sales"],"send_line":true}')::text);
select pg_temp.chk('S2 weekly: the day in words', pg_temp.c('w')::jsonb ->> 'when_text' = 'ทุกวันจันทร์ เวลา 09:00 น.');
select pg_temp.chk('S3 refusals: no name, bad hour, weekly without a day, no part, no channel, unknown part', pg_temp.err('select public.report_admin_save(''{"name":"","frequency":"daily","hour":8,"sections":["sales"],"send_line":true}'')') like 'REPORT_BAD_NAME%'
  and pg_temp.err('select public.report_admin_save(''{"name":"x","frequency":"daily","hour":24,"sections":["sales"],"send_line":true}'')') like 'REPORT_BAD_HOUR%'
  and pg_temp.err('select public.report_admin_save(''{"name":"x","frequency":"weekly","hour":8,"sections":["sales"],"send_line":true}'')') like 'REPORT_BAD_WEEKDAY%'
  and pg_temp.err('select public.report_admin_save(''{"name":"x","frequency":"daily","hour":8,"sections":[],"send_line":true}'')') like 'REPORT_BAD_SECTIONS%'
  and pg_temp.err('select public.report_admin_save(''{"name":"x","frequency":"daily","hour":8,"sections":["sales"]}'')') like 'REPORT_NO_CHANNEL%'
  and pg_temp.err('select public.report_admin_save(''{"name":"x","frequency":"daily","hour":8,"sections":["pos"],"send_line":true}'')') like 'REPORT_BAD_SECTIONS%'
  and pg_temp.err('select public.report_admin_save(''{"name":"x","frequency":"monthly","month_day":31,"hour":8,"sections":["sales"],"send_line":true}'')') like 'REPORT_BAD_MONTH_DAY%');
reset role;
select pg_temp.chk('J1 the job runs only at the hours needed (UTC 01 and 02 for 08:00 and 09:00 Bangkok)', (select schedule from cron.job where jobname = 'report-schedule') = '1 1,2 * * *',
  (select schedule from cron.job where jobname = 'report-schedule'));
select pg_temp.chk('J2 the change is in the activity log (settings history)', exists (select 1 from public.settings_changes where table_name = 'report_schedules' and op = 'INSERT' and actor = pg_temp.c('S')::uuid));

-- the runner: on time, once
select pg_temp.put('n0', (select count(*)::text from public.report_runs));
select pg_temp.chk('R1 before 08:00 nothing is due', public.report_run_due('2026-12-09 00:30+00') = 0);
select pg_temp.chk('R2 at 08:01 the daily one goes (the weekly one is Monday)', public.report_run_due('2026-12-09 01:01+00') = 1);
select pg_temp.put('run', (select to_jsonb(r)::text from public.report_runs r order by created_at desc limit 1));
select pg_temp.chk('R3 the run: yesterday, queued to LINE and Telegram', pg_temp.c('run')::jsonb ->> 'period_key' = '2026-12-08' and pg_temp.c('run')::jsonb ->> 'status' = 'queued'
  and pg_temp.c('run')::jsonb ->> 'line_outbox_id' is not null and pg_temp.c('run')::jsonb ->> 'tg_outbox_id' is not null, pg_temp.c('run'));
select pg_temp.chk('R4 the queue rows carry the text, event report, to the admin groups', exists (select 1 from public.line_outbox where id = (pg_temp.c('run')::jsonb ->> 'line_outbox_id')::uuid and event = 'report'
  and target_type = 'group' and payload ->> 'text' = pg_temp.c('run')::jsonb ->> 'message') and exists (select 1 from public.tg_outbox where id = (pg_temp.c('run')::jsonb ->> 'tg_outbox_id')::uuid and event = 'report'));
select pg_temp.chk('R5 running again (cron twice, a retry) sends nothing more', public.report_run_due('2026-12-09 01:01+00') = 0 and public.report_run_due('2026-12-09 05:00+00') = 0
  and (select count(*) from public.report_runs) = pg_temp.c('n0')::int + 1);
select pg_temp.chk('R6 missed by more than 6 hours: not sent late', public.report_run_due('2026-12-10 08:00+00') = 0);
select pg_temp.put('r7', public.report_run_due('2026-12-10 01:05+00')::text);
select pg_temp.chk('R7 the next day at its hour: sent for that day', pg_temp.c('r7') = '1' and exists (select 1 from public.report_runs where period_key = '2026-12-09'), pg_temp.c('r7'));
select pg_temp.put('r8', public.report_run_due('2026-12-14 02:01+00')::text);
select pg_temp.chk('R8 Monday 09:00: the weekly one covers last week (and the daily one its day)', pg_temp.c('r8') = '2' and exists (select 1 from public.report_runs where period_key = '2026-W50'), pg_temp.c('r8'));
select pg_temp.chk('R9 a duplicate period is refused by the database itself', pg_temp.err(format('insert into public.report_runs (schedule_id, trigger, period_key, period_from, period_to, period_label, status, message) values (%L, ''schedule'', ''2026-12-08'', now(), now(), ''x'', ''queued'', ''x'')',
  pg_temp.c('d')::jsonb ->> 'id')) like '%duplicate key%');
select pg_temp.chk('R10 the history cannot be changed or deleted', pg_temp.err('update public.report_runs set message = ''x''') like 'REPORT_RUNS_APPEND_ONLY%' and pg_temp.err('delete from public.report_runs') like 'REPORT_RUNS_APPEND_ONLY%');

-- the message
select pg_temp.put('msg', pg_temp.c('run')::jsonb ->> 'message');
select pg_temp.chk('M1 title, period and every chosen part', pg_temp.c('msg') like '📊 สรุปเมื่อวาน' || E'\n' || 'วันที่ 8 ธ.ค. 2026%' and pg_temp.c('msg') like '%🛒 ร้านออนไลน์%' and pg_temp.c('msg') like '%💰 รับเงิน%'
  and pg_temp.c('msg') like '%🧾 รายจ่าย%' and pg_temp.c('msg') like '%🏦 ธนาคารและเงินสด%' and pg_temp.c('msg') like '%🔐 กิจกรรม%', left(pg_temp.c('msg'), 400));
select pg_temp.chk('M2 says the figures are server data only (no POS, stock, ledger)', pg_temp.c('msg') like '%ไม่รวมยอดขายหน้าร้าน (POS) สต็อก และงบบัญชีที่เก็บในเครื่อง%');
select pg_temp.chk('M3 the online orders of the day match the orders table', pg_temp.c('msg') like '%ออเดอร์ ' || (select count(*) from public.shop_orders where status <> 'cancelled' and created_at >= '2026-12-07 17:00+00' and created_at < '2026-12-08 17:00+00') || ' รายการ ยอดรวม '
  || public.report_baht((select sum(total) from public.shop_orders where status <> 'cancelled' and created_at >= '2026-12-07 17:00+00' and created_at < '2026-12-08 17:00+00')) || ' บาท%');
-- a month with real orders, payments and expenses: the figures equal the tables'
select pg_temp.put('nov', public.report_text('t', array['sales', 'payments', 'expenses', 'bank'], public.report_period('monthly', 'previous', '2026-12-01 02:00+00')));
select pg_temp.chk('M4 November online orders and total', pg_temp.c('nov') like '%ออเดอร์ ' || (select count(*) from public.shop_orders where status <> 'cancelled' and created_at >= '2026-10-31 17:00+00' and created_at < '2026-11-30 17:00+00')
  || ' รายการ ยอดรวม ' || public.report_baht((select sum(total) from public.shop_orders where status <> 'cancelled' and created_at >= '2026-10-31 17:00+00' and created_at < '2026-11-30 17:00+00')) || ' บาท%', left(pg_temp.c('nov'), 300));
select pg_temp.chk('M5 November receipts', pg_temp.c('nov') like '%รับชำระ ' || (select count(*) from public.finance_receipts where status = 'posted' and received_at >= '2026-10-31 17:00+00' and received_at < '2026-11-30 17:00+00') || ' รายการ '
  || public.report_baht((select sum(amount) from public.finance_receipts where status = 'posted' and received_at >= '2026-10-31 17:00+00' and received_at < '2026-11-30 17:00+00')) || ' บาท%');
select pg_temp.chk('M6 November expenses', pg_temp.c('nov') like '%' || E'\n' || '• ' || (select count(*) from public.expense_claims where expense_date >= '2026-11-01' and expense_date < '2026-12-01' and status in ('submitted', 'approved', 'posted'))
  || ' รายการ ' || public.report_baht((select sum(amount_paid) from public.expense_claims where expense_date >= '2026-11-01' and expense_date < '2026-12-01' and status in ('submitted', 'approved', 'posted'))) || ' บาท%');
select pg_temp.chk('M7 what is owed comes from the receivables'' own state function', pg_temp.c('nov') like '%ใบแจ้งหนี้ค้างชำระ ' || (select count(*) from public.finance_invoices i where status = 'open' and (public.finance_invoice_state_raw(i.id) ->> 'outstanding')::numeric > 0) || ' ใบ%');
select pg_temp.chk('M8 each active bank account with its book balance', (select bool_and(pg_temp.c('nov') like '%' || coalesce(nullif(btrim(b.display_name), ''), b.bank_name_th, b.code) || ' ' || public.report_baht(coalesce(bb.balance, 0)) || ' บาท%')
  from public.finance_bank_accounts b left join public.finance_bank_balances bb on bb.bank_account_id = b.id where b.active));
select pg_temp.chk('M9 only the chosen parts', position('🛒' in public.report_text('t', array['activity'], public.report_period('daily', 'previous', now()))) = 0);

-- channels not ready: recorded as skipped, with the reason
update public.line_settings set enabled = false;
update public.tg_settings set enabled = false;
set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('now1', public.report_send_now((pg_temp.c('d')::jsonb ->> 'id')::uuid)::text);
reset role;
select pg_temp.chk('K1 LINE and Telegram off: nothing queued, skipped, the reason in Thai', pg_temp.c('now1')::jsonb ->> 'status' = 'skipped' and pg_temp.c('now1')::jsonb ->> 'note' = 'LINE ปิดอยู่ · Telegram ปิดอยู่', pg_temp.c('now1'));
update public.line_settings set enabled = true;
set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('now2', public.report_send_now((pg_temp.c('d')::jsonb ->> 'id')::uuid)::text);
select pg_temp.chk('K2 Send now goes even for a period already sent (it is a test), to the ready channel only', pg_temp.c('now2')::jsonb ->> 'status' = 'queued' and pg_temp.c('now2')::jsonb ->> 'note' = 'Telegram ปิดอยู่');
select pg_temp.chk('K3 the list shows schedules, runs with each channel''s queue status, and the channels', jsonb_array_length(public.report_admin_list() -> 'schedules') >= 2
  and (public.report_admin_list() -> 'runs' -> 0 -> 'line' ->> 'status') in ('queued', 'sending', 'sent', 'failed') and (public.report_admin_list() -> 'channels' ->> 'line')::boolean
  and (public.report_admin_list() ->> 'can_edit')::boolean);
select pg_temp.put('runs_before_preview', jsonb_array_length(public.report_admin_list() -> 'runs')::text);
select pg_temp.chk('K4 preview: the text of a draft, nothing sent', public.report_preview('{"name":"ลอง","frequency":"daily","covers":"current","sections":["sales"]}') ->> 'text' like '📊 ลอง%'
  and jsonb_array_length(public.report_admin_list() -> 'runs') = pg_temp.c('runs_before_preview')::int);
select pg_temp.chk('K5 switching off a schedule; the job is removed when none is on', (public.report_admin_set_active((pg_temp.c('d')::jsonb ->> 'id')::uuid, false) ->> 'active')::boolean = false
  and (public.report_admin_set_active((pg_temp.c('w')::jsonb ->> 'id')::uuid, false) ->> 'active')::boolean = false);
reset role;
select pg_temp.chk('K6 no schedule on: no job (no log lines)', not exists (select 1 from cron.job where jobname = 'report-schedule'));
select pg_temp.chk('K7 a switched-off schedule is never sent', public.report_run_due('2026-12-11 01:05+00') = 0);

-- who may do what
set local role authenticated; select pg_temp.as_user(pg_temp.c('U'));
select pg_temp.chk('X1 a customer can neither read nor change', pg_temp.err('select public.report_admin_list()') like 'REPORT_NOT_ALLOWED%' and pg_temp.err('select public.report_preview(''{"sections":["sales"]}'')') like 'REPORT_NOT_ALLOWED%');
select pg_temp.chk('X2 nor read the tables directly', pg_temp.err('select count(*) from public.report_runs') like '%permission denied%' and pg_temp.err('select count(*) from public.report_schedules') like '%permission denied%');
reset role;
set local role authenticated; select pg_temp.as_user(coalesce(pg_temp.c('A'), pg_temp.c('U')));
select pg_temp.put('x3list', pg_temp.err('select public.report_admin_list()'));
select pg_temp.put('x3save', pg_temp.err('select public.report_admin_save(''{"name":"x","frequency":"daily","hour":8,"sections":["sales"],"send_line":true}'')'));
select pg_temp.put('x3send', pg_temp.err(format('select public.report_send_now(%L)', pg_temp.c('d')::jsonb ->> 'id')));
reset role;
select pg_temp.chk('X3 a manager reads but cannot change or send', pg_temp.c('A') is null or (pg_temp.c('x3list') = '' and pg_temp.c('x3save') like 'REPORT_NOT_ALLOWED%' and pg_temp.c('x3send') like 'REPORT_NOT_ALLOWED%'),
  coalesce(pg_temp.c('A'), 'no ADMIN profile') || ' / ' || pg_temp.c('x3list') || ' / ' || pg_temp.c('x3save'));
select pg_temp.chk('X4 anon can call nothing; the runner is not callable by a user', not has_function_privilege('anon', 'public.report_admin_list()', 'execute')
  and not has_function_privilege('authenticated', 'public.report_run_due(timestamptz)', 'execute') and not has_function_privilege('authenticated', 'public.report_send(uuid, text, timestamptz)', 'execute'));
select pg_temp.chk('X5 RLS on both tables', (select bool_and(relrowsecurity) from pg_class where oid in ('public.report_schedules'::regclass, 'public.report_runs'::regclass)));

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'REPORT_SCHEDULES_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
