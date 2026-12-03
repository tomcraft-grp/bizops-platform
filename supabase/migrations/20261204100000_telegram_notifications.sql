-- Telegram order notifications, next to LINE: every message the LINE admin group gets also goes to a Telegram admin group, with the same buttons
-- (accept / accept + approve payment / reject). Design: docs/superpowers/specs/2026-12-03-telegram-notifications-design.md.
-- Rollback: supabase/rollbacks/20261204100000_telegram_notifications_down.sql
--
-- What exists (live, 2026-12-03): LINE (20261122140000 + multi-link + preorders) is ON: line_outbox, line_act, triggers on shop_orders / finance_payment_evidence /
-- finance_slip_analysis, preorder_notify writing preorder_notices and (when LINE is on) line_outbox rows; quick approve and reject reasons live in line_settings.
--
-- Design
--   * NOTHING of LINE is replaced or changed. Telegram has its own settings, links, codes, queue, dispatcher job and its own (guarded) triggers next to LINE's.
--     A Telegram problem (token, Vault, pg_net, Telegram down) is a warning, never a failed order, slip or LINE message.
--   * The two chats know about each other: a tap in LINE sets line.via_line (LINE's own follow-up is skipped) but Telegram still gets "accepted by A";
--     a tap in Telegram sets tg.via_tg: Telegram's follow-up is skipped and LINE's trigger sends its follow-up as usual. The database lets only the first tap win.
--   * One set of rules: tg_act is line_act with the Telegram link table; quick approve (switch, maximum) and reject reasons are LINE's settings (line_settings),
--     the card data is line_card_data. The payment is recorded with the existing functions, acting as the linked staff member, exactly as a LINE tap.
--   * Ships DARK: tg_settings.enabled = false, no token, no group. Nothing is queued until a SUPER_ADMIN saves the token, binds a group and switches it on.
--   * The bot token, the webhook secret and the dispatcher secret are in Vault (names tg_*); no client can read them.

set local lock_timeout = '3s';                                                     -- triggers go on shop_orders and the payment tables: never wait long for them

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- 1 tables ----------------------------------------------------------------------------------------------------------------------------------------------------
create table public.tg_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  group_chat_id text, group_name text, group_bound_at timestamptz, group_bound_by uuid, group_left_at timestamptz,
  events jsonb not null default '{"order_new": true, "slip_new": true, "order_status": true, "payment_issue": true, "preorder": true, "preorder_staff": true}'::jsonb,
  token_set_at timestamptz, token_set_by uuid,
  bot_username text, webhook_set_at timestamptz,
  updated_at timestamptz not null default now(), updated_by uuid
);
insert into public.tg_settings (id) values (true);

create table public.tg_staff_links (
  tg_user_id text primary key check (tg_user_id ~ '^[0-9]{1,20}$'),           -- a Telegram user id; one Telegram account belongs to one staff account
  profile_id uuid not null references public.profiles (id) on delete cascade,
  display_name text,
  linked_at timestamptz not null default now()
);
create index tg_staff_links_profile_idx on public.tg_staff_links (profile_id);

create table public.tg_bind_codes (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('staff', 'group')),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  code_hash text not null, expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null default now()
);
create index tg_bind_codes_hash_idx on public.tg_bind_codes (code_hash) where used_at is null;
create table public.tg_code_attempts (id bigserial primary key, tg_user_id text not null, at timestamptz not null default now());
create index tg_code_attempts_user_idx on public.tg_code_attempts (tg_user_id, at);

-- Telegram redelivers an update until the webhook answers 200: update_id is the dedupe key
create table public.tg_updates (update_id bigint primary key, received_at timestamptz not null default now());

create table public.tg_outbox (
  id uuid primary key default gen_random_uuid(),
  event text not null check (event in ('order_new', 'slip_new', 'order_status', 'payment_issue', 'preorder')),
  order_id uuid, evidence_id uuid,
  target_type text not null default 'group' check (target_type in ('group', 'user')),
  target_id text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'dead', 'skipped')),
  attempts integer not null default 0, next_attempt_at timestamptz not null default now(), last_error text,
  message_id bigint, sent_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index tg_outbox_card_once on public.tg_outbox (event, order_id, coalesce(evidence_id, '00000000-0000-0000-0000-000000000000'::uuid), target_id)
  where event in ('order_new', 'slip_new');
