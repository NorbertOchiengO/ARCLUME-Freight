# Phase log

## Phase 0 — static review and hardening
**Method.** The brief assumes nothing can be executed. In the authoring sandbox I could run a few checks (esbuild parse/bundle, Node tests, a local Postgres 16, no Deno, no `vite build`, no live Supabase). Results are labelled *sandbox-run*; they do not replace your baseline.

### Findings
| # | File : line | Issue | Status |
|---|---|---|---|
| 1 | `supabase/functions/invite-user/index.ts` (whole file; was lines ~12, 41–48, 66) | Fixed shared default password, `email_confirm: true`, password returned to the browser and shown in `Settings.jsx` / `Drivers.jsx`. | **Fixed**: standard `inviteUserByEmail`, no password anywhere; `must_change_password` flag kept. |
| 2 | `supabase/seed.sql` : 1–20 | Seed ran unconditionally and creates users with a public password. | **Fixed**: refuses unless `arclume.allow_dev_seed = 'on'`; `supabase/tests/run.sh` sets it. *Sandbox-run:* refusal confirmed, full suite still passes. |
| 3 | `package-lock.json` | Stale lockfile (did not list `@supabase/supabase-js`); `npm ci` would fail. | **Fixed**: removed; `npm install` regenerates it. |
| 4 | `supabase/functions/invite-user/index.ts` resend branch | `resetPasswordForEmail` for a user who has not accepted the invite: delivery not confirmed. | **Open, unverified** — check C7 in the checklist. |
| 5 | `supabase/functions/render-document-pdf/index.ts` : ~60 | Unused `caller` variable. | **Fixed** (cosmetic). |
| 6 | `src/pages/admin/ShipmentNew.jsx` : 42–44 | Shipment, containers and cargo are inserted by separate browser calls: a failure on a later call leaves a shipment without cargo. | **Open**; belongs with the Phase 1 RPC rework (single `create_shipment` RPC). |
| 7 | `supabase/functions/route-plan/index.ts` | No vehicle parameters sent (not truck-aware). | **Open** (Phase 3c). |
| 8 | ~24 hits of `GBP` / `en-GB` / `Europe/London` / `VAT` in `src` and migrations | UK hard-coding. | **Open** (Phase 2). |
| 9 | Import/export check: `esbuild --bundle` over `src/main.jsx` and every page | No unresolved import or missing named export. Only warnings are `import.meta` in IIFE mode (a tooling artefact). | *Sandbox-run*, no action. |
| 10 | RPC argument names in `src/**` vs `pg_proc` | All match except one false positive (`submit_delivery` takes one jsonb argument `p`). | *Sandbox-run*, no action. |
| 11 | Edge Functions | Parse with esbuild; imports match `_shared` exports. Not type-checked (no Deno). | **Unverified** — checklist C6. |

Defects found and fixed earlier in this engagement from your reports (not Phase 0 findings, listed for the record): ambiguous `drivers`→`profiles` embeds (12 queries) and invalid `alias:column(...)` embeds (documents, payments, attendance, history); null `cargo_items.category`; delivery note sign button shown before delivery details; invoice drawer showing "Loading…" forever on a load error.

### Changed files
`supabase/functions/invite-user/index.ts`, `supabase/functions/render-document-pdf/index.ts`, `supabase/functions/README.md`, `supabase/seed.sql`, `supabase/tests/run.sh`, `src/pages/admin/{Settings,Drivers,DriverDetail}.jsx`, `src/pages/auth/SetPassword.jsx`, `src/contexts/ToastContext.jsx`, `README.md`, `package-lock.json` (deleted), `docs/ARCHITECTURE.md`, `docs/PHASE0_CHECKLIST.md`, `docs/PHASE_LOG.md`.

### Assumptions
- The earlier temporary-password flow (`Password123!`, returned in the response) was added at your request on 18 Dec and is now **removed** per this brief.
- `must_change_password` is set on invite and cleared by `authService.setPassword`.

### Unverified / for you to run
Everything in `docs/PHASE0_CHECKLIST.md`.

## Phase 1 — multi-tenancy
### Step 1 (design only): `docs/adr/0001-multi-tenancy.md`
Written, **not approved yet**. No migrations or code changed. Needs answers to Q1–Q8 (§15 of the ADR) before step 2.
Unverified: all counts in the ADR come from the sandbox catalog built from migrations 01–08 (41 tables, 69 public policies, 6 storage policies, 48 definer functions); nothing has run against a live Supabase project.

