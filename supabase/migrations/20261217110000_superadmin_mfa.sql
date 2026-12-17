-- Two-step sign-in for SUPER_ADMIN (docs/mfa.md, design docs/superpowers/specs/2026-12-17-superadmin-mfa-design.md).
-- A SUPER_ADMIN who has typed only the password holds a token with aal = 'aal1'; after the 6-digit code from the authenticator app
-- Supabase Auth issues aal = 'aal2'. From here on the server refuses an aal1 SUPER_ADMIN everywhere it matters:
--   * the API (PostgREST: every table and every RPC) through a pre-request check,
--   * Storage (files) through one restrictive rule on storage.objects,
--   * the Edge Functions that trust a SUPER_ADMIN check the token themselves (supabase/functions/_shared/aal.ts).
-- ADMINs (LINE sign-in), customers and guests are not affected.
-- Undo: supabase/rollbacks/20261217110000_superadmin_mfa_down.sql (it unhooks PostgREST FIRST).

-- 1. the check: false only for a SUPER_ADMIN whose token is not aal2 ----------------------------------------------------------
create or replace function public.mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'SUPER_ADMIN');
$$;
comment on function public.mfa_satisfied() is 'Two-step sign-in: false only for a SUPER_ADMIN whose token has not passed the 6-digit code (aal2). See docs/mfa.md.';
revoke all on function public.mfa_satisfied() from public;
grant execute on function public.mfa_satisfied() to anon, authenticated, service_role;

-- 2. PostgREST runs this before every request, as the caller ---------------------------------------------------------------------
-- 42501 = HTTP 403. The app reads the message MFA_REQUIRED and shows the code screen (src/auth/mfa.ts).
-- The sign-in record (record_login_attempt) still goes through, so a SUPER_ADMIN's sign-in is logged before the code.
create or replace function public.mfa_pre_request()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if coalesce(current_setting('request.path', true), '') = '/rpc/record_login_attempt' then
    return;
  end if;
  if not public.mfa_satisfied() then
    raise exception 'MFA_REQUIRED: a SUPER_ADMIN must enter the 6-digit code from the authenticator app'
      using errcode = '42501', hint = 'mfa_required';
  end if;
end;
$$;
comment on function public.mfa_pre_request() is 'PostgREST pre-request (pgrst.db_pre_request): refuses a SUPER_ADMIN without the two-step sign-in. See docs/mfa.md.';
revoke all on function public.mfa_pre_request() from public;
grant execute on function public.mfa_pre_request() to anon, authenticated, service_role;

-- 3. Storage: the same rule for files, on top of every existing rule (restrictive = AND) -------------------------------------
drop policy if exists "super admins need two-step sign-in" on storage.objects;
create policy "super admins need two-step sign-in" on storage.objects
  as restrictive for all to authenticated
  using (public.mfa_satisfied())
  with check (public.mfa_satisfied());

-- 4. hook PostgREST (last, after the function exists and is granted) -------------------------------------------------------------
alter role authenticator set pgrst.db_pre_request = 'public.mfa_pre_request';
notify pgrst, 'reload config';
