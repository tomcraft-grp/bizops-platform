#!/bin/bash
# The member visibility migration (which product groups a member sees) and its tests against the live project in ONE transaction that always rolls back
# (see run-sql-tests.sh for the guards). "applied" = the migration is already live: only the tests are sent.
HERE="$(dirname "$0")"
if [ "${1:-}" = "applied" ]; then exec "$HERE/run-sql-tests.sh" MEMBER_VISIBILITY_TESTS supabase/tests/member_visibility.sql; fi
exec "$HERE/run-sql-tests.sh" MEMBER_VISIBILITY_TESTS supabase/migrations/20261210100000_member_visibility.sql supabase/tests/member_visibility.sql