### Step 2 (implementation) — Phase 1
**Migrations (new files only; 0001–0008 untouched):** `…0009_organizations`, `…0010_org_id_columns`, `…0011_org_constraints`, `…0012_org_rls_storage`, `…0013_org_rpcs`. `…0014_carrier_owner` deliberately **not written** (Q4, deferred).
**Rollback:** 0009–0010 are additive (drop the added tables/columns, see headers). From 0011 on (constraints, policies, RPC patches, `system_settings` drop) **restore the pre-migration backup**; there is no safe down-script. Back up before touching real data.
**Seed:** two orgs (`ARF`, `RVH`), users in each, `dispatch@arclume.test` is dispatcher in both.
**Tests (sandbox-run, not on your machine):** `bash supabase/tests/run.sh` → workflows 138/138, isolation 188/188; mutation checks (weakened policy, removed composite FK) were caught.
**Frontend (written; esbuild bundle of `src/main.jsx` resolves with no errors, `npm test` 15/15 in sandbox; `npm run build` NOT run here — no node_modules/network):** active-org store, `fromOrg`, org switcher, keyed outlets, members + organisations UI in Settings, realtime `org_id` filters, org-scoped offline cache key, `?carrier=` on the public quote form, org-prefixed storage paths.
**Edge Functions (written; parse-checked with esbuild only, not type-checked, not deployed):** `invite-user` (org_id, `requireOrgRole`, existing accounts added via RPC), `render-document-pdf` (org path, org settings), `route-plan` (membership check).
**Unverified:** live Supabase project, `supabase db push`, invite e-mail flow, org policy performance at volume, Storage objects under old unprefixed paths become unreadable (clean break).

## Phase 2 — region profiles
### Step 1 (design only): `docs/adr/0002-region-profiles.md`
Written, **not approved yet**. No code or migrations changed. Official Kenyan licence text (Kenya Law) could not be fetched (empty content/PDF failure), so no Kenyan class set is treated as fact. KRA VAT FAQ and eTIMS page were read (findings in the ADR §6). Needs answers to Q1–Q9 (§9).

### Step 2 (implementation) — Phase 2
**Migrations (new files only):** `…0015_region_profiles`, `…0016_invoice_line_tax`, `…0017_licence_classes_fields`, `…0018_compliance_requirements`, `…0019_drop_licence_categories`.
**Rollback:** 0015/0016/0017 additive parts: drop the added columns/tables/triggers (headers list them); anything that replaced a function or constraint (0016 recalc, 0017 constraints/views, 0018 `check_assignment`, 0019 table drop) needs the pre-migration backup. Take a backup first.
**Seed:** orgs `KEN` (region KE) and `USA` (region US) with ops manager, driver and vehicle each (+ `finance.ken@`), plus the existing ARF/RVH. All demo, password `Password123!`, guarded by the dev flag.
**Tests (sandbox-run, not on your machine):** `bash supabase/tests/run.sh`: workflows 138/138 (unchanged tests), isolation 188/188, **regions 93/93 (new)**. `npm test` 29/29 (new `units.test.js`, `format.test.js`). esbuild bundle of `src/main.jsx` and parse of the four Edge Function sources: no errors. `npm run build` NOT run (no node_modules / network).
**Frontend:** `lib/region.js`, `lib/units.js`, `hooks/useRegion.js`, `hooks/useRequirements.js`, `services/regions/regionService.js`, `UnitField`, `LicenceClassField`; `format.js` region-aware; forms for vehicles, drivers, shipments, journey, expenses; invoice form (tax code per line, region tax label), invoice detail (eTIMS record form, tax column), Settings → Regions (platform admin), organisation region selector.
**Edge Functions:** `_shared/invoice-pdf.ts` takes locale, currency symbol, tax label and eTIMS data from the issued snapshot; `invite-user` accepts the new driver fields. Written, parse-checked only, not deployed or type-checked.
**Unverified:** every seeded region value (see Gate 2 list), the unofficial US/GB licence class sets, Kenyan classes (none seeded), live Supabase, PDF output visually, Intl output for `en-KE` on your browsers.

### Post-Phase-2 bug fix — ambiguous embeds (reported 2026-12-22)
- **Symptom:** Dispatch, Attendance, Documents, Finance (and invoice creation, which re-reads the invoice), Expenses and Incidents showed "Could not embed because more than one relationship was found". Settings → Audit log showed "Could not find a relationship between 'audit_logs' and 'profiles'".
- **Cause:** Phase 1 added composite foreign keys `(org_id, x_id)` next to the original `x_id` keys, so PostgREST saw two relationships between the same pair of tables. The original keys carry `ON DELETE SET NULL / CASCADE`, so they were kept.
- **Fix (frontend only, no migration):** every embed in `src/services/**` now names its foreign key, e.g. `drivers!assignments_driver_id_fkey(...)`. Rule for future phases: any new embed between two org-scoped tables must name the FK. Audit log names are looked up in a second query because `audit_logs.actor_id` never had a foreign key.
- **Why the Phase 1/2 tests missed it:** they call RPCs and SQL directly; none go through PostgREST embeds.
- **Checked in sandbox:** each hinted constraint name exists in the migrated schema; bundle compiles; `npm test` 29/29. **Not run:** the app against a live Supabase project.

