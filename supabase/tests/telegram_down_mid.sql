-- Between the migration and the rollback in the rollback proof: a Super Admin saves a token (so the proof shows that the rollback removes the Telegram secrets).
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1), 'role', 'authenticated')::text, true);
select public.tg_admin_set_token('123456789:AAHproof_token-0123456789abcdefghijklmn');
select set_config('request.jwt.claims', '', true);
