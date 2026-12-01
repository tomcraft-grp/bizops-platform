#!/bin/bash
# The migration, its rollback and the proof that every balance is as before, in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" BANK_BOOK_DOWN_PROOF supabase/tests/bank_book_complete_pre.sql supabase/migrations/20261202100000_bank_book_complete.sql supabase/rollbacks/20261202100000_bank_book_complete_down.sql supabase/tests/bank_book_complete_down_post.sql