### Post-Phase-2 change — driver accepts or declines a run (requested 2026-12-22/23)
- **Flow now:** dispatcher plans the run → driver **accepts or declines** → dispatcher issues the dispatch note → driver signs → dispatch approves → driver taps **Start run**.
- **Migration `…0020_driver_response.sql`:** `assignments.driver_response` (`pending`/`accepted`/`declined`), `driver_responded_at`, `driver_decline_reason`; RPC `respond_assignment` (driver only, own run, before dispatch confirmation, decline needs a reason, audited, notifies dispatch); a trigger resets the response to `pending` when the driver changes; `driver_sign_document` refuses a dispatch note until the run is accepted; `driver_bundle` returns the response; `dispatch_checks` gains `driver_accepted`. Existing runs that were confirmed/active/completed, or whose dispatch note was already signed, are backfilled as accepted.
- **A declined run is not cancelled automatically:** it stays planned and dispatch must reassign or cancel it.
- **UI:** driver run page has Accept / Decline (reason required), a "Before you leave" checklist and a **Start run** button that unlocks when every step is done; the Runs list shows pending/declined; the dispatcher drawer and table show the response.
- **Sandbox-run:** `supabase/tests/run.sh` → workflows 150/150 (11 new assertions), isolation 188/188, regions 93/93; esbuild bundle OK; `npm test` 29/29. **Not run:** the app against a live Supabase project; `npm run build`.
- **Rollback notes** are at the top of the migration. Back up before `supabase db push`.

### Post-Phase-2 change — driver document viewer, signatures on documents, recipient inspection (requested 2026-12-23)
- **Driver app:** documents are now openable. `DocumentView` shows the document's content, then a **Signatures** block (driver and recipient signature images, name, time, "not signed yet" where one is still missing) and a **Review & sign** button when the driver may sign. New page `/driver/documents` (the notification link used to point at a page that did not exist). Signing rules shown on screen mirror the database (`docGate.js`).
- **Recipient inspection (migration `…0021_recipient_inspection.sql`):** `submit_delivery` refuses any non-failed delivery unless `recipient_checks` says the recipient inspected the shipment, confirmed the condition, and answered whether the goods match the order; "no match" needs an explanation in remarks. Stored in `delivery_notes.recipient_checks`, copied into the immutable document version, so it prints on the PDF beside the signature. In the delivery wizard the signature pad (or delivery code) is locked until the inspection ticks are done; each cargo line has a "present and as ordered" tick.
- **Bug fix — PDF did not show signatures added later:** `render-document-pdf` cached one PDF per version, but signatures attach to the same version after it is issued. It now reuses a cached PDF only while the version has no signatures; a signed version is rendered and stored per signature count. **Redeploy the function.**
- **Bug fix — recipient signature image missing in the admin Documents panel:** it looked in the `signatures` bucket; recipient signatures live in `delivery-evidence`.
- **Sandbox-run:** `supabase/tests/run.sh` → workflows 156/156 (6 new), isolation 188/188, regions 93/93; esbuild bundle OK; `npm test` 29/29; the Edge Function parses (esbuild). **Not run:** the app on a live Supabase project, the Edge Function (no Deno here), the new screens in a browser.
- **Open:** drivers cannot capture the recipient's signature on the delivery note *after* the Journey step (by design it is captured once, at delivery); a separate loader/warehouse role is not built.

