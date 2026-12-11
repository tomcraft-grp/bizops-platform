-- Undoes 20261212100000_payment_verified_notice.sql. Messages already sent stay sent. The notices (the record of what customers were told) are removed with their table,
-- and the 'payment_verified' rows of line_outbox with them: export both first when that history matters. Payments, receipts and the ledger are not touched.
drop trigger if exists finance_evidence_notice on public.finance_payment_evidence;
drop function if exists public.finance_trg_payment_notice();
drop function if exists public.finance_notice_resend(uuid);
drop function if exists public.finance_payment_notices_for(uuid[]);
drop function if exists public.finance_my_payment_notices();
drop function if exists public.finance_my_payment_notice_seen(uuid[]);
drop function if exists public.finance_notice_queue(uuid);
drop function if exists public.finance_mask_name(text);
drop table if exists public.finance_payment_notices;
drop index if exists public.line_outbox_payment_once;
delete from public.line_outbox where event = 'payment_verified';
alter table public.line_outbox drop constraint line_outbox_event_check;
alter table public.line_outbox add constraint line_outbox_event_check
  check (event in ('order_new', 'slip_new', 'order_status', 'payment_issue', 'customer_notify', 'preorder', 'report'));
update public.line_settings set events = events - 'payment_verified' where id;

drop function public.finance_my_evidence(uuid);
create function public.finance_my_evidence(p_invoice uuid) returns table (
  id uuid, invoice_id uuid, status text, created_at timestamptz, claimed_amount numeric, claimed_transfer_at timestamptz, claimed_bank text, claimed_ref text, file_type text,
  reject_reason text, request_message text, verified_amount numeric, transfer_at timestamptz, bank_trans_ref text, reviewed_at timestamptz, source text, method text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public.shop_require_user();
  return query select e.id, e.invoice_id, e.status, e.created_at, e.claimed_amount, e.claimed_transfer_at, e.claimed_bank, e.claimed_ref, e.file_type,
                      e.reject_reason, e.request_message, e.verified_amount, e.transfer_at, e.bank_trans_ref, e.reviewed_at, e.source, e.method
                 from public.finance_payment_evidence e where e.invoice_id = p_invoice and e.customer_id = public.finance_my_customer() order by e.created_at desc;
end $$;
revoke all on function public.finance_my_evidence(uuid) from public, anon;
grant execute on function public.finance_my_evidence(uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.line_admin_outbox(p_filter text DEFAULT 'all'::text, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.shop_require_staff('see the LINE delivery log');
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'event', x.event, 'order_id', x.order_id, 'order_no', o.order_no, 'target_type', x.target_type, 'status', x.status,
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
      if ev not in ('order_new', 'slip_new', 'order_status', 'payment_issue', 'customer_notify', 'preorder', 'preorder_staff', 'preorder_customer') or jsonb_typeof(p_patch -> 'events' -> ev) <> 'boolean' then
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

delete from supabase_migrations.schema_migrations where version = '20261212100000';
notify pgrst, 'reload schema';
