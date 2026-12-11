-- The customer is told when the shop has checked and confirmed their payment slip (LINE message + a notice in the customer app).
--
-- When: the FIRST time staff approve a slip a customer sent, whichever way they do it: Confirm, Confirm & Post, the one-step verify or the quick approve in LINE.
--   One trigger on finance_payment_evidence (submitted -> confirmed / verified) covers them all. Sending a slip, opening it, rejecting it, posting it later or changing
--   the order never sends anything. Payments typed in by staff (source 'staff_entry') have no slip of the customer: nothing is sent.
-- Once: finance_payment_notices has one row per slip (primary key), and line_outbox one 'payment_verified' row per slip (unique index).
-- How: the existing LINE queue (line_outbox -> Edge Function line-dispatch: retries after 1, 2, 5, 15, 60 minutes, delivery log, "Send again").
-- Never in the way: anything that goes wrong here is a warning; the approval, the receipt and the ledger do not depend on it. No amount is calculated here.
-- Needs the Edge Function line-dispatch that knows 'payment_verified' (deploy it BEFORE this migration: an older one answers NOTHING_TO_SEND).
-- Rollback: supabase/rollbacks/20261212100000_payment_verified_notice_down.sql.

-- ------------------------------------------------------------------------------------------------ the notices (one per approved slip; also the audit trail)
create table public.finance_payment_notices (
  evidence_id uuid primary key references public.finance_payment_evidence (id) on delete restrict,
  invoice_id uuid not null references public.finance_invoices (id) on delete restrict,
  customer_id uuid not null references public.finance_customers (id) on delete restrict,
  order_id uuid references public.shop_orders (id) on delete restrict,
  profile_id uuid references public.profiles (id),
  customer_name text not null, invoice_no text not null, order_no text,
  amount numeric(14,2) not null check (amount > 0),
  approved_by uuid references public.profiles (id),
  approved_at timestamptz not null,
  -- why no LINE message is queued: NO_LINE (no linked LINE account), LINE_OFF, EVENT_OFF, WITHDRAWN (the approval was taken back before it was sent), QUEUE_ERROR
  line_note text check (line_note in ('NO_LINE', 'LINE_OFF', 'EVENT_OFF', 'WITHDRAWN', 'QUEUE_ERROR')),
  outbox_id uuid references public.line_outbox (id) on delete set null,
  seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index finance_payment_notices_profile_idx on public.finance_payment_notices (profile_id, created_at desc) where seen_at is null;
comment on table public.finance_payment_notices is 'One row per approved customer slip: what the customer was told, who approved it, and how the LINE message went (line_outbox). Read through functions only.';
alter table public.finance_payment_notices enable row level security;     -- no policy: functions only
revoke all on public.finance_payment_notices from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ the LINE queue learns the new message
alter table public.line_outbox drop constraint line_outbox_event_check;
alter table public.line_outbox add constraint line_outbox_event_check
  check (event in ('order_new', 'slip_new', 'order_status', 'payment_issue', 'customer_notify', 'preorder', 'report', 'payment_verified'));
create unique index line_outbox_payment_once on public.line_outbox (evidence_id) where event = 'payment_verified';
update public.line_settings set events = events || '{"payment_verified": true}'::jsonb where id and not events ? 'payment_verified';

-- ------------------------------------------------------------------------------------------------ queueing
/* "นาย สมชาย ใจดี" -> "นาย สมชาย ***": the receiver as bank messages print it (title and first name only) */
create function public.finance_mask_name(p text) returns text language sql immutable set search_path = public as $$
  select case when coalesce(btrim(p), '') = '' then null
              when w[1] ~* '^(นาย|นาง|นางสาว|น\.ส\.|mr\.?|mrs\.?|ms\.?|miss)$' and array_length(w, 1) > 1 then w[1] || ' ' || w[2] || case when array_length(w, 1) > 2 then ' ***' else '' end
              when array_length(w, 1) > 1 then w[1] || ' ***' else w[1] end
    from (select regexp_split_to_array(btrim(p), '\s+') as w) x
$$;

/* Put the LINE message of one notice in the queue (again). Returns why not, or null when it is queued. */
create function public.finance_notice_queue(p_evidence uuid) returns text language plpgsql security definer set search_path = public as $$
declare n public.finance_payment_notices; e public.finance_payment_evidence; s public.line_settings; v_to text; v_why text; v_ob uuid; b public.finance_bank_accounts;
begin
  select * into n from public.finance_payment_notices where evidence_id = p_evidence for update;
  if not found then return null; end if;
  select * into e from public.finance_payment_evidence where id = p_evidence;
  select * into s from public.line_settings where id;
  select p.line_user_id into v_to from public.profiles p where p.id = n.profile_id and p.status = 'active';
  v_why := case when e.status not in ('confirmed', 'verified') then 'WITHDRAWN' when not coalesce(s.enabled, false) then 'LINE_OFF'
                when not coalesce((s.events ->> 'payment_verified')::boolean, false) then 'EVENT_OFF' when nullif(btrim(v_to), '') is null then 'NO_LINE' end;
  if v_why is null then
    select * into b from public.finance_bank_accounts where id = e.bank_account_id;
    insert into public.line_outbox (event, order_id, evidence_id, target_type, target_id, payload)
      values ('payment_verified', n.order_id, n.evidence_id, 'user', v_to, jsonb_build_object(
        'amount', n.amount, 'transfer_at', coalesce(e.transfer_at, e.confirmed_transfer_at, e.claimed_transfer_at), 'approved_at', n.approved_at,
        'customer', n.customer_name, 'order_no', n.order_no, 'invoice_no', n.invoice_no,
        'receiver', case when b.id is not null then jsonb_build_object('bank', b.code, 'last4', right(regexp_replace(b.account_no, '\D', '', 'g'), 4), 'name', public.finance_mask_name(b.account_name)) end))
      on conflict (evidence_id) where event = 'payment_verified'
      do update set status = 'queued', attempts = 0, next_attempt_at = now(), last_error = null, target_id = excluded.target_id, updated_at = now()
        where line_outbox.status in ('failed', 'dead', 'skipped')                        -- never one that was sent or is on its way
      returning id into v_ob;
  end if;
  update public.finance_payment_notices set line_note = v_why, outbox_id = coalesce(v_ob, outbox_id) where evidence_id = p_evidence;
  return v_why;
end $$;

create function public.finance_trg_payment_notice() returns trigger language plpgsql security definer set search_path = public as $$
declare c public.finance_customers; v_inv text; o record;
begin
  if new.status in ('confirmed', 'verified') then
    begin
      select * into c from public.finance_customers where id = new.customer_id;
      select invoice_no into v_inv from public.finance_invoices where id = new.invoice_id;
      select id, order_no into o from public.shop_orders where invoice_id = new.invoice_id;
      insert into public.finance_payment_notices (evidence_id, invoice_id, customer_id, order_id, profile_id, customer_name, invoice_no, order_no, amount, approved_by, approved_at)
        values (new.id, new.invoice_id, new.customer_id, o.id, c.profile_id, c.name, v_inv, o.order_no, coalesce(new.verified_amount, new.confirmed_amount),
                coalesce(new.confirmed_by, new.reviewed_by), coalesce(new.confirmed_at, new.reviewed_at, now()))
        on conflict (evidence_id) do nothing;
      if not found then return null; end if;                                              -- told before: never a second time
    exception when others then raise warning 'payment notice skipped (slip %): %', new.id, sqlerrm; return null; end;
    begin perform public.finance_notice_queue(new.id);
    exception when others then
      raise warning 'payment notice not queued for LINE (slip %): %', new.id, sqlerrm;
      update public.finance_payment_notices set line_note = 'QUEUE_ERROR' where evidence_id = new.id;
    end;
  else
    -- the approval is taken back (rejected, or more evidence wanted): a message that is still waiting is not sent any more
    begin
      update public.line_outbox set status = 'skipped', last_error = 'WITHDRAWN', updated_at = now() where evidence_id = new.id and event = 'payment_verified' and status in ('queued', 'failed');
      if found then update public.finance_payment_notices set line_note = 'WITHDRAWN' where evidence_id = new.id; end if;
    exception when others then raise warning 'payment notice not withdrawn (slip %): %', new.id, sqlerrm; end;
  end if;
  return null;
end $$;
create trigger finance_evidence_notice after update of status on public.finance_payment_evidence for each row
  when (new.source = 'customer_slip' and old.status is distinct from new.status
        and ((new.status in ('confirmed', 'verified') and old.status not in ('confirmed', 'verified')) or (old.status = 'confirmed' and new.status in ('rejected', 'more_evidence'))))
  execute function public.finance_trg_payment_notice();

-- ------------------------------------------------------------------------------------------------ staff: how it went, and send again
/* The notices of the given slips with everything an audit needs. line_status: queued / sending / sent / failed (will retry) / dead (gave up) / skipped / none (see line_note). */
create function public.finance_payment_notices_for(p_evidence uuid[]) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.finance_require('view', 'see the slip review');
  if coalesce(array_length(p_evidence, 1), 0) > 200 then raise exception 'Ask for at most 200 payments at a time'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'evidence_id', n.evidence_id, 'invoice_id', n.invoice_id, 'invoice_no', n.invoice_no, 'order_id', n.order_id, 'order_no', n.order_no, 'customer_id', n.customer_id, 'customer_name', n.customer_name,
      'receipt_no', (select r.receipt_no from public.finance_receipts r where r.evidence_id = n.evidence_id order by r.created_at desc limit 1),
      'verification_status', e.status, 'amount', n.amount, 'approved_by', coalesce(nullif(btrim(p.display_name), ''), p.email), 'approved_at', n.approved_at,
      'line_status', coalesce(o.status, 'none'), 'line_note', n.line_note, 'attempts', coalesce(o.attempts, 0), 'sent_at', o.sent_at, 'next_attempt_at', case when o.status = 'failed' then o.next_attempt_at end,
      'last_error', o.last_error, 'seen_at', n.seen_at) order by n.created_at desc)
    from public.finance_payment_notices n join public.finance_payment_evidence e on e.id = n.evidence_id
    left join public.profiles p on p.id = n.approved_by left join public.line_outbox o on o.id = n.outbox_id
    where n.evidence_id = any (p_evidence)), '[]'::jsonb);
