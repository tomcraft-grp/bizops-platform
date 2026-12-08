-- Scheduled reports (phase 3 of separating Reports / Report scheduler / Activity log / Settings, owner 2026-12-08/09): a summary of the business sent by
-- itself to the LINE and / or Telegram admin group, daily, weekly or monthly at a chosen Bangkok hour. Owner's decisions: SERVER data only (the online
-- shop, payments, expenses, bank and cash books, the activity log; POS sales, stock and the ledger live in each browser and are not in it), LINE and
-- Telegram only (no e-mail).
--   report_schedules   what to send, when, to which channels; switched off, never deleted (its history stays). Every change is in the activity log
--                      (settings_changes trigger). Only a SUPER_ADMIN changes them; ADMIN / SUPER_ADMIN read.
--   report_runs        append-only history: one row per sent period (a unique index makes a period go out ONCE, whatever runs twice), the exact text
--                      sent, and the LINE / Telegram queue rows, whose status (sent, retrying, failed) is the delivery result.
--   report_text        the message, read-only over the server tables. Nothing here writes to orders, payments, expenses, the bank or the ledger, and
--                      nothing recomputes an accounting figure: what is owed comes from finance_invoice_state_raw, balances from the bank / cash books.
--   report_run_due     the runner. A pg_cron job "report-schedule" exists ONLY while a schedule is on, and runs ONLY at the hours schedules need
--                      (keeps the log volume down, see 20261204120000_notify_on_demand). A period missed by up to 6 hours is still sent.
--   Delivery: the existing LINE / Telegram queues (retries every 10 minutes, the delivery logs, "send again"); new event "report" (line-dispatch and
--   tg-dispatch render it as plain text).
-- Rollback: supabase/rollbacks/20261209100000_report_schedules_down.sql.

-- ------------------------------------------------------------------------------------------------------------------------- the queues take "report"
alter table public.line_outbox drop constraint line_outbox_event_check;
alter table public.line_outbox add constraint line_outbox_event_check
  check (event = any (array['order_new', 'slip_new', 'order_status', 'payment_issue', 'customer_notify', 'preorder', 'report']));
alter table public.tg_outbox drop constraint tg_outbox_event_check;
alter table public.tg_outbox add constraint tg_outbox_event_check
  check (event = any (array['order_new', 'slip_new', 'order_status', 'payment_issue', 'preorder', 'report']));

-- ------------------------------------------------------------------------------------------------------------------------------------- the tables
create table public.report_schedules (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  frequency text not null check (frequency in ('daily', 'weekly', 'monthly')),
  covers text not null default 'previous' check (covers in ('previous', 'current')),    -- the last whole day / week / month, or this one up to the send time
  hour integer not null check (hour between 0 and 23),                                  -- Bangkok time
  weekday integer check (weekday between 1 and 7),                                      -- weekly: 1 = Monday … 7 = Sunday
  month_day integer check (month_day between 1 and 28),                                 -- monthly: 1 to 28, so every month has it
  sections text[] not null check (cardinality(sections) between 1 and 5 and sections <@ array['sales', 'payments', 'expenses', 'bank', 'activity']),
  send_line boolean not null default true,
  send_telegram boolean not null default false,
  active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint report_schedules_weekday check ((frequency = 'weekly') = (weekday is not null)),
  constraint report_schedules_month_day check ((frequency = 'monthly') = (month_day is not null)),
  constraint report_schedules_channel check (send_line or send_telegram)
);
alter table public.report_schedules enable row level security;                  -- no policy: read and written only through the functions below
revoke all on public.report_schedules from public, anon, authenticated;
create trigger settings_change_log after insert or update or delete on public.report_schedules for each row execute function public.settings_change_log();

