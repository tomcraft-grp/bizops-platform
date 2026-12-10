-- Security hardening (audit 2026-12, docs/security/2026-12-security-audit.md). Every point below was first proven with supabase/tests/security_access.sql,
-- which signs in as made-up people and calls the database directly, the way somebody with a browser console would.
--   1 Access taken back is really gone   a finance / expense / page-designer role stayed behind when an ADMIN became a customer again, and still worked.
--   2 A disabled account is really off   current_profile_role() ignored the status; the sessions went on. Now: no role, no customer record, no session.
--   3 Profiles                           an ADMIN could rewrite anybody's name, phone and consent. Now: your own row, or a SUPER_ADMIN.
--   4 Table rights                       old tables gave everybody every right (row security was the only wall). Now: read only, plus the few writes the app makes.
--   5 The sign-in lockout                a stranger could lock the owner out by reporting failures for the owner's address. Now counted per connection.
--   6 Small ones                         a staff e-mail address on a customer's deposit, the length of a name.
-- No business rule, amount or row of data changes. Both the app before and after this release work with it.
-- Rollback: supabase/rollbacks/20261210100000_security_hardening_down.sql.

-- ------------------------------------------------------------------------------------------------------------- 1 + 2 who somebody is
create or replace function public.current_profile_role() returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and status = 'active';
$$;

-- a finance or page-designer role counts only while the person is back-office staff (the only people finance_set_role / the DEV APP page give one to)
create or replace function public.finance_role() returns text language sql stable security definer set search_path = public as $$
  select case when p.role = 'SUPER_ADMIN' then 'manager'
              when p.role = 'ADMIN' then (select r.role from public.finance_staff_roles r where r.user_id = p.id) end
  from public.profiles p where p.id = auth.uid() and p.status = 'active'
$$;

