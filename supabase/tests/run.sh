#!/usr/bin/env bash
# Runs the database test-suite against a LOCAL, THROWAWAY Postgres (never a real Supabase project).
# Usage:  PGHOST=localhost PGPORT=5432 PGUSER=postgres bash supabase/tests/run.sh
# Needs a superuser connection; creates (and drops) a database called "lms_test".
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=${LMS_TEST_DB:-lms_test}
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
P="psql -q -v ON_ERROR_STOP=1 -d $DB"
# Roles are cluster-wide: skip creating them if they already exist.
if psql -qtA -d "$DB" -c "select 1 from pg_roles where rolname='anon'" | grep -q 1; then
  sed '/^create role/d;/^grant anon, authenticated, service_role to postgres/d' supabase/tests/00_supabase_stub.sql | $P
else $P -f supabase/tests/00_supabase_stub.sql; fi
for f in supabase/migrations/*.sql; do echo "== $(basename "$f")"; $P -f "$f" 2>&1 | grep -v NOTICE || true; done
$P -f supabase/seed.sql
out=$(psql -q -d "$DB" -f supabase/tests/workflows.test.sql 2>&1)
echo "$out" | grep -E "FAIL|SUMMARY" -A4 | tail -20
echo "$out" | grep -qE "\| +0 \|" && echo "DATABASE TESTS PASSED" || { echo "DATABASE TESTS FAILED"; exit 1; }
