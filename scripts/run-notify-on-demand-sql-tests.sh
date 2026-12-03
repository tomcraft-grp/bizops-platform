#!/bin/bash
# The notify-on-demand migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
exec "$(dirname "$0")/run-sql-tests.sh" NOTIFY_ON_DEMAND_TESTS supabase/migrations/20261204120000_notify_on_demand.sql supabase/tests/notify_on_demand.sql
