-- Multi-channel round 2: one person, one account (docs/multichannel.md, design §5.5).
--   * customer_identities: how each account signs in (LINE, e-mail) and the history of every link and unlink. Written by a trigger on profiles, so
--     every path (sign-up, line-auth, the new functions below) is recorded the same way. History rows are never deleted.
--   * A LINE member may add an e-mail login to the same account (Edge Function customer-account); a duplicate account that has nothing in it may be
--     merged into the main account by staff (Edge Function customer-admin). Both change the auth e-mail with the admin API and then call the
--     service-role functions here, the only places where profiles.email may change.
--   * Names are never used. Phone and e-mail are hints for staff only; nothing merges by itself.

-- ------------------------------------------------------------------------------------------------------------- 1 tables and columns
create table public.customer_identities (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('line', 'email')),
  value text not null,
  linked_at timestamptz not null default now(),
  linked_by uuid,
  reason text not null,
  unlinked_at timestamptz,
  unlinked_by uuid,
  unlink_reason text
);
create unique index customer_identities_open_key on public.customer_identities (kind, value) where unlinked_at is null;
create index customer_identities_profile_idx on public.customer_identities (profile_id, linked_at desc);
alter table public.customer_identities enable row level security;
revoke all on public.customer_identities from public, anon, authenticated;

alter table public.profiles add column merged_into uuid references public.profiles(id), add column merged_at timestamptz;

