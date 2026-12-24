# ADR 0003 — Integration framework, credentials, FMCSA, truck routing, QuickBooks (Phase 3)

Status: accepted for Phase 3 (defaults chosen; change by a new ADR). Date: 2026-12-24.

## Decisions

1. **Two kinds of credential.**
   *Platform* credentials (FMCSA `FMCSA_WEBKEY`, `HERE_API_KEY`, the Intuit app's `QBO_CLIENT_ID` / `QBO_CLIENT_SECRET`, `QBO_WEBHOOK_VERIFIER`, `INTEGRATION_ENC_KEY`, `CRON_SECRET`) are Edge Function secrets. They are never in the database, never in `src/`, never in a `VITE_*` variable.
   *Carrier* credentials (a company's own QuickBooks OAuth grant) are stored **per organisation**, encrypted with AES-256-GCM using `INTEGRATION_ENC_KEY`, in `integration_secrets`. The organisation id is bound to each ciphertext as additional authenticated data, so a row copied to another organisation cannot be decrypted. `integration_secrets` has RLS enabled, **no policy** and every client privilege revoked: the browser cannot read, list or count it. Only Edge Functions (service role) touch it, and every such query filters by `org_id`.
   Rejected: Supabase Vault (not available in the local test database, so it could not be tested here); storing tokens in `integration_connections.config` (a check constraint now refuses credential-looking keys there).
2. **Providers are catalogue data** (`integration_providers`), with the region feature flag each one needs (`region_profiles.features`). Only providers whose adapter exists are `available`; the rest are listed as "Planned (phase N)" and nothing pretends otherwise.
3. **A connection has a kill switch** (`enabled`). A provider failure is recorded on the connection (`last_error`, status) and in the append-only `integration_sync_runs`; it never blocks dispatch, invoicing or documents. All provider calls go through `typedFetch` (timeout, bounded retries with backoff, `Retry-After` honoured and capped, redaction of keys from anything logged or stored).
4. **FMCSA.** Read-only lookup by MC or USDOT number through QCMobile with a platform webKey. Results are stored append-only as `authority_snapshots` with an "as of" time and cached per organisation (default 24 h, `FMCSA_CACHE_HOURS`). **Only the carrier elements named on the QCMobile "API Elements" page get columns.** The response envelope and the `/authority` record are not documented field-by-field on the pages read, so the envelope parser accepts the plausible shapes and refuses anything else ("response format not recognised"), and the authority record is stored and shown **raw, uninterpreted**. Insurance on file is a **manual record** (a person ticks it from a certificate or bond document); no insurance status is derived from the API. Warnings (not verified, not allowed to operate, out of service, stale check, insurance missing or expired) inform; nothing is blocked.
5. **Truck routing.** `route-plan` can use HERE Routing v8 (`transportMode=truck`, `vehicle[grossWeight|height|axleCount]`) or Valhalla's truck costing. Only recorded vehicle values are sent; what was and was not known is returned and shown. Width, length and trailer count are not recorded on vehicles, so they are never sent. HERE lists **no** truck-restriction data for Kenya: the UI says the route is computed without truck restrictions. Coverage lives in `region_profiles.features.here_truck_restrictions` (editable data, unverified).
6. **QuickBooks Online.** One-way push of customers, issued/paid invoices and payments; ARCLUME stays the record; nothing is read back. OAuth tokens rotate on refresh and the new refresh token is saved **before** the new access token is used; a short lease on the connection stops two syncs racing. A missing item or tax mapping is a visible, fixable error, never a silent default. If QuickBooks computes a different total, the link is marked `mismatch`. Void invoices are not pushed. A CSV export (invoices by line, payments) serves everyone else.
7. **Webhooks** (QuickBooks) are verified by HMAC-SHA256 of the raw body with the Verifier Token, stored in an idempotent append-only inbox (ids and operations only), and not acted on.

## Not verified (no live credentials in the build environment)
- Any live call to FMCSA, HERE or QuickBooks. All adapter tests use synthetic fixtures built from the vendors' documentation.
- The FMCSA response envelope and `/authority` content; the QuickBooks duplicate-name error code (`6240` is handled together with a "duplicate" message match); QuickBooks Online availability and tax setup in Kenya.
- HERE's coverage list is a snapshot of a vendor page and changes over time.

## Consequences
- Platform administrators must set the secrets listed in `supabase/functions/README.md` before the matching "Turn on" / "Connect" button works; until then Settings → Integrations says exactly which secret is missing.
- Phase 4+ providers (Samsara, load boards, fuel, factoring) plug in through the interfaces in `_shared/integrations/types.ts` and the same connection / secret / run tables.