create index tg_outbox_due_idx on public.tg_outbox (status, next_attempt_at);
create index tg_outbox_order_idx on public.tg_outbox (order_id, created_at);

alter table public.tg_settings enable row level security;
alter table public.tg_staff_links enable row level security;
alter table public.tg_bind_codes enable row level security;
alter table public.tg_code_attempts enable row level security;
alter table public.tg_updates enable row level security;
alter table public.tg_outbox enable row level security;
revoke all on public.tg_settings, public.tg_staff_links, public.tg_bind_codes, public.tg_code_attempts, public.tg_updates, public.tg_outbox from public, anon, authenticated;
revoke all on sequence public.tg_code_attempts_id_seq from public, anon, authenticated;

-- 2 helpers ---------------------------------------------------------------------------------------------------------------------------------------------------
create or replace function public.tg_vault_put(p_name text, p_value text) returns void language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if p_name not like 'tg\_%' then raise exception 'Only Telegram secrets'; end if;
  select id into v from vault.secrets where name = p_name;
  if v is null then perform vault.create_secret(p_value, p_name, 'Telegram bot (bizops)');
  else perform vault.update_secret(v, p_value); end if;
end $$;
create or replace function public.tg_vault_get(p_name text) returns text language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name and p_name like 'tg\_%' limit 1 $$;
create or replace function public.tg_person_via(p uuid, p_tg_user text) returns text language sql stable security definer set search_path = public as $$
  select case when (select count(*) from public.tg_staff_links where profile_id = p) > 1
              then public.line_person(p) || ' (' || coalesce(nullif(btrim((select display_name from public.tg_staff_links where tg_user_id = p_tg_user and profile_id = p)), ''), 'Telegram') || ')'
              else public.line_person(p) end $$;

-- 3 the queue -------------------------------------------------------------------------------------------------------------------------------------------------
-- a no-op while Telegram is off, no group is bound, or the event is switched off. p_target: a Telegram user (a personal message to one employee)
create or replace function public.tg_enqueue(p_event text, p_order uuid, p_evidence uuid, p_payload jsonb default '{}'::jsonb, p_user text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.tg_settings;
begin
  select * into s from public.tg_settings where id;
  if s.id is null or not s.enabled or s.group_chat_id is null then return; end if;
  if not coalesce((s.events ->> (case when p_user is not null then 'preorder_staff' else p_event end))::boolean, false) then return; end if;
  insert into public.tg_outbox (event, order_id, evidence_id, target_type, target_id, payload)
    values (p_event, p_order, p_evidence, case when p_user is null then 'group' else 'user' end, coalesce(p_user, s.group_chat_id), coalesce(p_payload, '{}'::jsonb))
    on conflict do nothing;
end $$;

create or replace function public.tg_kick() returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.tg_outbox where (status in ('queued', 'failed') and next_attempt_at <= now()) or (status = 'sending' and updated_at < now() - interval '5 minutes')) then
    return; end if;
  perform net.http_post(url := 'https://hlvravynjalculvplrxc.supabase.co/functions/v1/tg-dispatch', body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-tg-dispatch-secret', public.tg_vault_get('tg_dispatch_secret')), timeout_milliseconds := 10000);
end $$;
create or replace function public.tg_trg_outbox_kick() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin perform public.tg_kick();
  exception when others then raise warning 'Telegram dispatcher not kicked: %', sqlerrm; end;            -- the minute job sends it anyway
  return null;
end $$;
create trigger tg_outbox_kick after insert on public.tg_outbox for each statement execute function public.tg_trg_outbox_kick();

-- the dispatcher claims due rows with the card read NOW; for a follow-up it also gets the cards of that order already in the chat (to take their buttons away)
create or replace function public.tg_claim_outbox(p_limit integer default 20) returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not coalesce((select enabled from public.tg_settings where id), false) then return '[]'::jsonb; end if;
  with c as (
    select id from public.tg_outbox
     where (status in ('queued', 'failed') and next_attempt_at <= now()) or (status = 'sending' and updated_at < now() - interval '5 minutes')
     order by created_at limit least(greatest(coalesce(p_limit, 20), 1), 50) for update skip locked
  ), u as (
    update public.tg_outbox o set status = 'sending', updated_at = now() from c where o.id = c.id returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'event', u.event, 'target_type', u.target_type, 'target_id', u.target_id, 'attempts', u.attempts, 'last_error', u.last_error,
           'card', case when u.order_id is not null then public.line_card_data(u.order_id) end, 'payload', u.payload,
           'cards', case when u.event = 'order_status' then coalesce((select jsonb_agg(jsonb_build_object('chat', x.target_id, 'message_id', x.message_id))
                     from public.tg_outbox x where x.order_id = u.order_id and x.event in ('order_new', 'slip_new') and x.status = 'sent' and x.message_id is not null), '[]'::jsonb) end)
           order by u.created_at), '[]'::jsonb) into v from u;
  return v;
