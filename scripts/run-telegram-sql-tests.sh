#!/bin/bash
# Telegram migration + its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
exec "$(dirname "$0")/run-sql-tests.sh" TELEGRAM_TESTS supabase/tests/telegram_pre.sql supabase/tests/prod_dry_run_prelude.sql supabase/migrations/20261204100000_telegram_notifications.sql supabase/tests/telegram_notifications.sql
