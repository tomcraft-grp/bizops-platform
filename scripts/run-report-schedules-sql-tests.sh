#!/bin/bash
# The scheduled reports migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
exec "$(dirname "$0")/run-sql-tests.sh" REPORT_SCHEDULES_TESTS supabase/migrations/20261209100000_report_schedules.sql supabase/tests/report_schedules.sql
