#!/bin/bash
# The goods deposit pick-ups migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
exec "$(dirname "$0")/run-sql-tests.sh" GOODS_DEPOSIT_PICKUPS_TESTS supabase/migrations/20261217100000_goods_deposit_pickups.sql supabase/tests/goods_deposit_pickups.sql
