#!/usr/bin/env bash
# Runs the database test-suites against a LOCAL, THROWAWAY Postgres (never a real Supabase project).
# Usage:  PGHOST=localhost PGPORT=5432 PGUSER=postgres bash supabase/tests/run.sh
# Needs a superuser connection; creates (and drops) a database called "lms_test".
# Each test file gets a FRESH database (migrations + seed), so they cannot affect each other.
# A file passes only if: no assertion failed AND psql printed no ERROR (a statement that errors outside
# an assertion wrapper would otherwise vanish silently).
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=${LMS_TEST_DB:-lms_test}
P="psql -q -v ON_ERROR_STOP=1 -d $DB"

build_db() {
  local m
  psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
  # Roles are cluster-wide: skip creating them if they already exist.
  if psql -qtA -d "$DB" -c "select 1 from pg_roles where rolname='anon'" | grep -q 1; then
    sed '/^create role/d;/^grant anon, authenticated, service_role to postgres/d' supabase/tests/00_supabase_stub.sql | $P
  else $P -f supabase/tests/00_supabase_stub.sql; fi
  for m in supabase/migrations/*.sql; do echo "== $(basename "$m")"; $P -f "$m" 2>&1 | grep -v NOTICE || true; done
  PGOPTIONS='-c arclume.allow_dev_seed=on' $P -f supabase/seed.sql >/dev/null
}

ok=1
for f in workflows isolation regions integrations; do
  build_db >/tmp/lms_build_$f.log 2>&1 || { echo "BUILD FAILED for $f (see /tmp/lms_build_$f.log)"; tail -5 /tmp/lms_build_$f.log; exit 1; }
  if grep -q "ERROR:" /tmp/lms_build_$f.log; then echo "MIGRATION/SEED ERROR for $f:"; grep -B2 -A4 "ERROR:" /tmp/lms_build_$f.log | head -20; exit 1; fi
  out=$(psql -q -d "$DB" -f supabase/tests/$f.test.sql 2>&1)
  echo "--- $f.test.sql"
  echo "$out" | grep -E "NOTICE:  FAIL|SUMMARY" -A4 | tail -20
  if echo "$out" | grep -q "ERROR:"; then echo "  !! psql ERROR lines (statements that failed outside an assertion):"; echo "$out" | grep "ERROR:" | head -10; ok=0; fi
  echo "$out" | grep -qE "^ +[0-9]+ \| +0 \| +[0-9]+" || ok=0
done
[ "$ok" = 1 ] && echo "DATABASE TESTS PASSED" || { echo "DATABASE TESTS FAILED"; exit 1; }
