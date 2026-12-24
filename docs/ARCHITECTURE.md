# ARCLUME Freight — architecture (as built, end of Phase 0)

Status: single-tenant, UK-flavoured logistics management system. **Not yet verified by a real `vite build` or against a live Supabase project** (see `docs/PHASE0_CHECKLIST.md`).

## 1. Shape
```
Browser (React 19 + Vite 7 + Tailwind 4, JSX only)            Vercel (static hosting, SPA rewrite in vercel.json)
   │  supabase-js (anon key only, VITE_* variables)
   ▼
Supabase: Postgres (RLS + SECURITY DEFINER RPCs) · Auth · Storage · Realtime · Edge Functions (Deno)
```
No custom server. The service-role key exists only inside Edge Functions (`supabase/functions/_shared/auth.ts: adminClient`).

## 2. Frontend (`src/`)
- Routing: `src/App.jsx` (BrowserRouter). Public `/`, auth routes (`/login`, `/forgot-password`, `/reset-password`, `/accept-invite`, `/change-password`), `/admin/*` (roles `STAFF_ROLES`, per-route `permission`), `/driver/*` (role `driver`). Pages are lazy (`src/pages/admin`, `src/pages/driver`).
- Auth: `src/contexts/AuthContext.jsx` (session + profile + `can()` over the `PERMISSIONS` map — UX only; the database enforces). `RequireRole` also redirects users whose `user_metadata.must_change_password` is true to `/change-password`.
- Data: one service per area in `src/services/<area>/` using `unwrap`, `rpc`, `from`, `clean`, `orSearch`, `range` from `src/services/supabase/helpers.js`. Reads use table/view selects (RLS applies); sensitive writes call RPCs.
- PostgREST embed rules the code relies on: `drivers` has two FKs to `profiles`, so every driver→profile embed names the constraint (`profiles!drivers_profile_id_fkey(...)`); embeds that follow a specific column use `table!column(...)` (never `alias:column(...)`).
- Formatting: `src/lib/format.js` (hard-coded `en-GB` / `GBP`), `src/lib/status.js` (labels/tones), `src/lib/validation.js` (Zod), `src/lib/tracking.js`, `src/lib/rates` does **not** exist yet.
- Driver app: PWA (`public/manifest.webmanifest`, `public/sw.js`, app-shell only, never caches `/rest`, `/auth`, `/storage`, `/functions`, `/realtime`). Offline: IndexedDB queue (`src/services/offline/*`), `perform(name, args, {label, uploads, queueable})`, ordered replay with client UUID idempotency keys; `driver_bundle()` RPC feeds the cached copy. Clock in/out and delivery-by-code are online-only. GPS is foreground-only and opt-in.
- Shared UI: `src/components/app/*`; brand logo `src/components/ui/Wordmark.jsx` + `public/logo.png`.

## 3. Database (`supabase/migrations/20260101000001…08`)
- Single tenant: **no organisation concept**. `system_settings` is a global key/value table (`company`, `finance`, `operations`, `public_tracking`).
- Roles: `profiles.role` ∈ super_admin, operations_manager, dispatcher, finance_officer, driver, customer. Roles come only from `staff_invitations` (consumed by the `auth.users` insert trigger).
- Helpers in schema `app`: `has_role`, `is_staff`, `is_admin`, `can_dispatch`, `can_finance`, `current_driver_id`, `setting`, `ops_tz`, `audit_event`, `notify_user`, `notify_roles`, `next_reference`, `next_code`, `block_mutation`, `is_trusted`.
- Writes to sensitive tables go through `SECURITY DEFINER` RPCs that authorise the caller; guard triggers (INVOKER) reject direct client writes using `app.is_trusted()`.
- Append-only (`app.block_mutation()`): audit log, status history, trip events, document versions, document signatures, payments, attendance corrections.
- Double-booking is prevented by GiST EXCLUDE constraints on `assignments` (driver and vehicle windows).
- References: `reference_counters(prefix, year)` — global, not per organisation.
- Core objects: customers, quote_requests, drivers, vehicles (owned/hired, hire agreements, documents, maintenance), routes, assignments (a "run": driver + vehicle + window, carries many shipments; a trip is auto-created), shipments (+cargo, containers, stops, status history), trips/trip_events/gps_locations, shifts/attendance, documents (+versions, signatures, dispatch_notes, delivery_notes), invoices (+items, payments, approval rules), expenses, incidents, notifications, audit_logs.
- `check_assignment()` returns `{ok, blockers, warnings}` (licence validity and category rank from `licence_categories`, leave, shift, insurance, inspection, availability, hire agreement, overlaps, payload). Blockers cannot be overridden; warnings need acknowledgement.
- Documents are versioned and hash-bound: a signature binds to a version's `content_hash`; a revision requires re-signing.
- Views feed lists (`shipment_directory`, `driver_directory`, `vehicle_directory`, `live_fleet`, …); `driver_bundle()` feeds the driver app; reports use RPCs (`admin_dashboard`, `delivery_performance_series`, `driver_performance`, `vehicle_utilisation`).
- Public (unauthenticated) surface: `submit_quote_request`, `public_track_shipment` (customer-safe fields only).
- Storage buckets and policies are created in migration 08.

