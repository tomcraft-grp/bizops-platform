-- Tests for 20261218110000_message_dates_dmy.sql, run after the migration in ONE transaction that always rolls back (scripts/run-message-dates-sql-tests.sh).
-- There is no real preorder yet, so one real order gets a pick-up time inside the transaction (its triggers are off for that update, and the rollback
-- puts everything back). Nothing is queued or sent.
create temp table t_res (n serial, test text, ok boolean, detail text);
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;

select pg_temp.chk('D1 a report date is DD/MM/YYYY', public.report_th_date('2026-12-08') = '08/12/2026', public.report_th_date('2026-12-08'));
select pg_temp.chk('D2 the year is there even when the caller asked for none', public.report_th_date('2026-01-05', false) = '05/01/2026', public.report_th_date('2026-01-05', false));
select pg_temp.chk('D3 daily label', public.report_period('daily', 'previous', '2026-12-09 01:00+00') ->> 'label' = 'วันที่ 08/12/2026',
  public.report_period('daily', 'previous', '2026-12-09 01:00+00') ->> 'label');
select pg_temp.chk('D4 weekly label: Monday to Sunday, both with the year', public.report_period('weekly', 'previous', '2026-12-09 01:00+00') ->> 'label' = 'สัปดาห์ 30/11/2026 – 06/12/2026',
  public.report_period('weekly', 'previous', '2026-12-09 01:00+00') ->> 'label');
select pg_temp.chk('D5 a week across the new year', public.report_period('weekly', 'previous', '2027-01-02 01:00+00') ->> 'label' = 'สัปดาห์ 21/12/2026 – 27/12/2026',
  public.report_period('weekly', 'previous', '2027-01-02 01:00+00') ->> 'label');
select pg_temp.chk('D6 monthly label keeps the Thai month name', public.report_period('monthly', 'previous', '2026-12-01 02:00+00') ->> 'label' = 'เดือน พฤศจิกายน 2026',
  public.report_period('monthly', 'previous', '2026-12-01 02:00+00') ->> 'label');

alter table public.shop_orders disable trigger user;
update public.shop_orders set order_type = 'preorder', pickup_at = '2027-01-08 03:05+00' where id = (select id from public.shop_orders where fulfilment = 'pickup' order by created_at limit 1);
alter table public.shop_orders enable trigger user;
select pg_temp.chk('D7 preorder message: pick-up DD/MM/YYYY HH:mm, Bangkok',
  public.preorder_msg('placed', (select id from public.shop_orders where pickup_at = '2027-01-08 03:05+00' limit 1)) like '% นัดรับ 08/01/2027 10:05 น. รอร้านยืนยัน',
  public.preorder_msg('placed', (select id from public.shop_orders where pickup_at = '2027-01-08 03:05+00' limit 1)));
select pg_temp.chk('D8 reschedule message: new and old time both DD/MM/YYYY',
  public.preorder_msg('rescheduled_by_shop', (select id from public.shop_orders where pickup_at = '2027-01-08 03:05+00' limit 1), '{"from":"2027-01-07 23:30+00"}')
    like '% เป็น 08/01/2027 10:05 น. (เดิม 08/01/2027 06:30 น.)',
  public.preorder_msg('rescheduled_by_shop', (select id from public.shop_orders where pickup_at = '2027-01-08 03:05+00' limit 1), '{"from":"2027-01-07 23:30+00"}'));
select pg_temp.chk('D9 grants unchanged: only the server roles may run them',
  not has_function_privilege('anon', 'public.preorder_msg(text,uuid,jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.preorder_msg(text,uuid,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.report_th_date(date,boolean)', 'execute') and not has_function_privilege('authenticated', 'public.report_th_date(date,boolean)', 'execute'));

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'MESSAGE_DATES_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