end $$;

create or replace function public.tg_complete_outbox(p_id uuid, p_ok boolean, p_retryable boolean, p_error text, p_message_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_ok then
    update public.tg_outbox set status = 'sent', sent_at = now(), last_error = null, message_id = p_message_id, updated_at = now() where id = p_id;
    return;
  end if;
  update public.tg_outbox set attempts = attempts + 1, last_error = left(p_error, 500), updated_at = now() where id = p_id returning attempts into n;
  if not found then return; end if;
  if not coalesce(p_retryable, false) or n >= 6 then update public.tg_outbox set status = 'dead' where id = p_id;
  else update public.tg_outbox set status = 'failed', next_attempt_at = now() + make_interval(mins => (array[1, 2, 5, 15, 60])[n]) where id = p_id; end if;
end $$;

-- 4 triggers (Telegram's own, next to LINE's; each guarded) ---------------------------------------------------------------------------------------------------
create or replace function public.tg_trg_order_new() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin perform public.tg_enqueue('order_new', new.id, null);
  exception when others then raise warning 'Telegram notification skipped (order %): %', new.order_no, sqlerrm; end;
  return null;
end $$;
create trigger tg_order_new after insert on public.shop_orders for each row execute function public.tg_trg_order_new();

create or replace function public.tg_trg_order_status() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if current_setting('tg.via_tg', true) is distinct from 'on' then           -- a tap in Telegram answers in Telegram; a tap in LINE or the web is told here
      perform public.tg_enqueue('order_status', new.id, null, jsonb_build_object('order_no', new.order_no, 'status', new.status, 'by', coalesce(public.line_person(auth.uid()), 'ระบบ'),
        'at', now(), 'reason', case when new.status = 'cancelled' then new.cancel_reason end, 'via', case when current_setting('line.via_line', true) = 'on' then 'line' else 'web' end));
    end if;
  exception when others then raise warning 'Telegram notification skipped (order %): %', new.order_no, sqlerrm; end;
  return null;
end $$;
create trigger tg_order_status after update of status on public.shop_orders for each row
  when (old.status is distinct from new.status and new.status in ('confirmed', 'cancelled')) execute function public.tg_trg_order_status();

create or replace function public.tg_trg_evidence() returns trigger language plpgsql security definer set search_path = public as $$
declare o public.shop_orders;
begin
  begin
    select * into o from public.shop_orders where invoice_id = new.invoice_id;
    if not found then return null; end if;
    if tg_op = 'INSERT' then
      if new.source = 'customer_slip' and o.created_at <> now() then perform public.tg_enqueue('slip_new', o.id, new.id); end if;   -- same transaction as the order: the card covers it
    elsif new.status in ('rejected', 'more_evidence') and current_setting('tg.via_tg', true) is distinct from 'on'
          and new.reject_reason is distinct from 'Replaced by a newer slip' then
      perform public.tg_enqueue('payment_issue', o.id, new.id, jsonb_build_object('order_no', o.order_no, 'kind', new.status,
        'reason', case when new.status = 'rejected' then new.reject_reason else new.request_message end));
    end if;
  exception when others then raise warning 'Telegram notification skipped (slip %): %', new.id, sqlerrm; end;
  return null;
end $$;
create trigger tg_evidence_new after insert on public.finance_payment_evidence for each row execute function public.tg_trg_evidence();
create trigger tg_evidence_issue after update of status on public.finance_payment_evidence for each row
  when (old.status is distinct from new.status and new.status in ('rejected', 'more_evidence')) execute function public.tg_trg_evidence();

create or replace function public.tg_trg_analysis() returns trigger language plpgsql security definer set search_path = public as $$
declare o public.shop_orders;
begin
  begin
    select so.* into o from public.finance_payment_evidence e join public.shop_orders so on so.invoice_id = e.invoice_id where e.id = new.evidence_id;
    if found then perform public.tg_enqueue('payment_issue', o.id, new.evidence_id, jsonb_build_object('order_no', o.order_no, 'kind', 'ai', 'reason', new.result)); end if;
  exception when others then raise warning 'Telegram notification skipped (analysis %): %', new.id, sqlerrm; end;
  return null;
end $$;
create trigger tg_analysis_issue after update of status on public.finance_slip_analysis for each row
  when (new.status = 'done' and old.status is distinct from 'done' and new.result is distinct from 'match') execute function public.tg_trg_analysis();

-- preorder staff alerts: the same Thai sentence the LINE group gets (preorder_notices.text_th). 'new' is covered by the order card; a notice for one employee
-- goes to each Telegram account linked to that employee. Customer notices stay on LINE (customers sign in with LINE).
create or replace function public.tg_trg_preorder_notice() returns trigger language plpgsql security definer set search_path = public as $$
declare o public.shop_orders; u text;
begin
  begin
    if new.audience <> 'staff' or new.kind = 'new' or coalesce(new.text_th, '') = '' then return null; end if;
    select * into o from public.shop_orders where id = new.order_id;
    if new.profile_id is null then
      perform public.tg_enqueue('preorder', new.order_id, null, jsonb_build_object('kind', new.kind, 'order_no', o.order_no, 'text', new.text_th, 'audience', 'staff'));
    else
      for u in select tg_user_id from public.tg_staff_links where profile_id = new.profile_id loop
        perform public.tg_enqueue('preorder', new.order_id, null, jsonb_build_object('kind', new.kind, 'order_no', o.order_no, 'text', new.text_th, 'audience', 'staff'), u);
      end loop;
    end if;
  exception when others then raise warning 'Telegram notification skipped (preorder notice %): %', new.id, sqlerrm; end;
  return null;
end $$;
create trigger tg_preorder_notice after insert on public.preorder_notices for each row execute function public.tg_trg_preorder_notice();

-- 5 one tap in Telegram: line_act with the Telegram link table, acting AS the linked staff member -------------------------------------------------------------
create or replace function public.tg_act(p_tg_user text, p_action text, p_card uuid, p_reason integer default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profiles; o public.shop_orders; s public.line_settings; c public.tg_outbox; q jsonb; v_name text; v_reason text; v_last jsonb; ev uuid; m text; st text;
begin
  if p_action not in ('accept', 'quick_ask', 'quick_confirm', 'reject_ask', 'reject') then return jsonb_build_object('result', 'refused', 'code', 'UNKNOWN_ACTION'); end if;
  select * into c from public.tg_outbox where id = p_card and event in ('order_new', 'slip_new');
  if not found or c.order_id is null then return jsonb_build_object('result', 'refused', 'code', 'UNKNOWN_CARD'); end if;
  select pr.* into p from public.tg_staff_links l join public.profiles pr on pr.id = l.profile_id where l.tg_user_id = p_tg_user;
  if not found then return jsonb_build_object('result', 'not_linked'); end if;
  if p.status <> 'active' or p.role not in ('ADMIN', 'SUPER_ADMIN') then return jsonb_build_object('result', 'not_allowed', 'why', 'not_staff'); end if;
  perform set_config('request.jwt.claim.sub', p.id::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p.id, 'role', 'authenticated', 'email', p.email)::text, true);
  perform set_config('tg.via_tg', 'on', true);
  v_name := public.tg_person_via(p.id, p_tg_user);
  select * into s from public.line_settings where id;                               -- quick approve and reject reasons are ONE setting for LINE and Telegram
  select * into o from public.shop_orders where id = c.order_id for update;           -- two taps (Telegram, LINE, web) at the same moment: the second waits, then sees the new status
  if not found then return jsonb_build_object('result', 'refused', 'code', 'NOT_FOUND'); end if;
  if o.status <> 'new' then
    v_last := public.line_last_action(o.id);
    return jsonb_build_object('result', 'already_done', 'order_no', o.order_no, 'status', o.status, 'by', v_last ->> 'by', 'at', v_last ->> 'at');
  end if;
  if p_action = 'reject_ask' then return jsonb_build_object('result', 'ask_reason', 'order_no', o.order_no, 'reasons', to_jsonb(s.reject_reasons)); end if;
  begin
    if p_action = 'accept' then
      perform public.shop_admin_set_status(o.id, 'confirmed');
      perform public.shop_log('order', o.id::text, 'order.telegram', jsonb_build_object('via', 'telegram', 'by_label', v_name, 'action', 'accept'));
      return jsonb_build_object('result', 'done', 'action', 'accept', 'order_no', o.order_no, 'by', v_name, 'at', now());
    elsif p_action in ('quick_ask', 'quick_confirm') then
      if not public.finance_can('verify') then return jsonb_build_object('result', 'not_allowed', 'why', 'not_verifier'); end if;
      q := public.line_slip_done(o.id);
      if q is not null then return q; end if;
      q := public.line_quick_check(o.id);
      if not (q ->> 'ok')::boolean then return jsonb_build_object('result', 'refused', 'code', q ->> 'why'); end if;
      if p_action = 'quick_ask' then
        return jsonb_build_object('result', 'ask_quick', 'order_no', o.order_no, 'amount', q -> 'amount', 'bank', q ->> 'bank', 'transfer_at', q ->> 'transfer_at'); end if;
      perform public.finance_quick_confirm_evidence((q ->> 'evidence_id')::uuid);
      perform public.shop_admin_set_status(o.id, 'confirmed');
      perform public.shop_log('order', o.id::text, 'order.telegram', jsonb_build_object('via', 'telegram', 'by_label', v_name, 'action', 'quick_confirm', 'evidence', q ->> 'evidence_id', 'amount', q -> 'amount'));
      return jsonb_build_object('result', 'done', 'action', 'quick_confirm', 'order_no', o.order_no, 'by', v_name, 'at', now(), 'amount', q -> 'amount');
    else
      if p_reason is null or p_reason < 0 or p_reason >= coalesce(array_length(s.reject_reasons, 1), 0) then return jsonb_build_object('result', 'refused', 'code', 'BAD_REASON'); end if;
      v_reason := s.reject_reasons[p_reason + 1];
      if exists (select 1 from public.finance_payment_evidence where invoice_id = o.invoice_id and status in ('submitted', 'confirmed', 'more_evidence'))
         and not public.finance_can('verify') then return jsonb_build_object('result', 'not_allowed', 'why', 'not_verifier'); end if;
      for ev in select id from public.finance_payment_evidence where invoice_id = o.invoice_id and status in ('submitted', 'confirmed', 'more_evidence') order by created_at loop
        perform public.finance_reject_evidence(ev, v_reason);
      end loop;
      perform public.shop_admin_set_status(o.id, 'cancelled', v_reason);
      perform public.shop_log('order', o.id::text, 'order.telegram', jsonb_build_object('via', 'telegram', 'by_label', v_name, 'action', 'reject', 'reason', v_reason));
      return jsonb_build_object('result', 'done', 'action', 'reject', 'order_no', o.order_no, 'by', v_name, 'at', now(), 'reason', v_reason);
    end if;
  exception when others then
    get stacked diagnostics m = message_text, st = returned_sqlstate;
    if m like 'This slip is already %' then q := public.line_slip_done(o.id); if q is not null then return q; end if; end if;
    return jsonb_build_object('result', case when st = '42501' then 'not_allowed' else 'refused' end,
      'code', case when m like 'PAYMENT_RECORDED%' then 'PAYMENT_RECORDED' when m like 'DUPLICATE_SUSPECT%' then 'DUPLICATE_SUSPECT' when m like 'PAYMENT_REQUIRED%' then 'PAYMENT_REQUIRED'
                   when st = '42501' then 'NOT_ALLOWED' else 'ERROR' end,
      'why', case when st = '42501' then 'not_staff' end, 'message', left(m, 300));
  end;
end $$;

-- 6 the webhook's side (service role only) --------------------------------------------------------------------------------------------------------------------
create or replace function public.tg_credentials_internal() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('token', public.tg_vault_get('tg_bot_token'), 'webhook_secret', public.tg_vault_get('tg_webhook_secret'), 'dispatch_secret', public.tg_vault_get('tg_dispatch_secret'),
    'group_chat_id', (select group_chat_id from public.tg_settings where id), 'app_url', (select app_url from public.line_settings where id)) $$;

create or replace function public.tg_update_seen(p_update_id bigint) returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_update_id is null then return true; end if;
  insert into public.tg_updates (update_id) values (p_update_id) on conflict do nothing;
  get diagnostics n = row_count;
  if random() < 0.02 then delete from public.tg_updates where received_at < now() - interval '30 days'; end if;
  return n = 1;
end $$;

create or replace function public.tg_redeem_code(p_tg_user text, p_display_name text, p_code text, p_chat text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_code text := regexp_replace(coalesce(p_code, ''), '\s', '', 'g'); b public.tg_bind_codes; p public.profiles; v_kind text := case when p_chat is null then 'staff' else 'group' end;
begin
  if coalesce(p_tg_user, '') !~ '^[0-9]{1,20}$' then return jsonb_build_object('result', 'bad_code'); end if;
  if (select count(*) from public.tg_code_attempts where tg_user_id = p_tg_user and at > now() - interval '1 hour') >= 5 then return jsonb_build_object('result', 'rate_limited'); end if;
  if v_code ~ '^[0-9]{6}$' then
    select * into b from public.tg_bind_codes where code_hash = public.line_code_hash(v_code) and used_at is null and expires_at > now() and kind = v_kind order by created_at desc limit 1 for update;
  end if;
  if b.id is not null then
    select * into p from public.profiles where id = b.profile_id and status = 'active' and role = any (case when v_kind = 'group' then array['SUPER_ADMIN'] else array['ADMIN', 'SUPER_ADMIN'] end);
  end if;
  if b.id is null or p.id is null then
    insert into public.tg_code_attempts (tg_user_id) values (p_tg_user);
    return jsonb_build_object('result', 'bad_code');
  end if;
  update public.tg_bind_codes set used_at = now() where id = b.id;
  perform set_config('request.jwt.claim.sub', p.id::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p.id, 'role', 'authenticated', 'email', p.email)::text, true);
  if v_kind = 'staff' then
    delete from public.tg_staff_links where tg_user_id = p_tg_user;                   -- only THIS Telegram account's earlier link is replaced
    insert into public.tg_staff_links (tg_user_id, profile_id, display_name) values (p_tg_user, p.id, left(p_display_name, 120));
    perform public.shop_log('telegram', p.id::text, 'telegram.link', jsonb_build_object('tg_name', left(p_display_name, 120)));
    return jsonb_build_object('result', 'linked', 'name', coalesce(p.display_name, p.email));
  end if;
  update public.tg_settings set group_chat_id = p_chat, group_name = left(p_display_name, 120), group_bound_at = now(), group_bound_by = p.id, group_left_at = null where id;
  perform public.shop_log('telegram', 'settings', 'telegram.group_bind', jsonb_build_object('group_name', left(p_display_name, 120)));
  return jsonb_build_object('result', 'group_bound', 'name', coalesce(p.display_name, p.email));
end $$;

-- the bot was removed from the group / the group became a supergroup (Telegram gives it a new id)
create or replace function public.tg_group_left(p_chat text) returns void language plpgsql security definer set search_path = public as $$
begin update public.tg_settings set group_chat_id = null, group_left_at = now() where id and group_chat_id = p_chat; end $$;
create or replace function public.tg_group_moved(p_old text, p_new text) returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_new, '') !~ '^-?[0-9]{1,20}$' then return; end if;
  update public.tg_settings set group_chat_id = p_new where id and group_chat_id = p_old;
