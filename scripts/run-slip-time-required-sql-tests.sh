#!/bin/bash
# The slip-time-required migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
exec "$(dirname "$0")/run-sql-tests.sh" SLIP_TIME_REQUIRED_TESTS supabase/migrations/20261204130000_slip_time_required.sql supabase/tests/slip_time_required.sql