### Post-Phase-2 fix — the driver can always sign (requested 2026-12-23, "make this the last one")
- **Root causes found by replaying the journey through `driver_bundle` (what the app reads):** (1) the dispatch note only existed after a dispatcher clicked "Issue dispatch note", so the driver had nothing to sign; (2) the cargo manifest was created as "no signature needed", yet the screen said "Awaiting signature"; (3) the manifest had to be created by hand; (4) the sign dialog opened on top of the document dialog (two focus traps).
- **Migration `…0022_driver_signing_flow.sql`:** accepting a run now issues the dispatch note **and** the cargo manifest automatically (`app.issue_dispatch_note`); `ensure_dispatch_note` lets the driver app request it for runs accepted earlier (the run page does this by itself); the cargo manifest now requires the driver's signature (trigger + backfill of open manifests) and signing it also records the cargo acknowledgement and marks it `signed` (no review step); `create_dispatch_note` (dispatcher button) still works and refuses duplicates.
- **UI:** the sign dialog replaces the document viewer instead of stacking on it; the run checklist reads "Cargo manifest signed"; "Cargo acknowledgement" is now only for reporting a problem.
- **Sandbox-run:** `supabase/tests/run.sh` → workflows 166/166 (10 new "PAPERWORK" assertions replaying accept → manifest + dispatch note appear → sign both → dispatch sees the signature), isolation 188/188, regions 93/93; esbuild bundle OK; `npm test` 29/29. **Not run:** any screen in a browser, `npm run build`, a live Supabase project.
- **Rollback notes** are at the top of the migration. Back up before `supabase db push`.

## Post-Phase-2: uniform PDFs
- New `supabase/functions/_shared/doc-pdf.ts`: dispatch note, delivery note, cargo manifest and proof of delivery (plus a generic layout for other types) now use the invoice design (logo, title, info panel, cards, navy table, orange rules, signature boxes, navy footer band).
- `render-document-pdf` uses it; signatures are embedded as images; a POD shows the signatures of its source delivery note; dates use the organisation's region locale and time zone.
- No migration. Redeploy: `supabase functions deploy render-document-pdf`. Existing PDFs of unsigned versions are cached (`pdf_path`) and keep the old look until a new version is issued; signed versions re-render.
- Verified in sandbox only: layouts rendered from real DB documents with pdf-lib in Node; the Edge Function itself was parse-checked, not run (no Deno).

## Post-Phase-2: invite / reset redirect
- `invite-user`: redirect target is `SITE_URL` secret, else the request's `Origin`, so links no longer fall back to the Auth project's default Site URL.
- `SetPassword` (invite + reset): after saving, the temporary link session is signed out and the user lands on `/login` with a "Sign in with your new password" notice. `Login` shows `state.notice`.
- Redeploy: `supabase functions deploy invite-user`. No migration.
- Dashboard config (not code): Auth -> URL Configuration -> Site URL = your production URL; Redirect URLs must include `<url>/accept-invite` and `<url>/reset-password`.
- Sandbox: both files parse (esbuild); not run in a browser; Edge Function not run.

## Phase 3 — integration framework, FMCSA, truck routing, QuickBooks  (2026-12-24)
Gate: go phase 3. ADR 0003. New migrations 0023–0026 (not yet applied on your side). All checks below were run in the build sandbox only.

- **3a Framework (0023).** `integration_providers`, `integration_connections`, `integration_secrets` (encrypted, no client access), append-only `integration_sync_runs` and `integration_webhook_events`. RPCs `list_integrations`, `connect_platform_integration`, `set_integration_enabled`, `disconnect_integration`, `list_sync_runs`. Edge: `integration-status` (which platform secrets are set, booleans only). Shared: `_shared/integrations/{crypto,http,store,types}.ts`. UI: Settings → Integrations.
- **3b FMCSA (0024).** `customers.customer_type / identifiers / payment_terms_* / insurance_*`, append-only `authority_snapshots`, `authority_status()` warnings. Edge: `fmcsa-lookup`. UI: customer form and drawer panel (US regions only).
- **3c Truck routing (0025).** `route-plan` rewritten (org-scoped, vehicle-aware, HERE / Valhalla / OSRM / GraphHopper through `_shared/integrations/routing.ts`), deadhead leg from the last GPS fix, coverage notes. UI: Routes editor "Plan for vehicle".
- **3d QuickBooks (0026).** `accounting_links`, `integration_oauth_states`, `accounting_overview`, `retry_accounting_link`. Edge: `qbo-connect`, `qbo-callback`, `qbo-sync`, `qbo-webhook`, `integration-sync` (scheduled). UI: QuickBooks panel (mapping, sync, problems) and Finance → CSV export.
- **Sandbox-run:** DB suites (workflows 166, isolation 200+, regions 93, integrations 76) all passing; `npm run test:functions` 46 passing (crypto, http retry/redaction, FMCSA, routing, QuickBooks mappers and orchestration with fakes); `npm test` and the CSV tests; tsc --strict on every new Edge Function and shared module (with stubs for `Deno` and the `npm:` imports); esbuild parse of every function and page.
- **Not run:** `npm run build`; any screen in a browser; Deno; any call to FMCSA, HERE, Intuit or Supabase.
