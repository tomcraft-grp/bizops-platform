#!/bin/bash
# Proves supabase/rollbacks/20261203120000_get_reward_down.sql in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" GET_REWARD_DOWN supabase/tests/get_reward_down_pre.sql supabase/migrations/20261203120000_get_reward.sql supabase/rollbacks/20261203120000_get_reward_down.sql supabase/tests/get_reward_down_post.sql
