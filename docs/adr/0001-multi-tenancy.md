# ADR 0001 — Multi-tenancy: one deployment, many carriers

Status: **PROPOSED — awaiting approval. No migration or code has been written for Phase 1.**
Date: 2026-12-19 · Phase 1, step 1 (design only)

Terms. **Platform** = the dispatch company running this deployment. **Organisation** (org) = one carrier client of the dispatch service. **Member** = a user with a role in an org.

Provenance. Counts and names below were read from the current migrations and from a local Postgres built from them (sandbox): 41 public tables, 4 views (all `security_invoker`), 69 public RLS policies, 6 storage policies, 48 public `SECURITY DEFINER` functions, 7 storage buckets, 8 tables in the Realtime publication. Nothing here was checked against a live Supabase project.

---
## 1. Decision summary
1. **Shared schema, row-level isolation.** One Postgres schema; every business row carries `org_id`; RLS enforces it. (Alternatives rejected in §12.)
2. **Authority comes from membership rows, checked in the database on every query**: `organization_members(org_id, profile_id, org_role)`. Not from JWT claims and not from a session setting.
3. **The "active organisation" is a UI concept only.** The database grants access to *all* orgs a user belongs to; the client always filters by the active org. Isolation between orgs never depends on the client's filter.
4. **`org_id` is carried on every tenant table** (denormalised), copied from the parent by trigger for child tables, and tied to its principal parents by composite foreign keys.
5. **References, counters, settings and unique keys become per-org.** References embed the org code and stay globally unique (so public tracking works without naming the org).
6. **Platform staff = `super_admin`** (implicit access to all orgs). Your dispatchers and operations people are ordinary members of each org they serve.

## 2. Identity and roles
### 2.1 Tables
```
organizations(id uuid pk, code text unique not null  -- 2–6 chars [A-Z0-9], IMMUTABLE, used in references
             , name text not null, region_code text not null default 'GB'   -- FK to region_profiles in Phase 2
             , status text check in ('active','suspended','archived') default 'active'
             , usdot_number, mc_number, … -> NOT columns: see organization_identifiers
             , created_at, created_by)
organization_identifiers(org_id, kind text, value text, unique(org_id, kind))   -- usdot, mc, kra_pin, ein, vat_number…
organization_members(org_id, profile_id, org_role app_role, status 'active'|'revoked', created_at, created_by,
                     primary key (org_id, profile_id))
```
`org_role` reuses the enum: `operations_manager`, `dispatcher`, `finance_officer`, `driver`, plus (§2.4) `carrier_owner`. `customer` stays reserved for the future customer portal. `super_admin` is never stored as a membership role.

### 2.2 How `profiles.role` relates (the main trade-off)
`profiles.role` is a single value, but a dispatcher can hold different roles in different orgs. Decision:
- `profiles.role = 'super_admin'` **means platform admin** and is the only value the database treats as global authority.
- For everyone else `profiles.role` is demoted to an *account kind hint* (`driver` / `customer` / staff). **All authorisation reads `organization_members`.** The frontend derives the effective role from the membership of the active org.
- Rejected: renaming/removing the enum values now (touches every policy and the frontend `PERMISSIONS` map for no isolation benefit). The dual meaning is documented in `docs/ARCHITECTURE.md` and guarded by a check that a non-super_admin profile's authority is never read from `profiles.role` (a grep test in the DB test list).
- Cost: two sources of truth for the same person until a later clean-up migration removes staff values from `profiles.role`.

### 2.3 Org-aware helpers (replace `app.has_role` / `is_staff` / `is_admin` / `can_dispatch` / `can_finance`)
All `STABLE SECURITY DEFINER`, `set search_path = public`, using `(select auth.uid())`:
| Function | Meaning |
|---|---|
| `app.org_role(p_org uuid) → app_role` | caller's role in the org (`super_admin` if platform admin, else active membership role, else null) |
| `app.my_org_ids() → uuid[]` | all orgs the caller can access (all non-archived orgs for super_admin) |
| `app.org_ids_with_role(p_roles app_role[]) → uuid[]` | orgs where the caller holds one of the roles |
| `app.can_access_org(p_org)`, `app.is_staff(p_org)`, `app.is_admin(p_org)`, `app.can_dispatch(p_org)`, `app.can_finance(p_org)`, `app.can_view_finance(p_org)` | same semantics as today, scoped to one org |
| `app.is_platform_admin()` | `profiles.role = 'super_admin' and is_active` |
RLS policies use the array form for speed, e.g. `using (org_id = any (app.org_ids_with_role(array['super_admin','operations_manager','dispatcher']::app_role[])))`. The function is stable, so Postgres evaluates it once per statement instead of once per row. `super_admin` is included by `org_ids_with_role` for every non-archived org.
Role changes and revocation take effect on the **next query** (nothing is cached in tokens).

