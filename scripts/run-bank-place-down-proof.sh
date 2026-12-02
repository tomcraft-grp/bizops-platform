#!/bin/bash
# The migration, a placing, the rollback and the proof, in ONE transaction that always rolls back.
exec "$(dirname "$0")/run-sql-tests.sh" BANK_PLACE_DOWN_PROOF supabase/migrations/20261203100000_bank_book_place.sql supabase/tests/bank_book_place_down_pre.sql supabase/rollbacks/20261203100000_bank_book_place_down.sql supabase/tests/bank_book_place_down_post.sql
