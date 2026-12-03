-- Tests for 20261204120000_notify_on_demand.sql, run after the migration in ONE transaction that always rolls back (scripts/run-notify-on-demand-sql-tests.sh).
-- Real data: the live queues (all sent at writing time), the live preorder switch (off). Every row, setting and job changed here disappears with the rollback,
-- and so do the dispatcher kicks the inserts request (pg_net queue rows).
create temp table t_res (n serial, test text, ok boolean, detail text);
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.job(p_name text) returns text language sql as $$ select coalesce((select schedule || ' | ' || command from cron.job where jobname = p_name), 'none') $$;
create or replace function pg_temp.pending(p_q text) returns boolean language plpgsql as $$ declare r boolean; begin
  execute format('select exists (select 1 from public.%I where status in (''queued'', ''sending'', ''failed''))', p_q) into r; return r; end $$;

-- right after the migration: a watch job exists exactly when something is unfinished; the sweep follows the switch
select pg_temp.chk('M1 LINE job exists only if something is unfinished', (pg_temp.job('line-dispatch') <> 'none') = pg_temp.pending('line_outbox'), pg_temp.job('line-dispatch'));
select pg_temp.chk('M2 Telegram job exists only if something is unfinished', (pg_temp.job('tg-dispatch') <> 'none') = pg_temp.pending('tg_outbox'), pg_temp.job('tg-dispatch'));
select pg_temp.chk('M3 preorder sweep follows the live switch', pg_temp.job('preorder-sweep') =
  case when (select enabled from public.preorder_settings where id) then '*/30 * * * * | select public.preorder_sweep()' else '0 */3 * * * | select public.preorder_sweep()' end, pg_temp.job('preorder-sweep'));

-- LINE: idle -> new message arms the job -> sent -> the next run removes the job
update public.line_outbox set status = 'sent' where status in ('queued', 'sending', 'failed');
select public.line_watch();
select pg_temp.chk('L1 idle: no LINE job', pg_temp.job('line-dispatch') = 'none', pg_temp.job('line-dispatch'));
insert into public.line_outbox (event, target_type, target_id, payload) values ('order_status', 'group', 'notify-on-demand-test', '{}'::jsonb);
select pg_temp.chk('L2 a new message arms the job every 10 minutes', pg_temp.job('line-dispatch') = '*/10 * * * * | select public.line_watch()', pg_temp.job('line-dispatch'));
select pg_temp.chk('L3 the new message is still kicked at once (dispatcher request queued)', exists (select 1 from net.http_request_queue where url like '%/functions/v1/line-dispatch'));
select public.line_watch();
select pg_temp.chk('L4 a run while the message is unfinished keeps the job', pg_temp.job('line-dispatch') <> 'none');
update public.line_outbox set status = 'failed', next_attempt_at = now() + interval '5 minutes' where target_id = 'notify-on-demand-test';
select public.line_watch();
select pg_temp.chk('L5 a failed send waiting for its retry keeps the job', pg_temp.job('line-dispatch') <> 'none');
update public.line_outbox set status = 'sent' where target_id = 'notify-on-demand-test';
select public.line_watch();
select pg_temp.chk('L6 all sent: the run removes the job', pg_temp.job('line-dispatch') = 'none', pg_temp.job('line-dispatch'));
update public.line_outbox set status = 'queued', next_attempt_at = now() where target_id = 'notify-on-demand-test';   -- what "Send again" in Settings does
select pg_temp.chk('L7 a resend arms the job again', pg_temp.job('line-dispatch') = '*/10 * * * * | select public.line_watch()', pg_temp.job('line-dispatch'));
update public.line_outbox set status = 'dead' where target_id = 'notify-on-demand-test';
select public.line_watch();
select pg_temp.chk('L8 a message given up on (dead) does not keep the job', pg_temp.job('line-dispatch') = 'none', pg_temp.job('line-dispatch'));

-- Telegram: the same
update public.tg_outbox set status = 'sent' where status in ('queued', 'sending', 'failed');
select public.tg_watch();
select pg_temp.chk('T1 idle: no Telegram job', pg_temp.job('tg-dispatch') = 'none', pg_temp.job('tg-dispatch'));
insert into public.tg_outbox (event, target_type, target_id, payload) values ('order_status', 'group', 'notify-on-demand-test', '{}'::jsonb);
select pg_temp.chk('T2 a new message arms the job every 10 minutes', pg_temp.job('tg-dispatch') = '*/10 * * * * | select public.tg_watch()', pg_temp.job('tg-dispatch'));
select pg_temp.chk('T3 the new message is still kicked at once', exists (select 1 from net.http_request_queue where url like '%/functions/v1/tg-dispatch'));
update public.tg_outbox set status = 'failed', next_attempt_at = now() + interval '5 minutes' where target_id = 'notify-on-demand-test';
select public.tg_watch();
select pg_temp.chk('T4 a failed send waiting for its retry keeps the job', pg_temp.job('tg-dispatch') <> 'none');
update public.tg_outbox set status = 'sent' where target_id = 'notify-on-demand-test';
select public.tg_watch();
select pg_temp.chk('T5 all sent: the run removes the job', pg_temp.job('tg-dispatch') = 'none', pg_temp.job('tg-dispatch'));

-- preorder sweep: switching preorders on and off changes the schedule at once
update public.preorder_settings set enabled = true where id;
select pg_temp.chk('P1 preorders on: sweep every 30 minutes', pg_temp.job('preorder-sweep') = '*/30 * * * * | select public.preorder_sweep()', pg_temp.job('preorder-sweep'));
update public.preorder_settings set enabled = false where id;
select pg_temp.chk('P2 preorders off: sweep every 3 hours', pg_temp.job('preorder-sweep') = '0 */3 * * * | select public.preorder_sweep()', pg_temp.job('preorder-sweep'));
update public.preorder_settings set reminder_minutes = reminder_minutes where id;
select pg_temp.chk('P3 saving other settings leaves the schedule alone', pg_temp.job('preorder-sweep') = '0 */3 * * * | select public.preorder_sweep()');

-- nobody outside the database can call the new functions; no stray jobs
select pg_temp.chk('S1 clients cannot call the watch functions', not has_function_privilege('authenticated', 'public.line_watch()', 'execute') and not has_function_privilege('anon', 'public.tg_watch_arm()', 'execute')
  and not has_function_privilege('authenticated', 'public.preorder_sweep_cadence()', 'execute'));
select pg_temp.chk('S2 only the known jobs exist', not exists (select 1 from cron.job where jobname not in ('line-dispatch', 'tg-dispatch', 'preorder-sweep')), (select string_agg(jobname, ', ') from cron.job));

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'NOTIFY_ON_DEMAND_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
