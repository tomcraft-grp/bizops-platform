#!/bin/bash
# The goods deposits migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
exec "$(dirname "$0")/run-sql-tests.sh" GOODS_DEPOSITS_TESTS supabase/migrations/20261204140000_goods_deposits.sql supabase/tests/goods_deposits.sql