-- the same question about somebody else (the slip reader asks it without a signed-in person)
create or replace function public.finance_can_as(p_user uuid, p_cap text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(array_position(array['viewer', 'clerk', 'verifier', 'manager'],
      (select case when p.role = 'SUPER_ADMIN' then 'manager' when p.role = 'ADMIN' then (select r.role from public.finance_staff_roles r where r.user_id = p.id) end
         from public.profiles p where p.id = p_user and p.status = 'active'))
    >= case p_cap when 'view' then 1 when 'invoice' then 2 when 'verify' then 3 when 'manage' then 4 else 99 end, false)
$$;

create or replace function public.customer_app_role() returns text language sql stable security definer set search_path = public as $$
  select case
    when p.role = 'SUPER_ADMIN' then 'admin'
    when p.role = 'ADMIN' then (select r.role from public.customer_app_staff_roles r where r.user_id = p.id)
  end
  from public.profiles p
  where p.id = auth.uid() and p.status = 'active'
$$;

-- What must happen when the access of a person changes, whoever changes it and from wherever (the members page, the SQL editor):
--   back office -> customer   their staff roles are removed (an employee who is not back-office staff can be given an expense role again on purpose)
--   active -> disabled        they are signed out everywhere (a token already handed out lives up to an hour, but answers as nobody: see above)
create or replace function public.profile_access_changed() returns trigger language plpgsql security definer set search_path = public as $$
declare v_fin text; v_exp text; v_app text; v_gone jsonb;
begin
  if old.role in ('ADMIN', 'SUPER_ADMIN') and new.role not in ('ADMIN', 'SUPER_ADMIN') then
    delete from public.finance_staff_roles where user_id = new.id returning role into v_fin;
    delete from public.expense_staff_roles where user_id = new.id returning role into v_exp;
    delete from public.customer_app_staff_roles where user_id = new.id returning role into v_app;
    v_gone := jsonb_strip_nulls(jsonb_build_object('finance', v_fin, 'expenses', v_exp, 'customer_app', v_app));
    if v_gone <> '{}'::jsonb then
      insert into public.auth_audit_logs (actor_id, action, detail)
        values (auth.uid(), 'staff_roles_removed', jsonb_build_object('target', new.id, 'target_name', new.display_name, 'roles', v_gone));
    end if;
  end if;
  if new.status is distinct from old.status then
    insert into public.auth_audit_logs (actor_id, action, detail)
      values (auth.uid(), 'status_change', jsonb_build_object('target', new.id, 'target_name', new.display_name, 'from', old.status, 'to', new.status));
    if new.status <> 'active' then delete from auth.sessions where user_id = new.id; end if;
  end if;
  return null;
end $$;
revoke all on function public.profile_access_changed() from public, anon, authenticated;
create trigger profile_access_changed_trg after update of role, status on public.profiles
  for each row when (old.role is distinct from new.role or old.status is distinct from new.status) execute function public.profile_access_changed();

-- the customer's own money: a disabled account has no customer record, so no wallet, invoice, QR, deposit or slip
create or replace function public.finance_my_customer() returns uuid language sql stable security definer set search_path = public as $$
  select c.id from public.finance_customers c join public.profiles p on p.id = c.profile_id where c.profile_id = auth.uid() and p.status = 'active'
$$;

create or replace function public.finance_ensure_customer() returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid; v_prof public.profiles;
begin
  if v_uid is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  select * into v_prof from public.profiles where id = v_uid and status = 'active';
  if not found then raise exception 'This account is not active' using errcode = '42501'; end if;
  select id into v_id from public.finance_customers where profile_id = v_uid;
  if v_id is not null then return v_id; end if;
  insert into public.finance_customers (code, name, profile_id, created_by)
    values ('LINE-' || upper(substr(replace(v_uid::text, '-', ''), 1, 10)), coalesce(nullif(btrim(v_prof.display_name), ''), 'Customer'), v_uid, v_uid)
    returning id into v_id;
  return v_id;
end $$;

create or replace function public.finance_my_payment_policy() returns text language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_user();
  return coalesce((select c.payment_policy from public.finance_customers c where c.profile_id = auth.uid()), 'partial');
end $$;

-- the functions that only looked at "signed in", not at "active"
create or replace function public.gd_my() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_user();
  return coalesce((select jsonb_agg(public.gd_view(d.id) order by d.status, d.created_at desc) from (
    select id, status, created_at from public.goods_deposits where profile_id = auth.uid() and (status = 'active' or closed_at > now() - interval '60 days')
     order by status, created_at desc limit 50) d), '[]'::jsonb);
end $$;

create or replace function public.gd_close(p_id uuid, p_note text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.goods_deposits; v_as text;
begin
  perform public.shop_require_user();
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
end $$;

-- 6: who recorded it, for a customer: the display name of the member of staff, never their e-mail address
create or replace function public.gd_view(p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', d.id, 'deposit_no', d.deposit_no, 'status', d.status, 'profile_id', d.profile_id, 'customer_name', d.customer_name,
    'customer_phone', d.customer_phone, 'note', d.note, 'created_at', d.created_at, 'created_by_name', coalesce(cb.display_name, case when public.shop_is_staff() then cb.email end),
    'closed_at', d.closed_at, 'closed_as', d.closed_as, 'closed_by_name', coalesce(xb.display_name, case when public.shop_is_staff() then xb.email end), 'close_note', d.close_note,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('line_no', l.line_no, 'sku_code', l.sku_code, 'item_name', l.item_name, 'unit', l.unit, 'qty', l.qty) order by l.line_no)
                       from public.goods_deposit_lines l where l.deposit_id = d.id), '[]'::jsonb))
  from public.goods_deposits d left join public.profiles cb on cb.id = d.created_by left join public.profiles xb on xb.id = d.closed_by
  where d.id = p_id
$$;

create or replace function public.expense_remove_attachment(p_attachment uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.expense_attachments; cl public.expense_claims;
begin
  perform public.expense_require('create', 'change expenses');
  select * into a from public.expense_attachments where id = p_attachment;
  if not found then raise exception 'Attachment not found'; end if;
  select * into cl from public.expense_claims where id = a.expense_id for update;
  if cl.created_by <> auth.uid() then raise exception 'You can only change your own expenses' using errcode = '42501'; end if;
  if cl.status not in ('draft', 'rejected') then raise exception 'Receipts can only be removed while the expense is a draft'; end if;
  delete from public.expense_attachments where id = p_attachment;
  perform public.expense_log('expense', cl.id::text, cl.id, 'attachment.removed', null, cl.status, a.file_name, null);
end $$;

-- ------------------------------------------------------------------------------------------------------------- 3 profiles
drop policy "self or admin can update profiles" on public.profiles;
create policy "own profile or the owner can update profiles" on public.profiles for update to authenticated
  using ((id = auth.uid() and status = 'active') or public.current_profile_role() = 'SUPER_ADMIN')
  with check (id = auth.uid() or public.current_profile_role() = 'SUPER_ADMIN');
alter table public.profiles add constraint profiles_display_name_length check (display_name is null or char_length(display_name) <= 100);

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, left(new.raw_user_meta_data->>'display_name', 100));   -- a long name must never stop a sign-up
  return new;
