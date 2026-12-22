# ARCLUME Freight — Logistics Management System

The ARCLUME Freight marketing site, extended into a connected **logistics management system**:

| Area | Route | Who |
|---|---|---|
| Public website, shipment tracking, quote form | `/` | Everyone |
| Admin dashboard: shipments, dispatch, routes, live tracking, drivers, vehicles, attendance, documents, finance, expenses, incidents, reports, settings | `/admin/*` | Super Admin, Operations Manager, Dispatcher, Finance Officer (permissions differ per role) |
| Driver app (mobile-first PWA): runs, cargo, documents/signing, journey, deliveries, attendance, incidents, expenses | `/driver/*` | Drivers |

Backend: **Supabase** (Postgres + Row Level Security, Auth, Storage, Realtime, Edge Functions) via the official JS client.
There is no custom server. Accounts are **invitation-only**; drivers cannot register themselves.

## Quick start

```bash
npm install
cp .env.example .env.local     # fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev                    # http://localhost:5173
npm test                       # unit tests (offline queue, geo/format helpers)
npm run test:db                # database/RLS/workflow tests against a LOCAL throwaway Postgres
npm run build
```

Without Supabase variables the public site still works (demo tracking and a demo quote confirmation, clearly labelled) and
`/login` explains that the backend is not configured.

## Setting up Supabase

1. Create a project. Install the CLI (`npm i -g supabase`) and `supabase link --project-ref <ref>`.
2. Apply the schema in order: `supabase db push` (runs `supabase/migrations/*.sql` — `…01_foundation` → `…08_rls_views_public`).
3. **Create the first Super Admin** (the only manual step; nobody can self-register). In the SQL editor:
   ```sql
   insert into public.staff_invitations (email, full_name, role) values ('you@company.com', 'Your Name', 'super_admin');
   ```
   then Dashboard → Authentication → Users → **Invite user** with the same email, and follow the link (`/accept-invite`).
   Every later account is created from the app (Settings → Users, Drivers → Invite driver), which calls the `invite-user` Edge Function.
4. Authentication settings (Dashboard → Authentication):
   - **Disable "Allow new users to sign up"** (invitation-only) and require e-mail confirmation.
   - URL configuration → Site URL = your domain; Redirect URLs = `https://your-domain/accept-invite` and `https://your-domain/reset-password`.
   - Minimum password length 10. Configure SMTP for production (the built-in mailer is rate-limited).
5. Deploy the Edge Functions and set secrets — see `supabase/functions/README.md`.
6. Scheduled jobs (Dashboard → Database → Extensions → enable `pg_cron`), then:
   ```sql
   select cron.schedule('missed-shifts', '*/15 * * * *', $$select public.mark_missed_shifts()$$);
   select cron.schedule('expiry-notifications', '0 6 * * *', $$select public.generate_expiry_notifications()$$);
   ```
7. Realtime is enabled for the needed tables by the migrations; Storage buckets and their policies are created by migration 08.
8. **Demo data (development only):** `supabase/seed.sql` creates demo staff/drivers with the password `Password123!`
   (`admin@`, `ops@`, `dispatch@`, `finance@arclume.test`, drivers `john.mwangi@…`). **Never run the seed on production.** The file refuses to run unless the session sets `arclume.allow_dev_seed = 'on'` (see its header); use a throwaway database or Supabase project only.

### Environment variables (browser — public by design)

See `.env.example`. Only `VITE_SUPABASE_URL` and the **anon** key belong in the frontend; every table is protected by RLS.
The service-role key exists only inside Edge Functions (injected by Supabase) and must never appear in `src/` or a `VITE_*` variable.

## How it works

- **Security:** RLS on every table. Clients read what their role allows; sensitive writes go through `SECURITY DEFINER` RPCs that
  authorise the caller themselves. Triggers block direct writes to protected columns. Roles come only from `staff_invitations`.
  Append-only tables (audit log, status history, trip events, document versions, signatures, payments, attendance corrections) cannot be edited.
  Route guards in the UI are convenience only — the database enforces access.
- **Vehicles:** owned vehicles get a unique system asset serial; hired vehicles carry supplier and hire-agreement details. The registration
  number is unique across both and separate from the asset serial.
- **Dispatch:** a *run* = one driver + one vehicle + one time window carrying many shipments. The system checks licence category/expiry,
  vehicle insurance/inspection/availability, overlapping runs (database exclusion constraints make double-booking impossible) and payload.
  Blockers cannot be overridden; warnings need explicit acknowledgement; nothing is auto-allocated.
- **Documents:** dispatch note → driver signs → admin approves → journey can start. Delivery note → driver submits (recipient signature or
  verification code, photos) → admin approves → shipment status → invoice workflow. References (`ARF-SHP-2026-0001`) are generated under a row lock,
  so concurrent users never get duplicates. Signatures bind to the SHA-256 hash of the exact version signed. Drivers can sign; they can never create, issue or approve.
- **Invoices:** per-type rules (`Finance → Approval rules`): auto-issue, auto-issue up to a cap, or approval required.
- **Reports:** computed from live records; driver on-time figures exclude delays with an external documented cause and are only shown after a
  minimum number of trips. There are no synthetic scores or sample statistics.

## Regions (Kenya, US, UK)
Each organisation belongs to a region profile that supplies currency, locale, distance/weight units, tax label and rate, licence classes, compliance requirements and feature flags. Platform admins edit them under **Settings → Regions**. **Everything seeded there is unverified** until you confirm it: Kenyan licence classes are deliberately empty (no official source could be read), the UK/US class sets and the US medical-certificate rule come from the project brief, and Kenya VAT treatment of each freight service is not preset. Stored values stay metric. Kenya e-invoicing: eTIMS invoice number and QR data are recorded by hand (no KRA integration). See `docs/adr/0002-region-profiles.md`.