### 2.4 Optional read-only "carrier owner"
Recommendation: **yes**. A carrier's principal sees their own org's dashboard, shipments, invoices and reports, read-only. Cost: one enum value (`carrier_owner`), one extra branch in the select policies of ~12 tables (via `app.is_org_reader(org)`), a nav/permission profile in the frontend, and tests. No write policy changes. I would add it as the last step of Phase 1 so it cannot delay isolation work.

### 2.5 Users, invitations, drivers
- `staff_invitations` gains `org_id` and `org_role`. `app.handle_new_user` creates the profile **and** the membership. Drivers: membership with `org_role='driver'`; a partial unique index enforces **exactly one org per driver** (`unique (profile_id) where org_role='driver'`).
- Inviting an e-mail that already has an account (typical for your dispatchers): `invite-user` inserts only a membership (+ notification), no new auth user.
- Moving a driver between carriers is **out of scope**: deactivate and re-invite (their history stays with the old org).
- Customers (shippers) are **per org** (`customers.org_id`), not shared across the platform. Rationale: payment terms, contacts, credit and invoices are carrier data. A shipper using two carriers is two customer rows.

## 3. Which tables carry `org_id`
Every table gets `org_id uuid not null references organizations(id)`, indexed (`(org_id, …)` first in composite indexes). Source of the value:
| Source | Tables |
|---|---|
| **Direct** — set by the creating RPC from a validated `p_org_id` (caller must be a member with the right role) | customers, drivers, vehicles, routes, shifts, invoice_approval_rules, staff_invitations, organization_settings, quote_requests (intake org, §8), shipments, assignments, invoices, expenses, incidents, attendance, notifications, audit_logs (nullable for platform actions) |
| **Inherited** — copied from the parent by `app.inherit_org()` BEFORE INSERT trigger, which also **raises if the client supplied a different value** | containers, cargo_items, shipment_stops, shipment_secrets, shipment_status_history ← shipments · route_stops ← routes · trips ← assignments · trip_events, gps_locations ← trips · cargo_acknowledgements, dispatch_notes ← assignments · delivery_notes ← shipments · documents ← its subject (shipment / assignment / invoice / customer) · document_versions, document_signatures ← documents · invoice_items, payments ← invoices · vehicle_documents, vehicle_hire_agreements, vehicle_maintenance ← vehicles · attendance_corrections ← attendance · shift_schedules ← drivers/shifts |
| **Global by design** | `profiles` (identity), `licence_categories` (until Phase 2 turns it into region data), `public_request_log` (rate-limit log; gains a nullable `org_id` for diagnostics only), `organizations`, `organization_members`, `organization_identifiers`, `platform_settings` |
**Why denormalise instead of inheriting through joins in RLS:** a policy that joins to the parent on every row is slow (Realtime and list views evaluate it per row), harder to reason about, and each new child table would need its own join path. A direct column makes every policy the same one-liner and makes the isolation test generic.
**Cross-tenant link integrity.** Triggers cover children. For the principal cross-links I also use **composite foreign keys** `(org_id, parent_id) → parent(org_id, id)` (requires `unique (org_id, id)` on the parent): assignments→drivers/vehicles/routes, shipments→customers/assignments, invoices→customers/shipments, documents→shipments/assignments/invoices/customers, trips→assignments, expenses→drivers/vehicles/trips/shipments, vehicles.default_driver→drivers. This makes "assign org A's driver to org B's run" structurally impossible, even if an RPC has a bug.

