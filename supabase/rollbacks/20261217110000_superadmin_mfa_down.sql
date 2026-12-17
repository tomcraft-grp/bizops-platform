-- Undo 20261217110000_superadmin_mfa.sql. Order matters: unhook PostgREST first, so no request runs a function that is about to go.
alter role authenticator reset pgrst.db_pre_request;
notify pgrst, 'reload config';
drop policy if exists "super admins need two-step sign-in" on storage.objects;
drop function if exists public.mfa_pre_request();
drop function if exists public.mfa_satisfied();
-- Factors people set up in their authenticator apps stay in auth.mfa_factors; they do no harm (nothing asks for them any more).
