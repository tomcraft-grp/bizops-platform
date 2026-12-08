-- Activity log on the server (phase 2 of separating Reports / Activity log / Settings, owner 2026-12-08): "who did what, and when", the same on every
-- computer. Read-only: it changes nothing about how the system works, and never rewrites any history.
--   activity_feed(...)   ONE read over the histories the system already keeps: shop_events (orders, shop, LINE / Telegram links), finance_events
--                        (payments, invoices, deposits), expense_events, sku_registry_changes (product data and PRICES, old and new), sku_code_history,
--                        rw_events_log + rw_redemption_events (rewards), feedback_events, auth_audit_logs (role changes, sign-outs) and login_attempts
--                        (sign-ins), plus the new settings_changes. Filters: period (at most 366 days), source, person, text. Newest first, 100 a page,
--                        a cursor for the next page. Only ADMIN / SUPER_ADMIN (the people who already read auth_audit_logs and login_attempts).
--   settings_changes     NEW, append-only: every change to a settings row (shop, finance, expenses, LINE, Telegram, preorders, rewards, document
--                        numbers) and to the money accounts (bank accounts, cash wallets, QR / payment accounts), column by column with the old and new
--                        value and who did it. Written by a trigger, so every way of saving is covered without touching the saving functions.
--   activity_note('logout')   a signed-in person records their own sign-out (at most 60 an hour each).
--   Hardening: auth_audit_logs could be written directly by any signed-in user (policy "authenticated can write audit logs"), so a row such as a
--   role change could be forged. The policy and the table grants go: the functions that write it (ar_receive_payment, ar_void_receipt,
--   line_member_set_access, activity_note) are SECURITY DEFINER and keep working. The app never inserted into it directly.
-- Rollback: supabase/rollbacks/20261208100000_activity_log_down.sql.

-- ------------------------------------------------------------------------------------------------------------------------------- settings_changes
create table public.settings_changes (
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  actor uuid default auth.uid(),                      -- null: a change made by the system (a migration, the database owner)
  table_name text not null,
  row_key text,                                       -- null for the one-row settings tables; the code / label / id of an account
  op text not null check (op in ('INSERT', 'UPDATE', 'DELETE')),
  changes jsonb not null                              -- {column: {old, new}} for the columns that changed
);
create index settings_changes_at_idx on public.settings_changes (at desc);
alter table public.settings_changes enable row level security;            -- no policy: read only through activity_feed
revoke all on public.settings_changes from public, anon, authenticated;

create or replace function public.settings_changes_append_only() returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'SETTINGS_CHANGES_APPEND_ONLY: the settings history cannot be changed or deleted' using errcode = '42501';
end $$;
create trigger settings_changes_no_update before update or delete on public.settings_changes for each row execute function public.settings_changes_append_only();
create trigger settings_changes_no_truncate before truncate on public.settings_changes for each statement execute function public.settings_changes_append_only();

-- The diff of one row: every column whose value changed, except the bookkeeping columns and those named in the trigger's arguments.
create or replace function public.settings_change_log() returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old  jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else '{}'::jsonb end;
  v_new  jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else '{}'::jsonb end;
  v_row  jsonb := case when tg_op = 'DELETE' then v_old else v_new end;
  v_skip text[] := array['updated_at', 'updated_by', 'created_at', 'created_by'] || coalesce(tg_argv, '{}'::text[]);
  v_diff jsonb;
begin
  select jsonb_object_agg(k, jsonb_build_object('old', v_old -> k, 'new', v_new -> k)) into v_diff
    from (select distinct jsonb_object_keys(v_old || v_new) as k) keys
   where k <> all (v_skip) and coalesce(v_old -> k, 'null'::jsonb) is distinct from coalesce(v_new -> k, 'null'::jsonb);
  if v_diff is null then return null; end if;
  insert into public.settings_changes (table_name, row_key, op, changes)
  values (tg_table_name,
          case when jsonb_typeof(v_row -> 'id') = 'boolean' then null else coalesce(v_row ->> 'code', v_row ->> 'label', v_row ->> 'id') end,
          tg_op, v_diff);
  return null;
end $$;
revoke all on function public.settings_change_log() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['shop_settings', 'finance_settings', 'expense_settings', 'line_settings', 'tg_settings', 'preorder_settings', 'rw_settings',
                           'rw_redeem_settings', 'rw_transfer_settings', 'doc_number_settings', 'finance_bank_accounts', 'finance_cash_wallets',
                           'finance_payment_accounts'] loop
    execute format('create trigger settings_change_log after insert or update or delete on public.%I for each row execute function public.settings_change_log()', t);
  end loop;
end $$;

-- ------------------------------------------------------------------------------------------------------------------------- auth_audit_logs: no forging
drop policy if exists "authenticated can write audit logs" on public.auth_audit_logs;
revoke insert, update, delete, truncate on public.auth_audit_logs from anon, authenticated;

