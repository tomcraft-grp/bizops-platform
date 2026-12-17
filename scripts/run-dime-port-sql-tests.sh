#!/bin/bash
# The DIME PORT migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" DIME_PORT_TESTS supabase/migrations/20261219100000_dime_port.sql supabase/tests/dime_port.sql