end $$;

/* Send the LINE message of an approved slip again (it failed, or the customer had no LINE then). Never a second one: a message that was sent stays sent. */
create function public.finance_notice_resend(p_evidence uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_status text; v_why text; n public.finance_payment_notices;
begin
  perform public.finance_require('verify', 'send a payment confirmation again');
  select * into n from public.finance_payment_notices where evidence_id = p_evidence for update;
  if not found then raise exception 'This payment has no customer notice'; end if;
  select status into v_status from public.line_outbox where id = n.outbox_id;
  if v_status = 'sent' then raise exception 'NOTICE_ALREADY_SENT: the customer already got this message'; end if;
  if v_status in ('queued', 'sending') then raise exception 'NOTICE_ON_ITS_WAY: this message is already waiting to be sent'; end if;
  v_why := public.finance_notice_queue(p_evidence);
  if v_why is null then perform public.line_kick(); end if;
  perform public.finance_log('evidence', p_evidence, 'evidence.notice_resend', jsonb_build_object('invoice_no', n.invoice_no, 'result', coalesce(v_why, 'QUEUED')));
  return public.finance_payment_notices_for(array[p_evidence]) -> 0;
end $$;

-- ------------------------------------------------------------------------------------------------ the customer: the notice in the app
/* My confirmed payments I have not looked at yet (30 days, newest first). Not one that was taken back or reversed since. */
create function public.finance_my_payment_notices() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_user();
  return coalesce((select jsonb_agg(jsonb_build_object('evidence_id', x.evidence_id, 'order_id', x.order_id, 'order_no', x.order_no, 'invoice_no', x.invoice_no, 'amount', x.amount, 'approved_at', x.approved_at) order by x.approved_at desc)
    from (select n.* from public.finance_payment_notices n join public.finance_payment_evidence e on e.id = n.evidence_id
           where n.profile_id = auth.uid() and n.seen_at is null and n.created_at > now() - interval '30 days' and e.status in ('confirmed', 'verified')
             and not exists (select 1 from public.finance_receipts r where r.evidence_id = n.evidence_id and r.status = 'reversed')
           order by n.approved_at desc limit 10) x), '[]'::jsonb);
end $$;
create function public.finance_my_payment_notice_seen(p_evidence uuid[]) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.shop_require_user();
  update public.finance_payment_notices set seen_at = now() where profile_id = auth.uid() and seen_at is null and evidence_id = any (p_evidence);
end $$;

-- the customer's own slips: + when the shop confirmed each one, and the amount it confirmed
drop function public.finance_my_evidence(uuid);
create function public.finance_my_evidence(p_invoice uuid)
 returns table (id uuid, invoice_id uuid, status text, created_at timestamptz, claimed_amount numeric, claimed_transfer_at timestamptz, claimed_bank text, claimed_ref text, file_type text,
                reject_reason text, request_message text, verified_amount numeric, transfer_at timestamptz, bank_trans_ref text, reviewed_at timestamptz, source text, method text,
                approved_at timestamptz, approved_amount numeric)
 language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public.shop_require_user();
  return query select e.id, e.invoice_id, e.status, e.created_at, e.claimed_amount, e.claimed_transfer_at, e.claimed_bank, e.claimed_ref, e.file_type,
                      e.reject_reason, e.request_message, e.verified_amount, e.transfer_at, e.bank_trans_ref, e.reviewed_at, e.source, e.method,
                      case when e.status in ('confirmed', 'verified') then coalesce(e.confirmed_at, e.reviewed_at) end,
                      case when e.status in ('confirmed', 'verified') then coalesce(e.verified_amount, e.confirmed_amount) end
                 from public.finance_payment_evidence e where e.invoice_id = p_invoice and e.customer_id = public.finance_my_customer() order by e.created_at desc;
end $$;

-- ------------------------------------------------------------------------------------------------ the LINE settings and the delivery log (the live functions + this message)
CREATE OR REPLACE FUNCTION public.line_admin_outbox(p_filter text DEFAULT 'all'::text, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.shop_require_staff('see the LINE delivery log');
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'event', x.event, 'order_id', x.order_id, 'order_no', coalesce(o.order_no, x.payload ->> 'invoice_no'), 'target_type', x.target_type, 'status', x.status,
      'attempts', x.attempts, 'last_error', x.last_error, 'created_at', x.created_at, 'sent_at', x.sent_at, 'next_attempt_at', x.next_attempt_at) order by x.created_at desc)
    from (select * from public.line_outbox where coalesce(p_filter, 'all') = 'all' or (p_filter = 'failed' and status in ('failed', 'dead'))
          order by created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) x
    left join public.shop_orders o on o.id = x.order_id), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.line_admin_resend(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.shop_require_staff('send a LINE message again');
  if exists (select 1 from public.line_outbox b join public.finance_payment_evidence e on e.id = b.evidence_id where b.id = p_id and b.event = 'payment_verified' and e.status not in ('confirmed', 'verified')) then
    raise exception 'This payment is not confirmed any more: the message cannot be sent'; end if;
  update public.line_outbox set status = 'queued', attempts = 0, next_attempt_at = now(), last_error = null, updated_at = now()
   where id = p_id and status in ('failed', 'dead', 'skipped');
  if not found then raise exception 'This message is not waiting to be sent again'; end if;
  perform public.shop_log('line', p_id::text, 'line.resend', '{}'::jsonb);
  perform public.line_kick();
end $function$;

CREATE OR REPLACE FUNCTION public.line_admin_save_settings(p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k text; s public.line_settings; v_amount numeric; v_reasons text[]; ev text;
begin
  perform public.line_require_super('change the LINE settings');
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'INVALID_SETTING: send an object'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('enabled', 'events', 'quick_approve_enabled', 'quick_approve_max_amount', 'reject_reasons') then raise exception 'INVALID_SETTING: unknown setting %', k; end if;
  end loop;
  select * into s from public.line_settings where id for update;
  if p_patch ? 'events' then
    if jsonb_typeof(p_patch -> 'events') <> 'object' then raise exception 'INVALID_SETTING: events must be an object'; end if;
    for ev in select jsonb_object_keys(p_patch -> 'events') loop
      if ev not in ('order_new', 'slip_new', 'order_status', 'payment_issue', 'customer_notify', 'preorder', 'preorder_staff', 'preorder_customer', 'payment_verified') or jsonb_typeof(p_patch -> 'events' -> ev) <> 'boolean' then
        raise exception 'INVALID_SETTING: unknown event %', ev; end if;
    end loop;
    s.events := s.events || (p_patch -> 'events');
  end if;
  if p_patch ? 'quick_approve_max_amount' then
    v_amount := (p_patch ->> 'quick_approve_max_amount')::numeric;
    if v_amount is null or v_amount <= 0 or v_amount > 1000000 or v_amount <> round(v_amount, 2) then raise exception 'INVALID_SETTING: the maximum amount must be between 0.01 and 1,000,000'; end if;
    s.quick_approve_max_amount := v_amount;
  end if;
  if p_patch ? 'reject_reasons' then
    if jsonb_typeof(p_patch -> 'reject_reasons') <> 'array' then raise exception 'INVALID_SETTING: reject_reasons must be a list'; end if;
    select array_agg(btrim(x) order by o) into v_reasons from jsonb_array_elements_text(p_patch -> 'reject_reasons') with ordinality r(x, o);
    if coalesce(array_length(v_reasons, 1), 0) not between 1 and 10 or exists (select 1 from unnest(v_reasons) x where x = '' or length(x) > 80) then
      raise exception 'INVALID_SETTING: give 1 to 10 reasons of at most 80 characters'; end if;
    s.reject_reasons := v_reasons;
  end if;
  if p_patch ? 'quick_approve_enabled' then s.quick_approve_enabled := (p_patch ->> 'quick_approve_enabled')::boolean; end if;
  if p_patch ? 'enabled' then
    s.enabled := (p_patch ->> 'enabled')::boolean;
    if s.enabled and (s.secret_set_at is null or s.token_set_at is null or s.group_id is null) then
      raise exception 'LINE_NOT_READY: enter the channel secret and access token and bind the admin group first'; end if;
  end if;
  update public.line_settings set enabled = s.enabled, events = s.events, quick_approve_enabled = s.quick_approve_enabled,
    quick_approve_max_amount = s.quick_approve_max_amount, reject_reasons = s.reject_reasons, updated_at = now(), updated_by = auth.uid() where id;
  perform public.shop_log('line', 'settings', 'line.settings', p_patch);
  return public.line_admin_settings();
end $function$;

-- ------------------------------------------------------------------------------------------------ rights
revoke all on function public.finance_mask_name(text), public.finance_notice_queue(uuid), public.finance_trg_payment_notice() from public, anon, authenticated;
revoke all on function public.finance_payment_notices_for(uuid[]), public.finance_notice_resend(uuid), public.finance_my_payment_notices(), public.finance_my_payment_notice_seen(uuid[]), public.finance_my_evidence(uuid) from public, anon;
grant execute on function public.finance_payment_notices_for(uuid[]), public.finance_notice_resend(uuid), public.finance_my_payment_notices(), public.finance_my_payment_notice_seen(uuid[]), public.finance_my_evidence(uuid) to authenticated, service_role;
notify pgrst, 'reload schema';