create table public.report_runs (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.report_schedules (id) on delete restrict,
  trigger text not null check (trigger in ('schedule', 'manual')),
  period_key text not null,
  period_from timestamptz not null,
  period_to timestamptz not null,
  period_label text not null,
  status text not null check (status in ('queued', 'skipped')),                      -- skipped: no channel was ready (the note says why)
  message text not null,
  note text,
  line_outbox_id uuid,
  tg_outbox_id uuid,
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index report_runs_once on public.report_runs (schedule_id, period_key) where trigger = 'schedule';   -- a period goes out once
create index report_runs_created_idx on public.report_runs (created_at desc);
alter table public.report_runs enable row level security;
revoke all on public.report_runs from public, anon, authenticated;
create or replace function public.report_runs_append_only() returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'REPORT_RUNS_APPEND_ONLY: the report history cannot be changed or deleted' using errcode = '42501';
end $$;
create trigger report_runs_no_update before update or delete on public.report_runs for each row execute function public.report_runs_append_only();
create trigger report_runs_no_truncate before truncate on public.report_runs for each statement execute function public.report_runs_append_only();

-- ----------------------------------------------------------------------------------------------------------------------------- words and numbers
create or replace function public.report_th_date(p date, p_year boolean default true) returns text language sql immutable set search_path = public as $$
  select extract(day from p)::int || ' ' || (array['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'])[extract(month from p)::int]
         || case when p_year then ' ' || extract(year from p)::int else '' end
$$;
create or replace function public.report_baht(p numeric) returns text language sql immutable set search_path = public as $$
  select to_char(coalesce(p, 0), 'FM999,999,999,990.00')
$$;
create or replace function public.report_when_text(s public.report_schedules) returns text language sql immutable set search_path = public as $$
  select case s.frequency when 'daily' then 'ทุกวัน' when 'weekly' then 'ทุกวัน' || (array['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์'])[s.weekday]
                          else 'ทุกวันที่ ' || s.month_day || ' ของเดือน' end || ' เวลา ' || lpad(s.hour::text, 2, '0') || ':00 น.'
$$;

-- The period a report covers when it is sent at p_at (Bangkok calendar). previous = the last whole day / week (Mon–Sun) / month; current = this one,
-- up to p_at. key identifies the period (one send per schedule and key).
create or replace function public.report_period(p_frequency text, p_covers text, p_at timestamptz) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  d date := (p_at at time zone 'Asia/Bangkok')::date;
  s date; e date; k text; lbl text; v_to timestamptz;
  prev boolean := coalesce(p_covers, 'previous') = 'previous';
begin
  if p_frequency = 'daily' then
    s := case when prev then d - 1 else d end; e := s + 1; k := to_char(s, 'YYYY-MM-DD');
    lbl := 'วันที่ ' || public.report_th_date(s);
  elsif p_frequency = 'weekly' then
    s := date_trunc('week', d)::date - case when prev then 7 else 0 end; e := s + 7; k := to_char(s, 'IYYY-"W"IW');
    lbl := 'สัปดาห์ ' || public.report_th_date(s, extract(year from s) <> extract(year from e - 1)) || ' – ' || public.report_th_date(e - 1);
  elsif p_frequency = 'monthly' then
    s := (date_trunc('month', d) - case when prev then interval '1 month' else interval '0 days' end)::date; e := (s + interval '1 month')::date; k := to_char(s, 'YYYY-MM');
    lbl := 'เดือน ' || (array['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'])[extract(month from s)::int]
           || ' ' || extract(year from s)::int;
  else
    raise exception 'REPORT_BAD_FREQUENCY: daily, weekly or monthly' using errcode = '22023';
  end if;
  v_to := e::timestamp at time zone 'Asia/Bangkok';
  if not prev then
    v_to := least(v_to, p_at);
    lbl := lbl || ' (ถึง ' || to_char(p_at at time zone 'Asia/Bangkok', 'HH24:MI') || ' น.)';
  end if;
  return jsonb_build_object('key', k, 'from', s::timestamp at time zone 'Asia/Bangkok', 'to', v_to, 'from_date', s, 'to_date', case when prev then e else least(e, d + 1) end, 'label', lbl);
end $$;

-- ------------------------------------------------------------------------------------------------------------------------------------- the message
create or replace function public.report_text(p_title text, p_sections text[], p_period jsonb) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_from timestamptz := (p_period ->> 'from')::timestamptz;
  v_to timestamptz := (p_period ->> 'to')::timestamptz;
  d_from date := (p_period ->> 'from_date')::date;
  d_to date := (p_period ->> 'to_date')::date;                                     -- exclusive
  t text; n1 bigint; n2 bigint; n3 bigint; a1 numeric; a2 numeric; x text; r record; v_url text;
begin
  t := '📊 ' || btrim(p_title) || E'\n' || (p_period ->> 'label');

  if 'sales' = any (p_sections) then
    select count(*) filter (where status <> 'cancelled'), sum(total) filter (where status <> 'cancelled'), count(*) filter (where status = 'cancelled')
      into n1, a1, n2 from public.shop_orders where created_at >= v_from and created_at < v_to;
    t := t || E'\n\n🛒 ร้านออนไลน์' || E'\n• ออเดอร์ ' || n1 || ' รายการ ยอดรวม ' || public.report_baht(a1) || ' บาท';
    if n2 > 0 then t := t || E'\n• ยกเลิก ' || n2 || ' รายการ'; end if;
    select string_agg(name || ' ×' || trim_scale(q)::text, ', ' order by q desc, name) into x
      from (select i.name, sum(i.qty)::numeric q from public.shop_order_items i join public.shop_orders o on o.id = i.order_id
             where o.created_at >= v_from and o.created_at < v_to and o.status <> 'cancelled' group by i.name order by 2 desc, 1 limit 3) top;
    if x is not null then t := t || E'\n• ขายดี: ' || x; end if;
    select count(*) filter (where status = 'new'), count(*) filter (where status in ('confirmed', 'preparing', 'packed', 'ready', 'shipped')) into n1, n2 from public.shop_orders;
    t := t || E'\n• ตอนนี้: รอรับออเดอร์ ' || n1 || ' · กำลังดำเนินการ ' || n2;
  end if;

  if 'payments' = any (p_sections) then
    select count(*), sum(amount) into n1, a1 from public.finance_receipts where status = 'posted' and received_at >= v_from and received_at < v_to;
    select count(*) into n2 from public.finance_payment_evidence where status = 'submitted';
    select count(*), sum(o) into n3, a2 from (select (public.finance_invoice_state_raw(id) ->> 'outstanding')::numeric o from public.finance_invoices where status = 'open') s where o > 0;
    t := t || E'\n\n💰 รับเงิน' || E'\n• รับชำระ ' || n1 || ' รายการ ' || public.report_baht(a1) || ' บาท'
           || E'\n• ตอนนี้: สลิปรอตรวจ ' || n2 || ' ใบ · ใบแจ้งหนี้ค้างชำระ ' || n3 || ' ใบ รวม ' || public.report_baht(a2) || ' บาท';
  end if;

  if 'expenses' = any (p_sections) then
    select count(*), sum(amount_paid) into n1, a1 from public.expense_claims
     where expense_date >= d_from and expense_date < d_to and status in ('submitted', 'approved', 'posted');
    select string_agg(nm || ' ' || public.report_baht(a), ', ' order by a desc, nm) into x
      from (select coalesce(c.name_th, c.name_en, 'อื่น ๆ') nm, sum(e.amount_paid) a from public.expense_claims e left join public.expense_categories c on c.id = e.category_id
             where e.expense_date >= d_from and e.expense_date < d_to and e.status in ('submitted', 'approved', 'posted') group by 1 order by 2 desc, 1 limit 3) top;
    select count(*) filter (where status = 'submitted'), count(*) filter (where status = 'approved') into n2, n3 from public.expense_claims;
    t := t || E'\n\n🧾 รายจ่าย' || E'\n• ' || n1 || ' รายการ ' || public.report_baht(a1) || ' บาท';
    if x is not null then t := t || E'\n• มากที่สุด: ' || x; end if;
    t := t || E'\n• ตอนนี้: รออนุมัติ ' || n2 || ' · อนุมัติแล้วรอลงบัญชี ' || n3;
  end if;

  if 'bank' = any (p_sections) then
    t := t || E'\n\n🏦 ธนาคารและเงินสด (ยอดคงเหลือตอนนี้)';
    n1 := 0;
    for r in select coalesce(nullif(btrim(b.display_name), ''), b.bank_name_th, b.code) nm, coalesce(bb.balance, 0) bal,
                    coalesce((select sum(amount) from public.finance_bank_transactions x where x.bank_account_id = b.id and x.direction = 'in' and x.value_date >= d_from and x.value_date < d_to), 0) i,
                    coalesce((select sum(amount) from public.finance_bank_transactions x where x.bank_account_id = b.id and x.direction = 'out' and x.value_date >= d_from and x.value_date < d_to), 0) o
               from public.finance_bank_accounts b left join public.finance_bank_balances bb on bb.bank_account_id = b.id
              where b.active order by b.sort_order, b.code loop
      t := t || E'\n• ' || r.nm || ' ' || public.report_baht(r.bal) || ' บาท' || case when r.i > 0 or r.o > 0 then ' (เข้า ' || public.report_baht(r.i) || ' · ออก ' || public.report_baht(r.o) || ')' else '' end;
      n1 := n1 + 1;
    end loop;
    for r in select w.name nm, coalesce(cb.balance, 0) bal from public.finance_cash_wallets w left join public.finance_cash_balances cb on cb.cash_wallet_id = w.id
              where w.active order by w.sort_order, w.code loop
      t := t || E'\n• ' || r.nm || ' ' || public.report_baht(r.bal) || ' บาท';
      n1 := n1 + 1;
    end loop;
    if n1 = 0 then t := t || E'\n• ยังไม่มีบัญชีธนาคารหรือกระเป๋าเงินสด'; end if;
  end if;

  if 'activity' = any (p_sections) then
    select count(*) into n1 from public.settings_changes where at >= v_from and at < v_to;
    select count(*) into n2 from public.auth_audit_logs where action = 'role_change' and created_at >= v_from and created_at < v_to;
    select count(*) into n3 from public.login_attempts where not success and created_at >= v_from and created_at < v_to;
    t := t || E'\n\n🔐 กิจกรรม' || E'\n• เปลี่ยนการตั้งค่า ' || n1 || ' ครั้ง · เปลี่ยนสิทธิ์ ' || n2 || ' ครั้ง · เข้าสู่ระบบไม่สำเร็จ ' || n3 || ' ครั้ง';
  end if;

  t := t || E'\n\nข้อมูลจากเซิร์ฟเวอร์ ไม่รวมยอดขายหน้าร้าน (POS) สต็อก และงบบัญชีที่เก็บในเครื่อง';
  select nullif(btrim(app_url), '') into v_url from public.line_settings where id;
  if v_url ~ '^https://' then t := t || E'\nดูรายงานทั้งหมด: ' || regexp_replace(v_url, '[#/]+$', '') || '/#/reports'; end if;
  return t;
end $$;

-- ------------------------------------------------------------------------------------------------------------------------------------- sending
-- One report for one schedule and the period it covers at p_at: queued to the channels that are ready, recorded in report_runs. For trigger 'schedule'
-- a period already recorded returns null (nothing sent twice); 'manual' (Send now) always sends.
create or replace function public.report_send(p_schedule uuid, p_trigger text, p_at timestamptz) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s public.report_schedules; per jsonb; v_text text; v_id uuid := gen_random_uuid(); v_line uuid; v_tg uuid; notes text[] := '{}';
  ls public.line_settings; ts public.tg_settings;
begin
  select * into s from public.report_schedules where id = p_schedule;
  if not found then raise exception 'REPORT_NOT_FOUND: this scheduled report was not found' using errcode = '22023'; end if;
  per := public.report_period(s.frequency, s.covers, p_at);
  if p_trigger = 'schedule' and exists (select 1 from public.report_runs where schedule_id = s.id and period_key = per ->> 'key' and trigger = 'schedule') then
    return null;
  end if;
  v_text := public.report_text(s.name, s.sections, per);
  if s.send_line then
    select * into ls from public.line_settings where id;
    if ls.id is null or not ls.enabled then notes := array_append(notes, 'LINE ปิดอยู่'::text);
    elsif ls.group_id is null then notes := array_append(notes, 'LINE ยังไม่ได้ผูกกลุ่มแอดมิน'::text);
    else
      insert into public.line_outbox (event, target_type, target_id, payload)
        values ('report', 'group', ls.group_id, jsonb_build_object('text', left(v_text, 4900), 'run_id', v_id, 'name', s.name)) returning id into v_line;
    end if;
  end if;
  if s.send_telegram then
    select * into ts from public.tg_settings where id;
    if ts.id is null or not ts.enabled then notes := array_append(notes, 'Telegram ปิดอยู่'::text);
    elsif ts.group_chat_id is null then notes := array_append(notes, 'Telegram ยังไม่ได้ผูกกลุ่มแอดมิน'::text);
    else
      insert into public.tg_outbox (event, target_type, target_id, payload)
        values ('report', 'group', ts.group_chat_id, jsonb_build_object('text', left(v_text, 3900), 'run_id', v_id, 'name', s.name)) returning id into v_tg;
    end if;
  end if;
  insert into public.report_runs (id, schedule_id, trigger, period_key, period_from, period_to, period_label, status, message, note, line_outbox_id, tg_outbox_id, created_by)
  values (v_id, s.id, p_trigger, per ->> 'key', (per ->> 'from')::timestamptz, (per ->> 'to')::timestamptz, per ->> 'label',
          case when v_line is null and v_tg is null then 'skipped' else 'queued' end, v_text, nullif(array_to_string(notes, ' · '), ''), v_line, v_tg, auth.uid());
  return v_id;
end $$;

-- When this schedule's report for the period around p_now is due: today / this week's day / this month's day at its hour (Bangkok).
create or replace function public.report_due_at(s public.report_schedules, p_now timestamptz) returns timestamptz
language sql stable set search_path = public as $$
  select (case s.frequency
            when 'daily' then (p_now at time zone 'Asia/Bangkok')::date
            when 'weekly' then date_trunc('week', (p_now at time zone 'Asia/Bangkok')::date)::date + (s.weekday - 1)
            else date_trunc('month', (p_now at time zone 'Asia/Bangkok')::date)::date + (s.month_day - 1) end
          + make_interval(hours => s.hour))::timestamp at time zone 'Asia/Bangkok'
$$;

-- The runner (pg_cron "report-schedule"): every switched-on schedule whose time came within the last 6 hours and whose period has not gone out yet.
-- One schedule failing never stops the others. Returns how many were sent.
create or replace function public.report_run_due(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare s public.report_schedules; v_due timestamptz; n integer := 0;
begin
  for s in select * from public.report_schedules where active order by hour, created_at loop
    v_due := public.report_due_at(s, p_now);
    if p_now >= v_due and p_now < v_due + interval '6 hours' then
      begin
        if public.report_send(s.id, 'schedule', v_due) is not null then n := n + 1; end if;
      exception when unique_violation then null;                          -- another run sent it a moment ago
               when others then raise warning 'scheduled report % not sent: %', s.id, sqlerrm;
      end;
    end if;
  end loop;
  return n;
end $$;

-- The job exists only while a schedule is on, and runs only at the (UTC) hours the schedules need, one minute past the hour.
create or replace function public.report_cron_arm() returns void language plpgsql security definer set search_path = public as $$
declare v_hours text;
begin
  select string_agg(h::text, ',' order by h) into v_hours from (select distinct ((hour - 7 + 24) % 24) h from public.report_schedules where active) x;
  if v_hours is null then
    if exists (select 1 from cron.job where jobname = 'report-schedule') then perform cron.unschedule('report-schedule'); end if;
  elsif not exists (select 1 from cron.job where jobname = 'report-schedule' and schedule = '1 ' || v_hours || ' * * *') then
    perform cron.schedule('report-schedule', '1 ' || v_hours || ' * * *', 'select public.report_run_due()');
  end if;
end $$;
create or replace function public.report_trg_cron_arm() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin perform public.report_cron_arm();
  exception when others then raise warning 'report job not armed: %', sqlerrm; end;
  return null;
end $$;
create trigger report_schedules_cron_arm after insert or update or delete on public.report_schedules for each statement execute function public.report_trg_cron_arm();

-- ----------------------------------------------------------------------------------------------------------------------------- for the Reports page
create or replace function public.report_require(p_edit boolean) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_edit and public.current_profile_role() is distinct from 'SUPER_ADMIN' then
    raise exception 'REPORT_NOT_ALLOWED: only the owner (Super Admin) can change scheduled reports' using errcode = '42501';
  end if;
  if public.current_profile_role() is distinct from 'ADMIN' and public.current_profile_role() is distinct from 'SUPER_ADMIN' then
    raise exception 'REPORT_NOT_ALLOWED: only managers and the owner can see scheduled reports' using errcode = '42501';
  end if;
end $$;

create or replace function public.report_schedule_json(s public.report_schedules) returns jsonb language sql stable set search_path = public as $$
  select to_jsonb(s) - 'created_by' - 'updated_by' || jsonb_build_object('when_text', public.report_when_text(s),
    'last_run', (select jsonb_build_object('at', r.created_at, 'label', r.period_label, 'status', r.status) from public.report_runs r where r.schedule_id = s.id order by r.created_at desc limit 1))
$$;

create or replace function public.report_admin_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.report_require(false);
  return jsonb_build_object(
    'can_edit', public.current_profile_role() = 'SUPER_ADMIN',
    'channels', jsonb_build_object(
      'line', coalesce((select enabled and group_id is not null from public.line_settings where id), false),
      'telegram', coalesce((select enabled and group_chat_id is not null from public.tg_settings where id), false)),
    'schedules', coalesce((select jsonb_agg(public.report_schedule_json(s) order by s.active desc, s.hour, s.name) from public.report_schedules s), '[]'::jsonb),
    'runs', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'schedule_id', r.schedule_id, 'name', s.name, 'trigger', r.trigger, 'label', r.period_label,
        'status', r.status, 'note', r.note, 'created_at', r.created_at, 'message', r.message,
        'line', (select jsonb_build_object('status', o.status, 'error', o.last_error, 'sent_at', o.sent_at) from public.line_outbox o where o.id = r.line_outbox_id),
        'telegram', (select jsonb_build_object('status', o.status, 'error', o.last_error, 'sent_at', o.sent_at) from public.tg_outbox o where o.id = r.tg_outbox_id))
        order by r.created_at desc)
      from (select * from public.report_runs order by created_at desc limit 50) r join public.report_schedules s on s.id = r.schedule_id), '[]'::jsonb));
