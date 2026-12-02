#!/bin/bash
# The bank book place migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" BANK_PLACE_TESTS supabase/migrations/20261203100000_bank_book_place.sql supabase/tests/bank_book_place.sql
