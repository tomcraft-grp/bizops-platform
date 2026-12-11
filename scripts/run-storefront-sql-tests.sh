#!/bin/bash
# The page builder migration (customer app Home page) and its tests against the live project in ONE transaction that always rolls back
# (see run-sql-tests.sh for the guards). "applied" = the migration is already live: only the tests are sent.
HERE="$(dirname "$0")"
if [ "${1:-}" = "applied" ]; then exec "$HERE/run-sql-tests.sh" STOREFRONT_TESTS supabase/tests/storefront_builder.sql; fi
exec "$HERE/run-sql-tests.sh" STOREFRONT_TESTS supabase/migrations/20261212100000_storefront_builder.sql supabase/tests/storefront_builder.sql
