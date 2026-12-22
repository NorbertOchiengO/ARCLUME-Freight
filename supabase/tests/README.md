# Database tests

`workflows.test.sql` (138 assertions, workflows + roles) and `isolation.test.sql` (188 assertions, two-organisation tenant isolation; much of it generated from the catalog) run against a **local throwaway Postgres 15/16** (never a real Supabase project).
`00_supabase_stub.sql` fakes the Supabase `auth`/`storage` schemas, the `anon`/`authenticated`/`service_role` roles and the realtime publication.

```bash
PGHOST=localhost PGPORT=5432 PGUSER=postgres bash supabase/tests/run.sh   # or: npm run test:db
```

The runner creates database `lms_test`, loads the stub, all migrations and `seed.sql`, runs the suite and prints `DATABASE TESTS PASSED` or lists failures.
Tests impersonate users with `t.login('email')` (sets `request.jwt.claim.sub` and `SET ROLE authenticated`), so RLS and RPC authorisation are exercised exactly as in Supabase.

## regions.test.sql (Phase 2)
Region reference data and who may edit it, currency / tax rate / time zone per organisation (and switching an organisation's region), tax per invoice line, eTIMS fields, `check_assignment` per region (Kenya without classes, US classes and the medical certificate), vehicle fields, `mpesa`, expiry notifications. Run by `run.sh` after the workflows and isolation suites, on its own fresh database.
