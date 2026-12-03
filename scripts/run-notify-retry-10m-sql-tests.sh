#!/bin/bash
# The notify-retry-every-10-minutes migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
exec "$(dirname "$0")/run-sql-tests.sh" NOTIFY_RETRY_10M_TESTS supabase/migrations/20261204110000_notify_retry_every_10_min.sql supabase/tests/notify_retry_10m.sql