## Honest limitations

- **GPS tracking is foreground-only.** Browsers do not guarantee background geolocation. The driver app tracks *only* during an active journey the
  driver opted into, shows a persistent banner, requests a screen wake-lock, buffers points offline, and always keeps event-based logging
  (checkpoints, arrival, delivery) as the dependable record. Locking the phone or switching apps can pause updates; gaps show as "last seen".
  Reliable background tracking needs a native app, which is out of scope.
- **Offline:** the driver app caches its data bundle and queues actions (IndexedDB) with idempotency keys, replaying in order when online — no duplicate
  submissions. Clock-in/out and delivery by verification code are online-only on purpose (server time and server-side code check are the evidence).
  Signature/photo uploads are queued with their records. The app tells the driver when something is "saved on device, not yet synced".
- **Maps/routing:** map tiles default to OpenStreetMap's public tile server (development/light use only — see its policy; use a provider or self-hosted
  tiles in production via `VITE_MAP_TILE_URL`). Road routing is a server-side adapter (`route-plan`: OSRM/Valhalla/GraphHopper — you supply the
  endpoint; **no public demo endpoint is hard-coded**). Without one, distances are labelled straight-line **estimates**. Place search is optional (`VITE_GEOCODER_URL`).
- **Costs:** Supabase free tier is enough for development; production usually needs Pro (backups, higher limits, SMTP, pg_cron). A routing
  provider and map tiles may incur costs if you use a commercial service; self-hosting OSRM/Valhalla is free but needs a server.
- **PDF generation** runs server-side in an Edge Function (pdf-lib) and is stored once per document version.

## Testing

| Command | What it covers |
|---|---|
| `npm test` | Offline queue (ordering, retry, no duplicates, concurrent flush) and geo/format helpers |
| `npm run test:db` | 138 assertions on a local Postgres: RLS and role isolation, privilege escalation attempts, owned vs hired vehicles, assignment validation (double-booking, licence, payload), **Workflow A** dispatch, **Workflow B** delivery, **Workflow E** invoices (approval vs auto-issue), append-only/audit/corrections, public tracking privacy, dashboard/performance |

Workflows **C** (driver management) and **D** (vehicle management) are covered by the RLS/vehicle tests and the Admin UI pages; end-to-end browser
tests were not run in this environment (see below).

## Verification status (be aware)

This codebase was built in a sandbox **without network access to npm**, so `vite build` and a live Supabase project could not be run here.
What *was* verified: all migrations apply cleanly and pass the 138 database assertions; all JSX/JS (123 source files) bundle with esbuild
(syntax + import/export resolution); the 15 Node tests pass. What you should do first: `npm install && npm run build`, apply the migrations to a
Supabase project, deploy the functions, and click through the three workflows with the seed data. Edge Functions are not type-checked here (no Deno).

## Public website (preserved)

- Announcement bar, sticky navigation with scroll state, accessible mobile menu (closes on navigation and on Escape)
- Hero, capability strip, services, how it works, industries, tracking demo, why choose us, quote form, final CTA, footer
- **Tracking demo** — enter `ARF-2048` (in transit), `ARF-7312` (received) or `ARF-5190` (delivered).
  Includes input validation, loading, empty, result and unknown-reference states. Records are fictional and live in
  `src/data/demoShipments.js`.
- **Quote form** — React Hook Form + Zod: required/optional fields, email and phone validation, past-date check,
  inline errors, error summary, loading/disabled submit, success confirmation, and "Edit my enquiry" which keeps
  entered values. Service cards' "Enquire" links pre-select the matching service.
- Motion used sparingly (hero entrance, in-view reveals, card hover, tracking/form state transitions) and fully
  disabled for visitors with *reduce motion* enabled.
- Semantic landmarks, one `h1`, labelled controls, visible focus rings, skip link, descriptive alt text.

### Public site structure

```
src/
  assets/            images/ and icons/ for local assets (see "Photography")
  components/
    layout/          Navbar, Footer, Container, Section
    sections/        Hero, Capabilities, Services, HowItWorks, Industries,
                     TrackingDemo, WhyChooseUs, QuoteSection, ContactCTA
    ui/              Button, SectionHeading, FormField, Reveal, SmartImage, Wordmark, icons
  data/              services, industries, demoShipments, navigation, content, images
  lib/               validation (Zod), formHandlers (submit), tracking (lookup)
  pages/Home.jsx     page composition
  App.jsx, main.jsx, index.css
```

### Customising

- **Copy:** `src/data/content.js`, `services.js`, `industries.js`.
- **Contact details:** placeholders in `src/data/content.js` (`contactDetails`) — replace before any real use.
- **Brand colours / font:** tokens at the top of `src/index.css`.
- **Photography:** `src/data/images.js`.

### Photography

The demo references Unsplash-hosted photos (Unsplash licence). If a photo fails to load, a neutral navy panel is shown so
layouts never break. **Before presenting to a client, check each photo and ideally replace them** with licensed or
client-supplied files: save them in `src/assets/images/`, import them in `images.js`, and set `src` to the import
(Vite will hash and optimise the asset filename). Keep `width`, `height` and meaningful `alt` text.


## Deploying

Frontend: Vercel (Vite preset; `vercel.json` rewrites SPA routes and keeps `sw.js` uncached). Set the `VITE_*` variables in the project settings.
Backend: Supabase as above.

## Disclaimer

ARCLUME Freight is a fictional company created as a portfolio demonstration by **ARCLUME LABS — Where Ideas Become Infrastructure.** No real logistics services are offered.