create index if not exists auth_audit_logs_created_idx on public.auth_audit_logs (created_at desc);

-- A signed-in person records their own sign-out. Only this action: nothing else can be written this way.
create or replace function public.activity_note(p_action text) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  if p_action is distinct from 'logout' then raise exception 'ACTIVITY_BAD_ACTION: only logout can be recorded' using errcode = '22023'; end if;
  if (select count(*) from public.auth_audit_logs where actor_id = auth.uid() and action = 'logout' and created_at > now() - interval '1 hour') >= 60 then return; end if;
  insert into public.auth_audit_logs (actor_id, action, detail) values (auth.uid(), 'logout', '{}'::jsonb);
end $$;

-- ------------------------------------------------------------------------------------------------------------------------------------- activity_feed
-- One page of the activity log. p_source: null (everything) or one of orders, money, expenses, products, rewards, feedback, settings, access.
-- p_cursor: the "next" value of the previous page. Each item: src, id, at, actor, who, entity, entity_id, ref, action, detail.
-- "people" (everyone who did something in the period and source, for the person filter) comes with the first page only.
create or replace function public.activity_feed(p_from timestamptz, p_to timestamptz, p_source text default null, p_actor uuid default null,
                                                p_q text default null, p_cursor jsonb default null, p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
  v_limit int := coalesce(p_limit, 100);
  c_at timestamptz; c_src text; c_id bigint;
  v_items jsonb; v_people jsonb; v_more boolean;
begin
  if public.current_profile_role() is distinct from 'ADMIN' and public.current_profile_role() is distinct from 'SUPER_ADMIN' then
    raise exception 'ACTIVITY_NOT_ALLOWED: only managers and the owner can read the activity log' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'ACTIVITY_BAD_PERIOD: choose a start and an end date' using errcode = '22023'; end if;
  if p_to - p_from > interval '366 days' then raise exception 'ACTIVITY_PERIOD_TOO_LONG: at most one year at a time' using errcode = '22023'; end if;
  if p_source is not null and p_source <> all (array['orders', 'money', 'expenses', 'products', 'rewards', 'feedback', 'settings', 'access']) then
    raise exception 'ACTIVITY_BAD_SOURCE: unknown source %', p_source using errcode = '22023';
  end if;
  if v_limit < 1 or v_limit > 500 then raise exception 'ACTIVITY_BAD_LIMIT: 1 to 500 a page' using errcode = '22023'; end if;
  if v_q is not null and length(v_q) > 100 then raise exception 'ACTIVITY_BAD_SEARCH: at most 100 characters' using errcode = '22023'; end if;
  if p_cursor is not null then
    c_at := (p_cursor ->> 'at')::timestamptz; c_src := p_cursor ->> 'src'; c_id := (p_cursor ->> 'id')::bigint;
    if c_at is null or c_src is null or c_id is null then raise exception 'ACTIVITY_BAD_CURSOR' using errcode = '22023'; end if;
  end if;

  with raw as (
    select 'orders' src, e.id, e.at, e.actor, e.actor_email who, e.entity, e.entity_id, e.action, e.detail
      from public.shop_events e where (p_source is null or p_source = 'orders') and e.at >= p_from and e.at < p_to
    union all
    select 'money', e.id, e.at, e.actor, e.actor_email, e.entity, e.entity_id::text, e.action, e.detail
      from public.finance_events e where (p_source is null or p_source = 'money') and e.at >= p_from and e.at < p_to
    union all
    select 'expenses', e.id, e.at, e.actor, e.actor_name, e.entity, coalesce(e.entity_id, e.expense_id::text), 'expense.' || e.action,
           coalesce(e.detail, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('from', e.from_status, 'to', e.to_status, 'note', e.note))
      from public.expense_events e where (p_source is null or p_source = 'expenses') and e.at >= p_from and e.at < p_to
    union all
    select 'products', e.id, e.at, e.actor, null, 'sku', e.sku_code, 'product.change', jsonb_build_object('changes', e.changes)
      from public.sku_registry_changes e where (p_source is null or p_source = 'products') and e.at >= p_from and e.at < p_to
    union all
    select 'products', e.id, e.at, e.actor, null, 'sku', e.sku_code, 'sku.' || e.action, jsonb_strip_nulls(jsonb_build_object('note', e.note, 'legacy', e.legacy_sku_code))
      from public.sku_code_history e where (p_source is null or p_source = 'products') and e.at >= p_from and e.at < p_to
    union all
    select 'rewards', e.id, e.at, e.actor, null, coalesce(e.entity, 'reward'), e.entity_id, 'reward.' || e.action,
           e.detail || jsonb_strip_nulls(jsonb_build_object('reason', e.reason))
      from public.rw_events_log e where (p_source is null or p_source = 'rewards') and e.at >= p_from and e.at < p_to
    union all
    select 'rewards', e.id, e.at, e.actor, null, 'redemption', e.redemption_id::text, 'redemption.' || e.to_status,
           jsonb_strip_nulls(jsonb_build_object('from', e.from_status, 'to', e.to_status, 'note', e.note))
      from public.rw_redemption_events e where (p_source is null or p_source = 'rewards') and e.at >= p_from and e.at < p_to
    union all
    select 'feedback', e.id, e.created_at, e.actor_id, e.actor_label, 'issue', e.issue_id, 'feedback.' || e.kind,
           jsonb_strip_nulls(jsonb_build_object('from', e.from_value, 'to', e.to_value, 'note', e.note))
      from public.feedback_events e where (p_source is null or p_source = 'feedback') and e.created_at >= p_from and e.created_at < p_to
    union all
    select 'settings', e.id, e.at, e.actor, null, e.table_name, e.row_key, 'settings.' || lower(e.op), jsonb_build_object('changes', e.changes)
      from public.settings_changes e where (p_source is null or p_source = 'settings') and e.at >= p_from and e.at < p_to
    union all
    select 'access', e.id, e.created_at, e.actor_id, null, 'user', e.detail ->> 'target', 'access.' || e.action, e.detail
      from public.auth_audit_logs e where (p_source is null or p_source = 'access') and e.created_at >= p_from and e.created_at < p_to
    union all
    select 'access', e.id, e.created_at, null, e.email, 'user', null, case when e.success then 'access.login' else 'access.login_failed' end, '{}'::jsonb
      from public.login_attempts e where (p_source is null or p_source = 'access') and e.created_at >= p_from and e.created_at < p_to
  ),
  -- the name people know: the profile's display name, else what the history itself recorded; nobody at all: the system.
  -- ref: the number people know for the record (ORD-…, the invoice, receipt or expense number), or the person a role / link / access change was about.
  keyed as (
    select r.*, case when r.entity_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then r.entity_id::uuid end as u from raw r
  ),
  named as (
    select r.src, r.id, r.at, r.actor, coalesce(nullif(btrim(p.display_name), ''), r.who, p.email, case when r.actor is null then 'System' end) who,
           r.entity, r.entity_id, r.action, r.detail,
           case when r.u is null then null
                when r.entity = 'order' then (select o.order_no from public.shop_orders o where o.id = r.u)
                when r.entity = 'invoice' then (select i.invoice_no from public.finance_invoices i where i.id = r.u)
                when r.entity = 'receipt' then (select x.receipt_no from public.finance_receipts x where x.id = r.u)
                when r.entity = 'evidence' then (select i.invoice_no from public.finance_payment_evidence ev join public.finance_invoices i on i.id = ev.invoice_id where ev.id = r.u)
                when r.src = 'expenses' then (select c.expense_no from public.expense_claims c where c.id = r.u)
                when r.entity in ('role', 'line', 'telegram', 'user') then (select coalesce(nullif(btrim(q.display_name), ''), q.email) from public.profiles q where q.id = r.u)
           end as ref
      from keyed r left join public.profiles p on p.id = r.actor
  ),
  f as (
    select * from named r
     where (p_actor is null or r.actor = p_actor)
       and (v_q is null or r.who ilike '%' || v_q || '%' or r.entity_id ilike '%' || v_q || '%' or r.ref ilike '%' || v_q || '%' or r.action ilike '%' || v_q || '%'
            or r.detail::text ilike '%' || v_q || '%')
       and (p_cursor is null or (r.at, r.src, r.id) < (c_at, c_src, c_id))
     order by r.at desc, r.src desc, r.id desc
     limit v_limit + 1)
  select coalesce((select jsonb_agg(to_jsonb(f) order by f.at desc, f.src desc, f.id desc) from f), '[]'::jsonb),
         case when p_cursor is null then
           coalesce((select jsonb_agg(jsonb_build_object('id', x.actor, 'name', x.who) order by x.who)
                       from (select distinct on (actor) actor, who from named where actor is not null order by actor, at desc) x), '[]'::jsonb) end
    into v_items, v_people;

  v_more := jsonb_array_length(v_items) > v_limit;
  if v_more then v_items := v_items - v_limit; end if;
  return jsonb_build_object('items', v_items, 'more', v_more,
    'next', case when v_more then jsonb_build_object('at', v_items -> (v_limit - 1) -> 'at', 'src', v_items -> (v_limit - 1) -> 'src', 'id', v_items -> (v_limit - 1) -> 'id') end,
    'people', v_people);
end $$;

revoke all on function public.activity_feed(timestamptz, timestamptz, text, uuid, text, jsonb, integer), public.activity_note(text) from public, anon;
grant execute on function public.activity_feed(timestamptz, timestamptz, text, uuid, text, jsonb, integer), public.activity_note(text) to authenticated;
