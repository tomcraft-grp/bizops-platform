#!/bin/bash
# The DIME PORT ledger migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" DIME_PORT_LEDGER_TESTS supabase/migrations/20261219150000_dime_port_ledger.sql supabase/tests/dime_port_ledger.sql