end $$;
-- what getMe said, and that the webhook is set (the Settings page's "Connect")
create or replace function public.tg_note_bot(p_username text, p_webhook boolean) returns void language plpgsql security definer set search_path = public as $$
begin update public.tg_settings set bot_username = left(p_username, 64), webhook_set_at = case when p_webhook then now() else webhook_set_at end where id; end $$;

-- 7 the Settings page (staff read, SUPER_ADMIN change) --------------------------------------------------------------------------------------------------------
create or replace function public.tg_admin_settings() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.tg_settings; sup boolean;
begin
  perform public.shop_require_staff('see the Telegram settings');
  select * into s from public.tg_settings where id;
  sup := public.line_is_super();
  return jsonb_build_object('enabled', s.enabled,
    'group', case when s.group_chat_id is null then null else jsonb_build_object('name', s.group_name, 'bound_at', s.group_bound_at) end, 'group_left_at', s.group_left_at,
    'events', s.events, 'token_set', s.token_set_at is not null, 'token_set_at', s.token_set_at, 'bot_username', s.bot_username, 'webhook_set_at', s.webhook_set_at,
    'can_edit', sup,
    'my_links', coalesce((select jsonb_agg(jsonb_build_object('tg_user_id', l.tg_user_id, 'display_name', l.display_name, 'linked_at', l.linked_at) order by l.linked_at)
                 from public.tg_staff_links l where l.profile_id = auth.uid()), '[]'::jsonb),
    'links', case when sup then coalesce((select jsonb_agg(jsonb_build_object('profile_id', l.profile_id, 'name', coalesce(p.display_name, p.email), 'tg_name', l.display_name,
               'linked_at', l.linked_at, 'tg_user_id', l.tg_user_id) order by l.linked_at) from public.tg_staff_links l join public.profiles p on p.id = l.profile_id), '[]'::jsonb) else null end);
end $$;

create or replace function public.tg_admin_save_settings(p_patch jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare k text; s public.tg_settings; ev text;
begin
  perform public.line_require_super('change the Telegram settings');
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'INVALID_SETTING: send an object'; end if;
  for k in select jsonb_object_keys(p_patch) loop if k not in ('enabled', 'events') then raise exception 'INVALID_SETTING: unknown setting %', k; end if; end loop;
  select * into s from public.tg_settings where id for update;
  if p_patch ? 'events' then
    if jsonb_typeof(p_patch -> 'events') <> 'object' then raise exception 'INVALID_SETTING: events must be an object'; end if;
    for ev in select jsonb_object_keys(p_patch -> 'events') loop
      if ev not in ('order_new', 'slip_new', 'order_status', 'payment_issue', 'preorder', 'preorder_staff') or jsonb_typeof(p_patch -> 'events' -> ev) <> 'boolean' then
        raise exception 'INVALID_SETTING: unknown event %', ev; end if;
    end loop;
    s.events := s.events || (p_patch -> 'events');
  end if;
  if p_patch ? 'enabled' then
    if jsonb_typeof(p_patch -> 'enabled') <> 'boolean' then raise exception 'INVALID_SETTING: enabled is on or off'; end if;
    s.enabled := (p_patch ->> 'enabled')::boolean;
    if s.enabled and (s.token_set_at is null or s.group_chat_id is null) then raise exception 'TG_NOT_READY: save the bot token and bind the admin group first'; end if;
  end if;
  update public.tg_settings set enabled = s.enabled, events = s.events, updated_at = now(), updated_by = auth.uid() where id;
  perform public.shop_log('telegram', 'settings', 'telegram.settings', p_patch);
  return public.tg_admin_settings();
end $$;

-- the token from @BotFather; the webhook secret and the dispatcher secret are made here once (random, never shown)
create or replace function public.tg_admin_set_token(p_token text) returns void language plpgsql security definer set search_path = public as $$
declare v text := btrim(coalesce(p_token, ''));
begin
  perform public.line_require_super('change the Telegram bot token');
  if v !~ '^[0-9]{5,15}:[A-Za-z0-9_-]{30,60}$' then raise exception 'INVALID_TOKEN: this does not look like a bot token from @BotFather'; end if;
  perform public.tg_vault_put('tg_bot_token', v);
  if public.tg_vault_get('tg_webhook_secret') is null then perform public.tg_vault_put('tg_webhook_secret', encode(extensions.gen_random_bytes(24), 'hex')); end if;
  if public.tg_vault_get('tg_dispatch_secret') is null then perform public.tg_vault_put('tg_dispatch_secret', encode(extensions.gen_random_bytes(24), 'hex')); end if;
  update public.tg_settings set token_set_at = now(), token_set_by = auth.uid(), bot_username = null, webhook_set_at = null where id;
  perform public.shop_log('telegram', 'settings', 'telegram.token', '{}'::jsonb);
end $$;

create or replace function public.tg_link_code(p_kind text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_code text; v_exp timestamptz := now() + interval '10 minutes'; i int := 0;
begin
  if p_kind = 'staff' then perform public.shop_require_staff('link a Telegram account');
  elsif p_kind = 'group' then perform public.line_require_super('bind the Telegram admin group');
  else raise exception 'Unknown code kind'; end if;
  delete from public.tg_bind_codes where profile_id = auth.uid() and kind = p_kind and used_at is null;
  loop
    v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    exit when not exists (select 1 from public.tg_bind_codes where code_hash = public.line_code_hash(v_code) and used_at is null and expires_at > now());
    i := i + 1; if i > 10 then raise exception 'Could not make a code, try again'; end if;
  end loop;
  insert into public.tg_bind_codes (kind, profile_id, code_hash, expires_at) values (p_kind, auth.uid(), public.line_code_hash(v_code), v_exp);
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end $$;

create or replace function public.tg_unlink_account(p_tg_user text) returns void language plpgsql security definer set search_path = public as $$
declare r public.tg_staff_links;
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  select * into r from public.tg_staff_links where tg_user_id = p_tg_user;
  if not found then return; end if;
  if r.profile_id <> auth.uid() then perform public.line_require_super('unlink another person''s Telegram'); end if;
  delete from public.tg_staff_links where tg_user_id = p_tg_user;
  perform public.shop_log('telegram', r.profile_id::text, 'telegram.unlink', jsonb_build_object('tg_name', r.display_name));
end $$;

create or replace function public.tg_admin_outbox(p_filter text default 'all', p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('see the Telegram delivery log');
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'event', x.event, 'order_id', x.order_id, 'order_no', o.order_no, 'target_type', x.target_type, 'status', x.status,
      'attempts', x.attempts, 'last_error', x.last_error, 'created_at', x.created_at, 'sent_at', x.sent_at, 'next_attempt_at', x.next_attempt_at) order by x.created_at desc)
    from (select * from public.tg_outbox where coalesce(p_filter, 'all') = 'all' or (p_filter = 'failed' and status in ('failed', 'dead'))
          order by created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) x
    left join public.shop_orders o on o.id = x.order_id), '[]'::jsonb);
