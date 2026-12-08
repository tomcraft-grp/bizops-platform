#!/bin/bash
# The activity log migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
exec "$(dirname "$0")/run-sql-tests.sh" ACTIVITY_LOG_TESTS supabase/migrations/20261208100000_activity_log.sql supabase/tests/activity_log.sql