-- ------------------------------------------------------------------------------------------------------------- 2 history by trigger
-- Linking a value: an open row that another account still holds for it (e.g. an address changed by hand in the dashboard) is closed first (taken_over), so the
-- history stays true and NEVER stops a sign-up or a LINE sign-in.
create function public.customer_identity_link(p_profile uuid, p_kind text, p_value text, p_by uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.customer_identities set unlinked_at = now(), unlinked_by = p_by, unlink_reason = 'taken_over'
   where kind = p_kind and value = p_value and unlinked_at is null and profile_id <> p_profile;
  insert into public.customer_identities (profile_id, kind, value, linked_by, reason) values (p_profile, p_kind, p_value, p_by, p_reason)
    on conflict (kind, value) where unlinked_at is null do nothing;
end $$;
revoke all on function public.customer_identity_link(uuid, text, text, uuid, text) from public, anon, authenticated;
create function public.profiles_identity_history() returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_reason text := nullif(current_setting('app.identity_reason', true), '');
  v_by uuid := coalesce(auth.uid(), nullif(current_setting('app.identity_actor', true), '')::uuid);
  v_old_mail text; v_new_mail text;
begin
  if tg_op = 'INSERT' then
    v_reason := coalesce(v_reason, 'sign_up');
    if new.line_user_id is not null then
      perform public.customer_identity_link(new.id, 'line', new.line_user_id, v_by, v_reason);
    end if;
    if new.email is not null and lower(new.email) not like '%.invalid' then
      perform public.customer_identity_link(new.id, 'email', lower(new.email), v_by, v_reason);
    end if;
    return null;
  end if;
  v_reason := coalesce(v_reason, 'change');
  if new.line_user_id is distinct from old.line_user_id then
    if old.line_user_id is not null then
      update public.customer_identities set unlinked_at = now(), unlinked_by = v_by, unlink_reason = v_reason
        where profile_id = new.id and kind = 'line' and value = old.line_user_id and unlinked_at is null;
    end if;
    if new.line_user_id is not null then
      perform public.customer_identity_link(new.id, 'line', new.line_user_id, v_by, v_reason);
    end if;
  end if;
  v_old_mail := case when old.email is not null and lower(old.email) not like '%.invalid' then lower(old.email) end;
  v_new_mail := case when new.email is not null and lower(new.email) not like '%.invalid' then lower(new.email) end;
  if v_new_mail is distinct from v_old_mail then
    if v_old_mail is not null then
      update public.customer_identities set unlinked_at = now(), unlinked_by = v_by, unlink_reason = v_reason
        where profile_id = new.id and kind = 'email' and value = v_old_mail and unlinked_at is null;
    end if;
    if v_new_mail is not null then
      perform public.customer_identity_link(new.id, 'email', v_new_mail, v_by, v_reason);
    end if;
  end if;
  return null;
end $$;
revoke all on function public.profiles_identity_history() from public, anon, authenticated;
create trigger profiles_identity_history after insert or update of email, line_user_id on public.profiles
  for each row execute function public.profiles_identity_history();

-- what people use today, as history that starts when the account was made
insert into public.customer_identities (profile_id, kind, value, linked_at, reason)
  select id, 'line', line_user_id, created_at, 'backfill' from public.profiles where line_user_id is not null;
insert into public.customer_identities (profile_id, kind, value, linked_at, reason)
  select id, 'email', lower(email), created_at, 'backfill' from public.profiles where email is not null and lower(email) not like '%.invalid';

-- ------------------------------------------------------------------------------------------------------------- 3 who may change the e-mail and the status
-- As before, except: the two service-role functions below may change the e-mail (app.identity_change) and the merge may disable the duplicate
-- (app.customer_merge). Those settings are local to one transaction and only these functions set them.
create or replace function public.protect_profile_columns()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.email is distinct from old.email and coalesce(current_setting('app.identity_change', true), '') <> 'on' then
    raise exception 'email cannot be changed on profiles directly';
  end if;
  if new.line_user_id is distinct from old.line_user_id and auth.uid() is not null then
    raise exception 'line_user_id cannot be changed';
  end if;
  if (new.role is distinct from old.role or new.status is distinct from old.status) and coalesce(current_setting('app.customer_merge', true), '') <> 'on' then
    if old.role = 'SUPER_ADMIN' then
      raise exception 'a SUPER_ADMIN role/status cannot be changed';
    end if;
    if auth.uid() = old.id then
      raise exception 'you cannot change your own role or status';
    end if;
    if public.current_profile_role() is distinct from 'SUPER_ADMIN' then
      raise exception 'only SUPER_ADMIN can change another user''s role or status';
    end if;
  end if;
  new.updated_at = now();
  return new;
end;
$function$;

-- ------------------------------------------------------------------------------------------------------------- 4 is an account empty?
-- Empty = no row anywhere that points at it, except the things that are not history of money or goods. The list of tables is read at run time,
-- so a table added later counts without anybody changing this function.
create function public.customer_is_empty(p uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; v_found text[] := '{}'; v boolean;
begin
  for r in
    select distinct cl.relname as tbl, a.attname as col
      from pg_constraint c join pg_class cl on cl.oid = c.conrelid join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.connamespace = 'public'::regnamespace and array_length(c.conkey, 1) = 1
       and c.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
       and not (cl.relname = 'profiles' and a.attname = 'id')
       and cl.relname not in ('customer_attribution', 'shop_visits', 'customer_password_resets', 'shop_member_categories', 'line_bind_codes', 'tg_bind_codes', 'shop_addresses', 'customer_identities', 'auth_audit_logs')
     order by 1, 2
  loop
    execute format('select exists (select 1 from public.%I where %I = $1)', r.tbl, r.col) into v using p;
    if v and not r.tbl = any (v_found) then v_found := v_found || r.tbl; end if;
  end loop;
  return jsonb_build_object('empty', cardinality(v_found) = 0, 'found', to_jsonb(v_found));
end $$;
revoke all on function public.customer_is_empty(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------------------- 5 the login e-mail (service role)
create function public.customer_set_login_email(p_profile uuid, p_email text, p_actor uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_role text; v_mail text := lower(trim(coalesce(p_email, '')));
begin
  if v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'BAD_EMAIL'; end if;
  select role into v_role from public.profiles where id = p_profile for update;
  if v_role is null then raise exception 'NOT_FOUND'; end if;
  if v_role <> 'USER' then raise exception 'NOT_CUSTOMER'; end if;
  perform set_config('app.identity_change', 'on', true), set_config('app.identity_reason', coalesce(p_reason, 'change'), true),
          set_config('app.identity_actor', coalesce(p_actor::text, ''), true);
  update public.profiles set email = v_mail where id = p_profile;
  perform set_config('app.identity_change', '', true), set_config('app.identity_reason', '', true), set_config('app.identity_actor', '', true);
end $$;
revoke all on function public.customer_set_login_email(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.customer_set_login_email(uuid, text, uuid, text) to service_role;

-- ------------------------------------------------------------------------------------------------------------- 6 merging an empty duplicate (service role)
create function public.customer_merge_check(p_main uuid, p_dup uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.profiles; d public.profiles; v_empty jsonb; m_mail boolean; d_mail boolean;
begin
  if not exists (select 1 from public.profiles where id = p_actor and status = 'active' and role in ('ADMIN', 'SUPER_ADMIN')) then raise exception 'NOT_ALLOWED'; end if;
  if p_main is null or p_dup is null then raise exception 'NOT_FOUND'; end if;
  if p_main = p_dup then raise exception 'SAME'; end if;
  -- the lower id is locked first, so two merges of the same pair cannot wait for each other
  perform 1 from public.profiles where id in (p_main, p_dup) order by id for update;
  select * into m from public.profiles where id = p_main;
  select * into d from public.profiles where id = p_dup;
  if m.id is null or d.id is null then raise exception 'NOT_FOUND'; end if;
  if m.role <> 'USER' or d.role <> 'USER' then raise exception 'NOT_CUSTOMER'; end if;
  if m.status <> 'active' or m.merged_into is not null then raise exception 'MAIN_INACTIVE'; end if;
  if d.merged_into is not null then raise exception 'ALREADY_MERGED'; end if;
  v_empty := public.customer_is_empty(p_dup);
  if not (v_empty ->> 'empty')::boolean then
    raise exception 'NOT_EMPTY: %', (select string_agg(x, ', ') from jsonb_array_elements_text(v_empty -> 'found') x);
  end if;
  m_mail := lower(m.email) not like '%.invalid'; d_mail := lower(d.email) not like '%.invalid';
  if m.line_user_id is not null and d.line_user_id is not null then raise exception 'BOTH_LINE'; end if;
  if m_mail and d_mail then raise exception 'BOTH_EMAIL'; end if;
  if d.line_user_id is null and not d_mail then raise exception 'NOTHING_TO_MOVE'; end if;
  return jsonb_build_object('dup_email', case when d_mail then lower(d.email) end, 'dup_line', d.line_user_id is not null);
end $$;
revoke all on function public.customer_merge_check(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.customer_merge_check(uuid, uuid, uuid) to service_role;

create function public.customer_merge_finish(p_main uuid, p_dup uuid, p_actor uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare r jsonb; v_line text; v_mail text := nullif(lower(trim(coalesce(p_email, ''))), ''); v_names jsonb;
begin
  r := public.customer_merge_check(p_main, p_dup, p_actor);
  if (r ->> 'dup_email') is distinct from v_mail then raise exception 'EMAIL_MISMATCH'; end if;
  perform set_config('app.identity_change', 'on', true), set_config('app.customer_merge', 'on', true),
          set_config('app.identity_reason', 'merge', true), set_config('app.identity_actor', p_actor::text, true);
  if (r ->> 'dup_line')::boolean then
    select line_user_id into v_line from public.profiles where id = p_dup;
    update public.profiles set line_user_id = null where id = p_dup;
    update public.profiles set line_user_id = v_line where id = p_main;
  end if;
  if v_mail is not null then
    update public.profiles set email = 'merged_' || p_dup || '@merged.invalid' where id = p_dup;
    update public.profiles set email = v_mail where id = p_main;
  end if;
  -- the duplicate's addresses go with the person; the main account keeps its own default
  update public.shop_addresses set is_default = false
   where profile_id = p_dup and is_default and exists (select 1 from public.shop_addresses a where a.profile_id = p_main and a.is_default);
  update public.shop_addresses set profile_id = p_main where profile_id = p_dup;
  update public.profiles set status = 'disabled', merged_into = p_main, merged_at = now() where id = p_dup;
  select jsonb_build_object('main_name', (select display_name from public.profiles where id = p_main), 'dup_name', (select display_name from public.profiles where id = p_dup)) into v_names;
  insert into public.auth_audit_logs (actor_id, action, detail)
    values (p_actor, 'customer_merge', jsonb_build_object('main', p_main, 'dup', p_dup, 'moved_line', v_line is not null, 'moved_email', v_mail is not null) || v_names);
  perform set_config('app.identity_change', '', true), set_config('app.customer_merge', '', true),
          set_config('app.identity_reason', '', true), set_config('app.identity_actor', '', true);
end $$;
revoke all on function public.customer_merge_finish(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.customer_merge_finish(uuid, uuid, uuid, text) to service_role;

-- ------------------------------------------------------------------------------------------------------------- 7 what staff read
create function public.shop_member_identities(p_profile uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('see how members sign in');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'kind', i.kind,
      'value', case when i.kind = 'line' then left(i.value, 4) || '…' || right(i.value, 4) else i.value end,
      'linked_at', i.linked_at, 'linked_by', (select display_name from public.profiles where id = i.linked_by), 'reason', i.reason,
      'unlinked_at', i.unlinked_at, 'unlinked_by', (select display_name from public.profiles where id = i.unlinked_by), 'unlink_reason', i.unlink_reason)
      order by coalesce(i.unlinked_at, i.linked_at) desc, i.id desc)
    from public.customer_identities i where i.profile_id = p_profile), '[]'::jsonb);
end $$;
revoke all on function public.shop_member_identities(uuid) from public, anon;
grant execute on function public.shop_member_identities(uuid) to authenticated;

-- pairs of active customer accounts with the same phone (9 digits or more) or the same real e-mail; names are never compared
create function public.shop_member_duplicates() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('see duplicate members');
  return coalesce((
    with p as (
      select id, display_name, created_at, line_user_id is not null as has_line, lower(email) not like '%.invalid' as has_mail,
             nullif(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), '') as digits, lower(email) as mail
        from public.profiles where role = 'USER' and status = 'active' and merged_into is null
    ), side as (
      select p.*, public.customer_is_empty(p.id) as e from p
    ), pairs as (
      select a.id as a_id, b.id as b_id, case when a.digits = b.digits and length(a.digits) >= 9 then 'phone' else 'email' end as why
        from p a join p b on a.id < b.id
       where (a.digits = b.digits and length(a.digits) >= 9) or (a.has_mail and b.has_mail and a.mail = b.mail)
    )
    select jsonb_agg(jsonb_build_object('why', x.why, 'a', jsonb_build_object('id', sa.id, 'name', sa.display_name, 'created_at', sa.created_at, 'way', case when sa.has_line and sa.has_mail then 'both' when sa.has_line then 'line' else 'email' end, 'empty', (sa.e ->> 'empty')::boolean, 'found', sa.e -> 'found'), 'b', jsonb_build_object('id', sb.id, 'name', sb.display_name, 'created_at', sb.created_at, 'way', case when sb.has_line and sb.has_mail then 'both' when sb.has_line then 'line' else 'email' end, 'empty', (sb.e ->> 'empty')::boolean, 'found', sb.e -> 'found')) order by x.why, x.a_id)
      from pairs x join side sa on sa.id = x.a_id join side sb on sb.id = x.b_id), '[]'::jsonb);
end $$;
revoke all on function public.shop_member_duplicates() from public, anon;
grant execute on function public.shop_member_duplicates() to authenticated;
