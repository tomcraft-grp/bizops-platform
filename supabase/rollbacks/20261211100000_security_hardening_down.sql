-- Undoes 20261211100000_security_hardening.sql. It opens again what that release closed, so use it only if the release itself causes trouble.
-- Not brought back: staff roles removed and sessions ended while it was live (they are in auth_audit_logs: staff_roles_removed, status_change), and the
-- connection mark of sign-in attempts. Table rights: the writes of the app stay as they are, a guest does not get the six helper functions back, and the old "everything for everybody" grants, which nothing used
-- and row security blocked, are NOT given back (nothing in the app or the functions needs them).
drop trigger if exists profile_access_changed_trg on public.profiles;
drop function if exists public.profile_access_changed();

CREATE OR REPLACE FUNCTION public.current_profile_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select role from public.profiles where id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.customer_app_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when p.role = 'SUPER_ADMIN' then 'admin'
    else (select r.role from public.customer_app_staff_roles r where r.user_id = p.id)
  end
  from public.profiles p
  where p.id = auth.uid() and p.status = 'active'
$function$;

CREATE OR REPLACE FUNCTION public.expense_remove_attachment(p_attachment uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.expense_attachments; cl public.expense_claims;
begin
  select * into a from public.expense_attachments where id = p_attachment;
  if not found then raise exception 'Attachment not found'; end if;
  select * into cl from public.expense_claims where id = a.expense_id for update;
  if cl.created_by <> auth.uid() then raise exception 'You can only change your own expenses' using errcode = '42501'; end if;
  if cl.status not in ('draft', 'rejected') then raise exception 'Receipts can only be removed while the expense is a draft'; end if;
  delete from public.expense_attachments where id = p_attachment;
  perform public.expense_log('expense', cl.id::text, cl.id, 'attachment.removed', null, cl.status, a.file_name, null);
end $function$;

CREATE OR REPLACE FUNCTION public.finance_ensure_customer()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); v_id uuid; v_prof public.profiles;
begin
  if v_uid is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  select id into v_id from public.finance_customers where profile_id = v_uid;
  if v_id is not null then return v_id; end if;
  select * into v_prof from public.profiles where id = v_uid and status = 'active';
  if not found then raise exception 'This account is not active' using errcode = '42501'; end if;
  insert into public.finance_customers (code, name, profile_id, created_by)
    values ('LINE-' || upper(substr(replace(v_uid::text, '-', ''), 1, 10)), coalesce(nullif(btrim(v_prof.display_name), ''), 'Customer'), v_uid, v_uid)
    returning id into v_id;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.finance_can_as(p_user uuid, p_cap text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(array_position(array['viewer', 'clerk', 'verifier', 'manager'],
      (select case when p.role = 'SUPER_ADMIN' then 'manager' else (select r.role from public.finance_staff_roles r where r.user_id = p.id) end
         from public.profiles p where p.id = p_user and p.status = 'active'))
    >= case p_cap when 'view' then 1 when 'invoice' then 2 when 'verify' then 3 when 'manage' then 4 else 99 end, false)
$function$;

CREATE OR REPLACE FUNCTION public.finance_my_customer()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select id from public.finance_customers where profile_id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION public.finance_my_payment_policy()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  return coalesce((select c.payment_policy from public.finance_customers c where c.profile_id = auth.uid()), 'partial');
end $function$;

CREATE OR REPLACE FUNCTION public.finance_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when p.role = 'SUPER_ADMIN' then 'manager'
              else (select r.role from public.finance_staff_roles r where r.user_id = p.id) end
  from public.profiles p where p.id = auth.uid() and p.status = 'active'
$function$;

CREATE OR REPLACE FUNCTION public.gd_close(p_id uuid, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.goods_deposits; v_as text;
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  if p_note is not null and length(p_note) > 500 then raise exception 'GD_NOTE_TOO_LONG: the note is at most 500 characters' using errcode = '22023'; end if;
  select * into d from public.goods_deposits where id = p_id for update;
  if not found then raise exception 'GD_NOT_FOUND: this deposit was not found' using errcode = '42501'; end if;
  if public.shop_is_staff() then v_as := 'staff';
  elsif d.profile_id = auth.uid() then v_as := 'customer';
  else raise exception 'GD_NOT_FOUND: this deposit was not found' using errcode = '42501'; end if;
  if d.status = 'closed' then raise exception 'GD_ALREADY_CLOSED: this deposit has already been ended' using errcode = '22023'; end if;
  update public.goods_deposits set status = 'closed', closed_at = now(), closed_by = auth.uid(), closed_as = v_as, close_note = nullif(btrim(p_note), '') where id = p_id;
  perform public.shop_log('goods_deposit', p_id::text, 'goods_deposit.close', jsonb_build_object('no', d.deposit_no, 'as', v_as));
  return public.gd_view(p_id);
end $function$;

CREATE OR REPLACE FUNCTION public.gd_my()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(public.gd_view(d.id) order by d.status, d.created_at desc) from (
    select id, status, created_at from public.goods_deposits where profile_id = auth.uid() and (status = 'active' or closed_at > now() - interval '60 days')
     order by status, created_at desc limit 50) d), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.gd_view(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('id', d.id, 'deposit_no', d.deposit_no, 'status', d.status, 'profile_id', d.profile_id, 'customer_name', d.customer_name,
    'customer_phone', d.customer_phone, 'note', d.note, 'created_at', d.created_at, 'created_by_name', coalesce(cb.display_name, cb.email),
    'closed_at', d.closed_at, 'closed_as', d.closed_as, 'closed_by_name', coalesce(xb.display_name, xb.email), 'close_note', d.close_note,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('line_no', l.line_no, 'sku_code', l.sku_code, 'item_name', l.item_name, 'unit', l.unit, 'qty', l.qty) order by l.line_no)
                       from public.goods_deposit_lines l where l.deposit_id = d.id), '[]'::jsonb))
  from public.goods_deposits d left join public.profiles cb on cb.id = d.created_by left join public.profiles xb on xb.id = d.closed_by
  where d.id = p_id
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, new.raw_user_meta_data->>'display_name');
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.recent_login_failures(p_email text, p_minutes integer DEFAULT 15)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select count(*)::int from public.login_attempts
  where email = p_email and success = false and created_at > now() - (p_minutes || ' minutes')::interval;
$function$;

CREATE OR REPLACE FUNCTION public.record_login_attempt(p_email text, p_success boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_email text := trim(coalesce(p_email, ''));
begin
  -- Ignore junk: not an email shape or absurdly long (the email is stored exactly as typed, like the old insert,
  -- so recent_login_failures(p_email) keeps matching).
  if length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' or p_success is null then return; end if;
  -- Flood cap: at most 20 recorded attempts per email per minute.
  if (select count(*) from public.login_attempts where email = v_email and created_at > now() - interval '1 minute') >= 20 then return; end if;
  insert into public.login_attempts (email, success) values (v_email, p_success);
end $function$;

drop function if exists public.login_client();
drop index if exists public.login_attempts_client_idx;
alter table public.login_attempts drop column if exists client;

alter table public.profiles drop constraint if exists profiles_display_name_length;
drop policy if exists "own profile or the owner can update profiles" on public.profiles;
create policy "self or admin can update profiles" on public.profiles for update to authenticated
  using ((id = auth.uid()) or (public.current_profile_role() = any (array['ADMIN', 'SUPER_ADMIN'])));
grant update on public.profiles to authenticated;

alter default privileges for role postgres in schema public grant all on tables to anon, authenticated;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated;
