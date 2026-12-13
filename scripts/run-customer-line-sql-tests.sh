#!/bin/bash
# The customer / LINE relationship migration and its tests against the live project in ONE transaction that always rolls back
# (see run-sql-tests.sh for the guards). "applied" = the migration is already live: only the tests are sent.
HERE="$(dirname "$0")"
if [ "${1:-}" = "applied" ]; then exec "$HERE/run-sql-tests.sh" CUSTOMER_LINE_TESTS supabase/tests/customer_line_links.sql; fi
exec "$HERE/run-sql-tests.sh" CUSTOMER_LINE_TESTS supabase/migrations/20261213100000_customer_line_links.sql supabase/tests/customer_line_links.sql