end;
$$;

-- ------------------------------------------------------------------------------------------------------------- 4 table rights
-- A guest reads nothing from a table (the sign-in helpers and the published page are functions). A signed-in person keeps exactly the reading they had, and
-- row security still decides which rows. Writing happens in functions, except for the writes listed here, which the app makes itself.
do $$
declare t record; v_read boolean;
begin
  for t in select c.oid, c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') loop
    v_read := has_table_privilege('authenticated', t.oid, 'SELECT');
    execute format('revoke all on public.%I from public, anon, authenticated', t.relname);
    if v_read then execute format('grant select on public.%I to authenticated', t.relname); end if;
  end loop;
end $$;
-- a role is given by line_member_set_access and the sign-up e-mail, LINE id and dates are never edited: no right to write those columns at all
grant update (display_name, phone, pdpa_consent_at, status) on public.profiles to authenticated;
grant insert on public.customer_apps to authenticated;                           -- DEV APP Customer: drafts and templates (row security: designers)
grant insert, update, delete on public.customer_app_layouts to authenticated;
grant insert, delete on public.customer_app_templates to authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;

-- helpers a guest has no use for
revoke execute on function public.current_profile_role(), public.feedback_actor_label(), public.feedback_clean_path(text), public.feedback_is_staff(),
  public.feedback_transition_ok(text, text), public.sku_format(text, bigint) from public, anon;
grant execute on function public.current_profile_role(), public.feedback_actor_label(), public.feedback_clean_path(text), public.feedback_is_staff(),
  public.feedback_transition_ok(text, text), public.sku_format(text, bigint) to authenticated, service_role;

-- from now on a new table, sequence or function is closed until its migration opens it. (PostgreSQL itself still lets PUBLIC execute a new function; the
-- migrations revoke that one by one, and tests G3, M1 and D5 of security_access.sql fail when one forgets.)
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;

-- ------------------------------------------------------------------------------------------------------------- 5 the sign-in lockout
-- The sign-in page waits after 5 failures for an address within 15 minutes. The count now belongs to the connection that failed, so nobody can lock somebody
-- else out from outside, or ask how often somebody else failed. Supabase Auth keeps its own limit per connection on the password check itself.
alter table public.login_attempts add column client text;                        -- a one-way mark of the connection (no address is stored); null = not known
create index login_attempts_client_idx on public.login_attempts (client, created_at desc) where client is not null;

create or replace function public.login_client() returns text language plpgsql stable set search_path = public as $$
declare h text := current_setting('request.headers', true); v text;
begin
  if coalesce(h, '') = '' then return null; end if;
  v := nullif(btrim(h::jsonb ->> 'cf-connecting-ip'), '');                       -- written by Cloudflare in front of Supabase; a caller cannot choose it
  return case when v is not null then left(encode(sha256(convert_to('bizops.login|' || v, 'utf8')), 'hex'), 24) end;
exception when others then return null;
end $$;
revoke all on function public.login_client() from public, anon, authenticated;

create or replace function public.recent_login_failures(p_email text, p_minutes integer default 15) returns integer language sql stable security definer set search_path = public as $$
  select count(*)::int from public.login_attempts
  where email = p_email and success = false and created_at > now() - (p_minutes || ' minutes')::interval
    and (public.login_client() is null or client = public.login_client());       -- the connection is not known: count all, as before
$$;

create or replace function public.record_login_attempt(p_email text, p_success boolean) returns void language plpgsql security definer set search_path = public as $$
declare
  v_email text := trim(coalesce(p_email, '')); v_client text := public.login_client();
begin
  -- Ignore junk: not an email shape or absurdly long (the email is stored exactly as typed, like the old insert,
  -- so recent_login_failures(p_email) keeps matching).
  if length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' or p_success is null then return; end if;
  -- Flood caps: at most 20 recorded attempts per email per minute from one connection, and 60 per minute from one connection whatever the email.
  if (select count(*) from public.login_attempts where email = v_email and client is not distinct from v_client and created_at > now() - interval '1 minute') >= 20 then return; end if;
  if v_client is not null and (select count(*) from public.login_attempts where client = v_client and created_at > now() - interval '1 minute') >= 60 then return; end if;
  insert into public.login_attempts (email, success, client) values (v_email, p_success, v_client);
end $$;
