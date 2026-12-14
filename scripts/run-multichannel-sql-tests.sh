#!/bin/bash
# The multi-channel migration (new members wait for approval, e-mail accounts, channel attribution) and its tests against the live project in ONE transaction that always
# rolls back (see run-sql-tests.sh for the guards). "applied" = the migration is already live: only the tests are sent.
HERE="$(dirname "$0")"
if [ "${1:-}" = "applied" ]; then exec "$HERE/run-sql-tests.sh" MULTICHANNEL_TESTS supabase/tests/multichannel_access.sql; fi
exec "$HERE/run-sql-tests.sh" MULTICHANNEL_TESTS supabase/migrations/20261214100000_multichannel_access.sql supabase/tests/multichannel_access.sql