## 4. Settings
`system_settings` splits:
- `platform_settings(key, value)` — Super Admin only: `public_tracking` (`require_code`, see §8).
- `organization_settings(org_id, key, value, primary key(org_id,key))` — `company`, `finance`, `operations` move here (currency/VAT/timezone become region-derived in Phase 2; until then they are per-org values copied from the current ones).
- `app.setting(key, field, default)` → `app.org_setting(p_org, key, field, default)`; `app.ops_tz()` → `app.org_tz(p_org)`. Current call sites to convert: `app.setting` ×16, `app.ops_tz` ×12 (migrations 04, 06, 07, 08). Cron jobs (`mark_missed_shifts`, `generate_expiry_notifications`) iterate over active orgs and use each org's time zone.

## 5. References, counters, unique keys
- `reference_counters` becomes `(org_id, prefix, year)`. `app.next_reference(p_org, p_prefix)` returns `<ORGCODE>-<PREFIX>-<YYYY>-<NNNN>` (e.g. `NRG-SHP-2026-0004`); `next_code` likewise. The existing org gets code **`ARF`**, so every existing reference stays valid and nothing is renamed.
- `reference` columns stay **globally unique** (the org code makes them so). This keeps public tracking unambiguous and avoids an `(org_id, reference)` lookup for unauthenticated callers. Because the code is part of the reference, **`organizations.code` is immutable** (trigger-enforced).
- Re-scoped unique indexes (global today → per org): `vehicles_registration_key`, `vehicles_fleet_id_key`, `vehicles_asset_serial_no_key`, `drivers_driver_code_key`, `drivers_licence_number_key`, `customers_customer_code_key`, `attendance(driver_id,work_date)` and `shift_schedules(driver_id,work_date)` (already effectively per-driver, unchanged), `invoice_approval_rules` name/threshold keys if any. `profiles_email_key` stays global (one identity per e-mail).
- Client idempotency keys (`client_id`, `client_event_id`, `client_submission_id`, `client_signature_id`) stay globally unique UUIDs. Rule for every RPC that looks one up: **if the existing row belongs to another org than the caller's authorised org, fail with the same error as "not found"** (otherwise a replay could confirm another tenant's data).