end $$;

create or replace function public.tg_admin_resend(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.shop_require_staff('send a Telegram message again');
  update public.tg_outbox set status = 'queued', attempts = 0, next_attempt_at = now(), last_error = null, updated_at = now() where id = p_id and status in ('failed', 'dead', 'skipped');
  if not found then raise exception 'This message is not waiting to be sent again'; end if;
  perform public.shop_log('telegram', p_id::text, 'telegram.resend', '{}'::jsonb);
  perform public.tg_kick();
end $$;

-- 8 grants and the minute job ----------------------------------------------------------------------------------------------------------------------------------
revoke all on function public.tg_vault_put(text, text), public.tg_vault_get(text), public.tg_person_via(uuid, text), public.tg_enqueue(text, uuid, uuid, jsonb, text), public.tg_kick(),
  public.tg_trg_outbox_kick(), public.tg_claim_outbox(integer), public.tg_complete_outbox(uuid, boolean, boolean, text, bigint), public.tg_trg_order_new(), public.tg_trg_order_status(),
  public.tg_trg_evidence(), public.tg_trg_analysis(), public.tg_trg_preorder_notice(), public.tg_act(text, text, uuid, integer), public.tg_credentials_internal(), public.tg_update_seen(bigint),
  public.tg_redeem_code(text, text, text, text), public.tg_group_left(text), public.tg_group_moved(text, text), public.tg_note_bot(text, boolean),
  public.tg_admin_settings(), public.tg_admin_save_settings(jsonb), public.tg_admin_set_token(text), public.tg_link_code(text), public.tg_unlink_account(text),
  public.tg_admin_outbox(text, integer), public.tg_admin_resend(uuid) from public, anon, authenticated;
grant execute on function public.tg_act(text, text, uuid, integer), public.tg_credentials_internal(), public.tg_update_seen(bigint), public.tg_redeem_code(text, text, text, text),
  public.tg_group_left(text), public.tg_group_moved(text, text), public.tg_note_bot(text, boolean), public.tg_claim_outbox(integer), public.tg_complete_outbox(uuid, boolean, boolean, text, bigint)
  to service_role;
grant execute on function public.tg_admin_settings(), public.tg_admin_save_settings(jsonb), public.tg_admin_set_token(text), public.tg_link_code(text), public.tg_unlink_account(text),
  public.tg_admin_outbox(text, integer), public.tg_admin_resend(uuid) to authenticated;

do $$ begin     -- the Vault helpers are internal even for the service role (it would otherwise read any Telegram secret by name through the API)
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke execute on function public.tg_vault_put(text, text), public.tg_vault_get(text), public.tg_enqueue(text, uuid, uuid, jsonb, text) from service_role;
  end if;
end $$;

select cron.schedule('tg-dispatch', '* * * * *', 'select public.tg_kick()');