## 4. Edge Functions (`supabase/functions/`)
| Function | Notes |
|---|---|
| `invite-user` | Super Admin invites any role; Operations Manager invites drivers. Uses `inviteUserByEmail` (invitee sets own password at `/accept-invite`). Inserts `staff_invitations` (+ `drivers` row for drivers) first. No password handling. |
| `render-document-pdf` | Reads the document **as the caller** (RLS), renders the stored version with pdf-lib, stores one PDF per version in the private `documents` bucket (DB allows one `pdf_path` attach), returns a 5-minute signed URL. Invoices use `_shared/invoice-pdf.ts` (logo in `_shared/logo.ts`). |
| `route-plan` | Provider adapter for OSRM / Valhalla / GraphHopper chosen by secrets; 501 when unconfigured, so the client shows a labelled straight-line **estimate**. Sends no vehicle dimensions (not truck-aware). |

`requireCaller` verifies the JWT and loads the caller's profile; `adminClient()` bypasses RLS, so every query made through it must be authorised in code.

## 5. Tests
- `npm test`: Node tests (`tests/*.test.js`: offline queue, validation, CSV, tracking helpers).
- `npm run test:db`: `supabase/tests/run.sh` builds a throwaway local Postgres with a Supabase stub (`00_supabase_stub.sql`), applies all migrations and the guarded seed, then runs `workflows.test.sql`. Never point it at a real project.

## 6. Known limitations (carried into later phases)
UK assumptions are hard-coded (currency, `en-GB`, VAT label/rate, units, `Europe/London`, licence classes); no multi-tenancy; routing not truck-aware; shipment creation is not atomic (shipment, containers and cargo lines are inserted by separate calls from the browser); Edge Functions have never been type-checked or deployed by the author.

## Multi-tenancy (Phase 1)
Shared schema, row-level isolation by `org_id`. Authority = `organization_members`; platform admin = `profiles.role='super_admin'`. See `docs/adr/0001-multi-tenancy.md` (+ Addendum A). Frontend: `services/supabase/activeOrg.js`, `fromOrg()`, `ownPath()`; the org switcher is UI only — the database decides access.

## Regions (Phase 2)
`region_profiles` (currency, locale, units, tax label/rate, identifier labels, regulators, feature flags), `tax_codes`, `licence_classes`, `compliance_requirements` and `vehicle_equipment_types` are GLOBAL reference tables: readable by every signed-in user, writable only by platform admins, every edit resets `verified`. An organisation's `region_code` selects them. Database helpers: `app.org_region`, `app.org_currency`, `app.org_tax_rate`, `app.ops_tz`, `app.region_feature`. `check_assignment` ranks licence classes within the organisation's region and evaluates the region's compliance requirements (same `{ok, blockers, warnings}` shape). Invoices: per-line `tax_code`, optional eTIMS record fields (only where the region has the `etims` flag, only before issue). Storage stays metric; `src/lib/units.js` converts at the form boundary (`UnitField`) and `src/lib/format.js` converts for display from the active region (`src/lib/region.js`). See `docs/adr/0002-region-profiles.md` (+ Addendum A).

## Integrations (Phase 3)
See ADR 0003. Tables: `integration_providers`, `integration_connections`, `integration_secrets` (ciphertext, service role only), append-only `integration_sync_runs` / `integration_webhook_events`, `authority_snapshots`, `accounting_links`, `integration_oauth_states`. Shared server code: `supabase/functions/_shared/integrations/` (`crypto`, `http`, `store`, `types`, `fmcsa`, `routing`, `quickbooks`, `qbo-sync`). Every Edge Function that uses the service role calls `requireOrgRole` first and filters by `org_id`. The frontend never receives a credential; it sees status, kill switch, non-secret config and counts.
