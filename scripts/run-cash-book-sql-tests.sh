#!/bin/bash
# The cash book device migration and its tests against the live Supabase project in ONE transaction that always rolls back (see run-sql-tests.sh).
exec "$(dirname "$0")/run-sql-tests.sh" CASH_BOOK_TESTS supabase/migrations/20261202110000_cash_book_device.sql supabase/tests/cash_book_device.sql
