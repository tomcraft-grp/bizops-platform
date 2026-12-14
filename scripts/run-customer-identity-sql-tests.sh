#!/bin/bash
# Round 2 of the multi-channel work (identity history, add an e-mail login, merging empty duplicates) and its tests against the live project in ONE transaction that
# always rolls back (see run-sql-tests.sh for the guards). "applied" = the migration is already live: only the tests are sent.
HERE="$(dirname "$0")"
if [ "${1:-}" = "applied" ]; then exec "$HERE/run-sql-tests.sh" CUSTOMER_IDENTITY_TESTS supabase/tests/customer_identities.sql; fi
exec "$HERE/run-sql-tests.sh" CUSTOMER_IDENTITY_TESTS supabase/migrations/20261215100000_customer_identities.sql supabase/tests/customer_identities.sql