## 6. RLS and RPC rewrite
- Policies: drop all 69 public policies and recreate with one of three shapes: `org_id = any(app.org_ids_with_role(...))` (staff), driver-ownership (existing `app.driver_has_*` helpers, unchanged because a driver's rows are in the driver's single org; the new `org_id` composite FKs and inherit triggers keep that true), and self rows (`profile_id = auth.uid()`). `profiles` visibility becomes: self, or share at least one org (`exists (select 1 from organization_members …)`), so `profiles!drivers_profile_id_fkey(...)` embeds keep working inside the org.
- Writes: only through the existing `SECURITY DEFINER` RPCs. Every RPC gets one of two forms: it derives the org from a row it already loads (`select org_id from shipments where id = p_shipment`), then calls `app.require_role(org, roles)`; or, for root entities, takes `p_org_id` and calls the same check. **No RPC trusts an org id in a client-supplied payload for a child row.**
- Guard triggers (`app.is_trusted()`), the audit trigger `app.audit_row` (derives `org_id` from `new`/`old`), `app.notify_user` / `notify_roles` (→ `notify_org_roles(org, roles, …)`; recipients are members of that org only; platform admins are notified only if they are members), the dashboard and report RPCs (`admin_dashboard`, `delivery_performance_series`, `driver_performance`, `vehicle_utilisation` gain `p_org_id`), `driver_bundle()` (single org of the driver), `check_assignment` (verifies driver, vehicle and route share the run's org before the existing checks).
- Views stay `security_invoker` (verified), gain `org_id` columns, and inherit isolation from the base-table policies.
- Exclusion constraints (driver/vehicle windows), payload checks, document hashing/signing and the invoice workflow are not modified; they operate on ids that are already org-bound.

## 7. Storage and Realtime
- **Storage paths** gain a leading org folder: `<org_id>/<existing path>` for all seven buckets (documents `<org_id>/<document_id>/v1.pdf`; driver uploads `<org_id>/<profile_id>/…`). Policies check `(storage.foldername(name))[1]::uuid = any(app.my_org_ids())` plus the existing owner/driver rules. Upload policy for drivers additionally requires `[1]` = the driver's org. The path columns written to the database (`pdf_path`, `signature_path`, `evidence_paths`, receipt/photo paths) are produced by RPCs/functions that prefix the org.
- **Existing files:** moving objects must be done through the Storage API, not SQL, and every path column would need rewriting. If there is **no production data in Storage yet** the plan is a clean break (no object migration). **Question Q2.**
- **Realtime:** `postgres_changes` already applies RLS to each subscriber, so a user receives only rows in orgs they can access. Because a dispatcher may belong to several orgs, every subscription (`useRealtime`, notifications, fleet) adds the filter `org_id=eq.<active org>` (Realtime supports one `eq` filter per subscription) and re-subscribes on org switch. Reminder: Realtime RLS cost grows with policy complexity, which is another reason for the single array-membership policy shape and for indexing `org_id`.

## 8. Public site (unauthenticated) — **needs your decision (Q1)**
Today `submit_quote_request` and `public_track_shipment` are anonymous and single-tenant. Options:
| | A. Dispatch company owns the site (single public site) | B. Per-carrier public pages (`/c/<slug>`) | C. Hybrid (recommended) |
|---|---|---|---|
| Quote form | lands in a designated **intake org** (the platform's own org) and staff convert/forward it | lands in the carrier's org | default intake org; optional `?carrier=<slug>` routes to that carrier |
| Tracking | one lookup by reference (globally unique thanks to the org code) | lookup scoped by slug + reference | same as A; slug optional |
| Branding | platform brand | carrier brand per page | platform brand, carrier name shown only if the org opts in |
| Cost | lowest | org slugs, per-org branding settings, routing | A plus a `slug` column and one extra parameter |
Leak controls that apply to any option:
- `public_track_shipment` returns only the existing customer-safe milestone fields, identical `not_found` shape for "no such reference", "wrong org" and "suspended org", and no org identifiers unless the org opted in (`organization_settings.public_display_name`).
- The "code required" setting must be **one platform setting**: if it were per org, the response `code_required` would reveal which orgs a reference belongs to. (Today `code_required` already reveals that a reference exists; I propose also returning the generic `not_found` for unknown references **and** requiring the code before confirming existence when the platform setting is on, at the cost of a slightly less helpful message.)
- The rate-limit log stays global; reference format check becomes `^[A-Z0-9]{2,6}-SHP-\d{4}-\d{4,}$`.
- `submit_quote_request` takes an optional org slug; unknown or suspended slugs fall back to the intake org (never an error that reveals which slugs exist). `quote_requests.org_id` is therefore never null.

## 9. Edge Functions
- New shared helper `requireOrgRole(req, orgId, roles)`: verifies the JWT (existing `requireCaller`), then calls a SQL function **as the caller** (`userClient(req).rpc('org_role', { p_org: orgId })`) so authority comes from the same database logic as RLS. `adminClient()` is never used to decide authorisation.
- Audit of `adminClient()` today (3 files):
  1. `invite-user`: reads `profiles` by e-mail, writes `staff_invitations`, `drivers`, and calls the auth admin API. Changes: requires `org_id`; super_admin or that org's operations_manager (drivers only) via `requireOrgRole`; every insert sets `org_id` from the validated parameter; existing-account path adds membership only.
  2. `render-document-pdf`: reads the document as the caller (RLS, correct), but then reads `system_settings.company` through the admin client (must read `organization_settings` for `d.org_id`), downloads signature images, uploads and signs PDFs (paths gain the org prefix), updates `document_versions`. Changes: filter by `d.org_id` explicitly; refuse if `v.org_id <> d.org_id`.
  3. `route-plan`: no tenant data; requires an authenticated staff membership in at least one org (`org_ids_with_role`).
- Every admin-client query in functions gets an explicit `.eq('org_id', …)` and a code comment citing this ADR.

## 10. Frontend
- `OrgContext` (`src/contexts/OrgContext.jsx`): `{ orgs, activeOrg, activeRole, setActiveOrg }`, loaded from `organization_members` after sign-in; choice persisted in `localStorage` per user; invalid/revoked choice falls back to the first org. Org switcher in `AdminLayout` (shows org name + code, unread count per org later). Platform admins get an extra "Organisations" admin page (create org, members, region).
- `PERMISSIONS`/`can()` become functions of `(role in active org)`. Navigation is unchanged.
- Every service function takes `orgId` (from `useOrg()`) and adds `.eq('org_id', orgId)` to table reads; creating RPCs pass `p_org_id`. `useQuery` keys include `orgId`; on switch the page tree is re-mounted with `key={orgId}` so no stale data from another org can flash.
- Driver app: single org; IndexedDB cache and queue keys become `${userId}:${orgId}` (`idbStore.js`, `useDriverBundle`), and queued items are dropped if the user's org no longer matches.
- Offline queue replays through RPCs under the user's JWT, so server-side checks (§6) apply regardless of what the client stored.

## 11. Migration plan (existing data → one default org)
New files only; `…0001`–`…0008` are untouched. Each is transactional. Take a backup first; run on a throwaway copy first.
| File | Content |
|---|---|
| `…0009_organizations.sql` | `organizations`, `organization_identifiers`, `organization_members`, `platform_settings`, `organization_settings`; insert default org (`code='ARF'`, name from current `company` setting); membership backfill from `profiles` (role copied; super_admin gets a membership in the default org too, for notifications); settings copied. Helper functions (`app.org_role`, `my_org_ids`, `org_ids_with_role`, …) |
| `…0010_org_id_columns.sql` | add `org_id` **nullable** to every tenant table; backfill to the default org (single `UPDATE` per table); `reference_counters` gains `org_id` and is backfilled; indexes created |
| `…0011_org_constraints.sql` | `SET NOT NULL`; FKs; `unique (org_id,id)` on parents; composite FKs; re-scoped unique indexes; `app.inherit_org()` triggers; immutable-code trigger; one-org-per-driver index |
| `…0012_org_rls_storage.sql` | drop and recreate all public policies and the 6 storage policies; `profiles` policy; Realtime unaffected (publication unchanged) |
| `…0013_org_rpcs.sql` | `CREATE OR REPLACE` of the ~48 definer RPCs, audit/notify helpers, reference generators, views, reports, public functions, cron functions |
| `…0014_carrier_owner.sql` (optional, last) | enum value + read policies |
**Rollback.** The structural steps (0009, 0010) can be reversed by dropping the new tables/columns. From 0011 on, behaviour changes (policies and RPCs are replaced), so the supported rollback is **restore the pre-migration backup**; the phase doc will also list the original definitions' file/line ranges (…0003–…0008) for a manual restore of a single function. I will not claim an automatic down-migration where one is not safe.

## 12. Alternatives considered
- **Schema per tenant / database per tenant:** clean isolation but breaks PostgREST/supabase-js usage (one exposed schema), multiplies every migration by N, and your dispatchers need cross-org screens. Rejected.
- **One Supabase project per carrier:** strongest isolation, but dispatchers would juggle several logins and projects, and you would operate N deployments. Rejected.
- **JWT custom claim (`active_org`) via an Auth hook:** fast policies, but stale after membership changes until token refresh, and requires Auth hook setup outside the repo. Possible later as a pure optimisation behind the same helper functions.
- **Session GUC (`set_config('app.org', …)`):** unsafe/unreliable with PostgREST connection pooling and not available from supabase-js per request. Rejected.

## 13. Testing plan (written in step 2; not run by me)
- **Generated table isolation tests.** A list driven loop over `information_schema.columns` where `column_name='org_id'` generates, for each table, as a member of org A: `select` of an org-B row returns 0 rows; `insert` with org B fails; `update`/`delete` of an org-B row affects 0 rows; plus a **completeness test** that fails if any `public` table lacks `org_id` and is not on the explicit global-by-design allow-list (so a future table cannot slip through). The generated statements will be printed (`raise notice`) so they can be reviewed.
- **RPC isolation matrix** (a table of `(rpc, args builder)` cases, one per definer RPC): called as org A with org B's ids → must fail with "not found/not allowed"; a completeness test compares the list with `pg_proc` so a new RPC without a case fails the suite.
- **Cross-org links:** composite-FK and trigger tests (assign org B driver to org A run → error).
- **Two-org user:** dispatcher in A and B sees both, each query filtered by org returns only that org; cannot write across.
- **Public functions:** quote with unknown slug lands in intake org; tracking of org A's reference returns identical shapes for hidden/suspended cases.
- Existing 138 workflow assertions re-run against the default org, then adapted to run in a non-default org.
- Frontend: Node tests for `OrgContext` persistence and query-key scoping helpers.

## 14. Risks
- **Policy rewrite volume** (69 policies + 48 RPCs): mitigated by the three policy shapes and the generated tests; the main risk is an RPC that forgets the org check — hence the RPC completeness test.
- **RLS performance** (Realtime and list views): array-membership policies, `org_id`-first indexes; to be measured by you on real data volume. Unmeasured today.
- **Dual meaning of `profiles.role`:** documented, tested, scheduled for later removal.
- **Everything is unverified** until you run the migrations on a throwaway project.

## 15. Decisions I need from you
| # | Question | My recommendation |
|---|---|---|
| **Q1** | Who owns the public site: dispatch company only (A), per-carrier pages (B), or hybrid (C)? | **C** (A now, optional `?carrier=<slug>` quote routing; platform-level "code required") |
| **Q2** | Is there any production data in Storage or the database that must be migrated, or can Phase 1 be tested on fresh data (clean break on storage paths)? | clean break if none |
| **Q3** | Confirm `super_admin` = platform staff with implicit access to every org, and your dispatchers/ops managers are per-org members. | yes |
| **Q4** | Add the read-only `carrier_owner` role (last migration)? | yes |
| **Q5** | Org code: 2–6 uppercase letters/digits, immutable; existing data becomes org `ARF`. OK? | yes |
| **Q6** | Customers (shippers) per carrier org, not shared platform-wide. OK? | yes |
| **Q7** | Moving a driver between carriers = deactivate + re-invite (not supported as a transfer). OK? | yes |
| **Q8** | Should one org (your own) be the **intake org** for public quotes, named e.g. "ARCLUME Dispatch"? | yes, created in the seed and by an admin screen |

---

## Addendum A — decisions taken during implementation (Phase 1 step 2)

Answers adopted: Q1 platform-owned public site with optional `?carrier=<slug>`; Q2 clean break on storage paths; Q3 `super_admin` = platform staff; Q4 `carrier_owner` **deferred** (migration 0014 not written); Q5 org code 2–6 upper-case alphanumerics, immutable, existing data = `ARF`; Q6 customers per carrier; Q7 driver transfer = deactivate and re-invite; Q8 platform intake org.

1. **Authority is read from `organization_members` on every query.** Not from JWT claims, not from a session setting. `profiles.role` is now only an account-kind hint; a platform admin is `profiles.role = 'super_admin'` and may act in every non-archived org. `org_role = 'super_admin'` is forbidden (a platform admin's membership row uses `operations_manager` so notifications reach them).
2. **Org context GUC.** `app.use_org()` sets the transaction-local `app.org`; `app.cur_org()` reads it (fallback: the caller's only org, else null). It is used only for settings, numbering, notification recipients and audit org. It never grants access; guards validate membership first.
3. **Restrictive policy `zz_active_org`** on every tenant table narrows rows to the GUC org when it is set and never widens anything.
4. **Existing RPCs are patched at migration time** (`app._patch_function`, exact-match edits on `pg_get_functiondef` text plus an `/* org-guard */` prologue). The migration fails if any public RPC lacks the marker (exceptions: `mark_notifications_read`, `mark_profile_activated`). Foreign and unknown ids return the same message (no existence oracle).
5. **Composite FKs** `(org_id, x_id) → parent(org_id, id)` sit alongside the original FKs, so a child can never point at another org's parent even through a DB-level write. `org_id` is immutable.
6. **References and codes are per org**: `<ORG>-<PREFIX>-<YYYY>-<NNNN>`, `<ORG>-DRV-NNNN`; `reference_counters` PK `(org_id, prefix, year)`. Invoice approval rules PK is now `(org_id, invoice_type)`.
7. **Settings split**: `platform_settings` (public tracking) and `organization_settings`; `system_settings` dropped. Writes to org settings are platform-admin only.
8. **Org ops managers** may manage dispatcher, finance_officer and driver members, never operations_manager (platform admin only). `update_member_profile` lets them edit name/phone of members, since profiles are otherwise self-edit.
9. **Avatars stay at `<user_id>/…`** (a person, not a tenant object). All other storage paths start with the org id.
10. **Reports** run as SECURITY INVOKER in `app.rpt_*` behind public wrappers taking `p_org_id`.
11. **Left global on purpose**: `profiles`, `licence_categories`, `platform_settings`, `organizations`/`organization_members` (own RLS), `public_request_log` (nullable org), `mark_notifications_read`, `mark_profile_activated`.
