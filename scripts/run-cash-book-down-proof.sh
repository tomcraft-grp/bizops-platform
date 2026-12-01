#!/bin/bash
# The migration, a device movement, the rollback and the proof, in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" CASH_BOOK_DOWN_PROOF supabase/migrations/20261202110000_cash_book_device.sql supabase/tests/cash_book_device_down_pre.sql supabase/rollbacks/20261202110000_cash_book_device_down.sql supabase/tests/cash_book_device_down_post.sql
