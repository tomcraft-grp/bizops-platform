-- Rolls back 20261215100000_customer_identities.sql: protect_profile_columns() exactly as before, then the trigger, the functions, the history table and the
-- merge columns are dropped. The audit rows (auth_audit_logs: customer_merge, customer_login_added) stay.
-- It refuses when it would leave someone unable to sign in or lose a merge, unless you mean it:
--   * a LINE member whose login e-mail is now a real address: the OLD line-auth finds LINE members by the synthetic address only and would make a NEW,
--     empty account for them. Never take line-auth back once this has happened; this file only drops the database part.
--   * merged accounts (profiles.merged_into): which account was merged into which is lost (the audit log keeps it).
--   set local app.identity_down_force = 'on';      (in the same transaction, before this file)
-- Order: the app (gh-pages before this release), then the Edge Functions customer-account / customer-admin (line-auth stays), then this file.
-- Afterwards delete version 20261215100000 from supabase_migrations.schema_migrations.
do $$ begin
  if coalesce(current_setting('app.identity_down_force', true), '') <> 'on' and (
       exists (select 1 from public.profiles where line_user_id is not null and lower(email) not like '%.invalid')
       or exists (select 1 from public.profiles where merged_into is not null)) then
    raise exception 'LINE members with an e-mail login or merged accounts exist. Set app.identity_down_force = on in this transaction to drop the history anyway.';
  end if;
end $$;

create or replace function public.protect_profile_columns()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.email is distinct from old.email then
    raise exception 'email cannot be changed on profiles directly';
  end if;
  if new.line_user_id is distinct from old.line_user_id and auth.uid() is not null then
    raise exception 'line_user_id cannot be changed';
  end if;
  if new.role is distinct from old.role or new.status is distinct from old.status then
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

drop trigger if exists profiles_identity_history on public.profiles;
drop function if exists public.profiles_identity_history();
drop function if exists public.customer_identity_link(uuid, text, text, uuid, text);
drop function if exists public.shop_member_duplicates();
drop function if exists public.shop_member_identities(uuid);
drop function if exists public.customer_merge_finish(uuid, uuid, uuid, text);
drop function if exists public.customer_merge_check(uuid, uuid, uuid);
drop function if exists public.customer_set_login_email(uuid, text, uuid, text);
drop function if exists public.customer_is_empty(uuid);
drop table if exists public.customer_identities;
alter table public.profiles drop column if exists merged_at, drop column if exists merged_into;
