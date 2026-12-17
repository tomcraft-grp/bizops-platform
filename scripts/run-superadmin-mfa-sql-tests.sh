#!/bin/bash
# Two-step sign-in for SUPER_ADMIN (docs/mfa.md): migration 20261217110000 and its tests against the live project in ONE transaction that always
# rolls back (see run-sql-tests.sh for the guards).
#   (no argument) = the migration + the tests      applied = the tests only (the migration is live)
#   down          = the migration + its rollback file + a check that nothing of it is left
#   red           = the tests only, before the migration is live (they must fail)
HERE="$(dirname "$0")"
M=supabase/migrations/20261217110000_superadmin_mfa.sql
case "${1:-}" in
  applied|red) exec "$HERE/run-sql-tests.sh" SUPERADMIN_MFA_TESTS supabase/tests/superadmin_mfa.sql ;;
  down) exec "$HERE/run-sql-tests.sh" SUPERADMIN_MFA_DOWN "$M" supabase/rollbacks/20261217110000_superadmin_mfa_down.sql supabase/tests/superadmin_mfa_down.sql ;;
  *) exec "$HERE/run-sql-tests.sh" SUPERADMIN_MFA_TESTS "$M" supabase/tests/superadmin_mfa.sql ;;
esac
