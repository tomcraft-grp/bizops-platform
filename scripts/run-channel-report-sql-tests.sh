#!/bin/bash
# Round 3 of the multi-channel work (Reports → Sales by channel) and its tests against the live project in ONE transaction that always rolls back
# (see run-sql-tests.sh for the guards). "applied" = the migration is already live: only the tests are sent.
HERE="$(dirname "$0")"
if [ "${1:-}" = "applied" ]; then exec "$HERE/run-sql-tests.sh" CHANNEL_REPORT_TESTS supabase/tests/channel_report.sql; fi
exec "$HERE/run-sql-tests.sh" CHANNEL_REPORT_TESTS supabase/migrations/20261216100000_channel_report.sql supabase/tests/channel_report.sql