end $$;

-- Create (no id) or change a schedule. The checks say what is wrong in a sentence the page shows.
create or replace function public.report_admin_save(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid; v_freq text := p ->> 'frequency'; v_hour int; v_wd int; v_md int; v_sections text[]; s public.report_schedules;
begin
  perform public.report_require(true);
  if length(btrim(coalesce(p ->> 'name', ''))) not between 1 and 80 then raise exception 'REPORT_BAD_NAME: give the report a name (at most 80 characters)' using errcode = '22023'; end if;
  if v_freq is null or v_freq not in ('daily', 'weekly', 'monthly') then raise exception 'REPORT_BAD_FREQUENCY: daily, weekly or monthly' using errcode = '22023'; end if;
  if coalesce(p ->> 'covers', 'previous') not in ('previous', 'current') then raise exception 'REPORT_BAD_COVERS: the last period or this one' using errcode = '22023'; end if;
  v_hour := (p ->> 'hour')::int;
  if v_hour is null or v_hour not between 0 and 23 then raise exception 'REPORT_BAD_HOUR: choose an hour from 00 to 23' using errcode = '22023'; end if;
  v_wd := case when v_freq = 'weekly' then (p ->> 'weekday')::int end;
  if v_freq = 'weekly' and (v_wd is null or v_wd not between 1 and 7) then raise exception 'REPORT_BAD_WEEKDAY: choose the day of the week' using errcode = '22023'; end if;
  v_md := case when v_freq = 'monthly' then (p ->> 'month_day')::int end;
  if v_freq = 'monthly' and (v_md is null or v_md not between 1 and 28) then raise exception 'REPORT_BAD_MONTH_DAY: choose a day from 1 to 28' using errcode = '22023'; end if;
  select array_agg(distinct x) into v_sections from jsonb_array_elements_text(coalesce(p -> 'sections', '[]'::jsonb)) x;
  if v_sections is null or not v_sections <@ array['sales', 'payments', 'expenses', 'bank', 'activity'] then
    raise exception 'REPORT_BAD_SECTIONS: choose at least one part of the report' using errcode = '22023';
  end if;
  if not (coalesce((p ->> 'send_line')::boolean, false) or coalesce((p ->> 'send_telegram')::boolean, false)) then
    raise exception 'REPORT_NO_CHANNEL: choose LINE, Telegram or both' using errcode = '22023';
  end if;
  if v_id is null then
    if (select count(*) from public.report_schedules) >= 20 then raise exception 'REPORT_TOO_MANY: at most 20 scheduled reports' using errcode = '22023'; end if;
    insert into public.report_schedules (name, frequency, covers, hour, weekday, month_day, sections, send_line, send_telegram, active, created_by, updated_by)
    values (btrim(p ->> 'name'), v_freq, coalesce(p ->> 'covers', 'previous'), v_hour, v_wd, v_md, v_sections, coalesce((p ->> 'send_line')::boolean, false),
            coalesce((p ->> 'send_telegram')::boolean, false), coalesce((p ->> 'active')::boolean, true), auth.uid(), auth.uid())
    returning * into s;
  else
    update public.report_schedules set name = btrim(p ->> 'name'), frequency = v_freq, covers = coalesce(p ->> 'covers', 'previous'), hour = v_hour, weekday = v_wd,
           month_day = v_md, sections = v_sections, send_line = coalesce((p ->> 'send_line')::boolean, false), send_telegram = coalesce((p ->> 'send_telegram')::boolean, false),
           active = coalesce((p ->> 'active')::boolean, active), updated_by = auth.uid(), updated_at = now()
     where id = v_id returning * into s;
    if not found then raise exception 'REPORT_NOT_FOUND: this scheduled report was not found' using errcode = '22023'; end if;
  end if;
  return public.report_schedule_json(s);
end $$;

create or replace function public.report_admin_set_active(p_id uuid, p_active boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.report_schedules;
begin
  perform public.report_require(true);
  update public.report_schedules set active = coalesce(p_active, false), updated_by = auth.uid(), updated_at = now() where id = p_id returning * into s;
  if not found then raise exception 'REPORT_NOT_FOUND: this scheduled report was not found' using errcode = '22023'; end if;
  return public.report_schedule_json(s);
end $$;

-- What the report would say if it were sent now (a saved schedule, or a draft from the form). Sends nothing.
create or replace function public.report_preview(p jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare per jsonb; v_freq text := coalesce(p ->> 'frequency', 'daily'); v_sections text[];
begin
  perform public.report_require(false);
  select array_agg(distinct x) into v_sections from jsonb_array_elements_text(coalesce(p -> 'sections', '[]'::jsonb)) x;
  if v_sections is null or not v_sections <@ array['sales', 'payments', 'expenses', 'bank', 'activity'] then
    raise exception 'REPORT_BAD_SECTIONS: choose at least one part of the report' using errcode = '22023';
  end if;
  per := public.report_period(v_freq, coalesce(p ->> 'covers', 'previous'), now());
  return jsonb_build_object('label', per ->> 'label', 'text', public.report_text(coalesce(nullif(btrim(p ->> 'name'), ''), 'รายงาน'), v_sections, per));
end $$;

-- Send now (the owner trying a schedule): the same message as the schedule, for the period it covers now. At most 10 an hour.
create or replace function public.report_send_now(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_run uuid;
begin
  perform public.report_require(true);
  if (select count(*) from public.report_runs where trigger = 'manual' and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'REPORT_SEND_LIMIT: at most 10 test sends an hour' using errcode = '22023';
  end if;
  v_run := public.report_send(p_id, 'manual', now());
  return (select jsonb_build_object('id', r.id, 'status', r.status, 'note', r.note, 'label', r.period_label) from public.report_runs r where r.id = v_run);
end $$;

revoke all on function public.report_th_date(date, boolean), public.report_baht(numeric), public.report_when_text(public.report_schedules), public.report_period(text, text, timestamptz),
  public.report_text(text, text[], jsonb), public.report_send(uuid, text, timestamptz), public.report_due_at(public.report_schedules, timestamptz), public.report_run_due(timestamptz),
  public.report_cron_arm(), public.report_trg_cron_arm(), public.report_require(boolean), public.report_schedule_json(public.report_schedules), public.report_runs_append_only(),
  public.report_admin_list(), public.report_admin_save(jsonb), public.report_admin_set_active(uuid, boolean), public.report_preview(jsonb), public.report_send_now(uuid)
  from public, anon, authenticated;
grant execute on function public.report_admin_list(), public.report_admin_save(jsonb), public.report_admin_set_active(uuid, boolean), public.report_preview(jsonb),
  public.report_send_now(uuid) to authenticated;
