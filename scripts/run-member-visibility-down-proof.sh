#!/bin/bash
# Proves the rollback of the member visibility migration inside ONE transaction that always rolls back (nothing persists):
#   fingerprint of the whole public schema -> migration 20261210100000 -> rollback -> comparison.
#   scripts/run-member-visibility-down-proof.sh            # clean: the rollback must restore the schema exactly (expects "MEMBER_VISIBILITY_DOWN_PROOF n of n passed")
#   scripts/run-member-visibility-down-proof.sh control    # sanity check of the comparison: WITHOUT the rollback it must report differences
# Exit code: 0 = proven, 1 = not proven, 3 = refused to run (the migration is already live).
# The fingerprint (supabase/tests/slip_review_down_pre.sql) is generic: every public function, table, column, constraint, index, trigger and policy.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; cd "$HERE/.."
MODE="${1:-clean}"
PRE=supabase/tests/slip_review_down_pre.sql
MIG=supabase/migrations/20261210100000_member_visibility.sql
DOWN=supabase/rollbacks/20261210100000_member_visibility_down.sql
POST=supabase/tests/member_visibility_down_post.sql
# Only meaningful while the live database does not have the migration (otherwise the "before" snapshot already contains it).
APPLIED=$(bash "$HERE/db-readonly.sh" "select exists (select 1 from information_schema.routines where routine_schema = 'public' and routine_name = 'shop_member_set_categories') as applied")
case "$APPLIED" in *'"applied":true'*) echo "REFUSING: the member visibility migration is already applied to the live database, so this proof can no longer be run here (see docs/member-visibility.md)." >&2; exit 3;; esac
case "$APPLIED" in *'"applied":false'*) ;; *) echo "REFUSING: could not tell whether the migration is live: $APPLIED" >&2; exit 3;; esac

GUARD=$(mktemp); OUT=$(mktemp); trap 'rm -f "$GUARD" "$OUT"' EXIT

run() { "$HERE/run-sql-tests.sh" "$@" > "$OUT" 2>&1; }
result() { grep -o "MEMBER_VISIBILITY_DOWN_PROOF [0-9]* of [0-9]* passed" "$OUT" | head -n 1; }

case "$MODE" in
  clean)
    printf "%s\n" "select 1;" > "$GUARD"
    run MEMBER_VISIBILITY_DOWN_PROOF "$PRE" "$MIG" "$GUARD" "$DOWN" "$POST"
    cat "$OUT"
    R=$(result); [ -n "$R" ] || { echo "NOT PROVEN: no result came back"; exit 1; }
    n=$(echo "$R" | awk '{print $2}'); m=$(echo "$R" | awk '{print $4}')
    if [ "$n" = "$m" ] && grep -q "^PASS" "$OUT" && ! grep -q "^FAIL" "$OUT"; then echo "PROVEN: the rollback restores the schema exactly ($R)"; exit 0; fi
    echo "NOT PROVEN: $R"; exit 1 ;;
  control)
    printf "%s\n" "select 1;" > "$GUARD"
    run MEMBER_VISIBILITY_DOWN_PROOF "$PRE" "$MIG" "$GUARD" "$POST"
    cat "$OUT"
    R=$(result); [ -n "$R" ] || { echo "CONTROL FAILED: no result came back"; exit 1; }
    n=$(echo "$R" | awk '{print $2}'); m=$(echo "$R" | awk '{print $4}')
    if [ "$n" -lt "$m" ]; then echo "CONTROL OK: without the rollback the comparison finds the difference ($R)"; exit 0; fi
    echo "CONTROL FAILED: the comparison did not notice the migration ($R)"; exit 1 ;;
  *) echo "usage: $0 [clean | control]" >&2; exit 2 ;;
esac
