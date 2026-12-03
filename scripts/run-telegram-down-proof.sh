#!/bin/bash
# Proves supabase/rollbacks/20261204100000_telegram_notifications_down.sql in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" TELEGRAM_DOWN supabase/tests/telegram_down_pre.sql supabase/migrations/20261204100000_telegram_notifications.sql supabase/tests/telegram_down_mid.sql supabase/rollbacks/20261204100000_telegram_notifications_down.sql supabase/tests/telegram_down_post.sql
