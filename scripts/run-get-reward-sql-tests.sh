#!/bin/bash
# Get Reward migration + its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh for the guards).
exec "$(dirname "$0")/run-sql-tests.sh" GET_REWARD_TESTS supabase/migrations/20261203120000_get_reward.sql supabase/tests/get_reward.sql
