#!/bin/bash
# The complete bank book migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" BANK_BOOK_TESTS supabase/tests/bank_book_complete_pre.sql supabase/migrations/20261202100000_bank_book_complete.sql supabase/tests/bank_book_complete.sql
