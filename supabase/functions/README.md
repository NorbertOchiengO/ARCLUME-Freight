# Edge Functions

| Function | Who may call | Purpose |
|---|---|---|
| `invite-user` | Super Admin (any role), Operations Manager (drivers) | Creates the invitation, driver row and sends the invite e-mail. The **only** place the service-role key is used for account creation. |
| `render-document-pdf` | Anyone who can read the document (RLS) | Renders an immutable document version to PDF (pdf-lib), stores it once, returns a 5-minute signed URL. |
| `route-plan` | Admin / dispatcher | Calls the routing provider you configure. Without one the app shows a labelled straight-line estimate. |

## Secrets

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically by Supabase. Set the rest yourself:

```bash
supabase secrets set SITE_URL=https://your-domain.example          # invitation / reset links point here (+ /accept-invite)
supabase secrets set ALLOWED_ORIGIN=https://your-domain.example     # CORS allow-list (comma separated); omit only in development
# optional routing provider — there is NO default; public demo servers are not licensed for production use
supabase secrets set ROUTING_PROVIDER=osrm            # osrm | valhalla | graphhopper
supabase secrets set ROUTING_BASE_URL=https://router.example.com
supabase secrets set ROUTING_API_KEY=...              # graphhopper only
```

## Deploy

```bash
supabase functions deploy invite-user render-document-pdf route-plan
```

Never put the service-role key in a `VITE_*` variable or any file under `src/`: it bypasses Row Level Security.
Add `https://your-domain.example/accept-invite` and `/reset-password` to **Authentication → URL Configuration → Redirect URLs**.

## How accounts are created (invite-user)
`invite-user` uses Supabase's standard invite e-mail (`inviteUserByEmail`). The invitee follows the link, lands on `/accept-invite` and chooses
their own password. No password is generated, stored or returned by the function or shown in the UI. The invitation's role is recorded server-side
in `staff_invitations`; `user_metadata` only carries a display name and a `must_change_password` flag that the client clears once the invitee sets a
password (until then `RequireRole` redirects them to `/change-password`).
"Resend invite" sends a recovery link (`/reset-password`). **Unverified:** confirm on a real project that this e-mail is delivered to a user who has not yet accepted the original invitation.
Set `SITE_URL` (secret) and add `/accept-invite` and `/reset-password` to the Auth redirect allow-list, otherwise links will not work.

## Organisations (Phase 1)
`invite-user` requires `org_id` in the body. The caller's authority comes from `organization_members` (`_shared/auth.ts: requireOrgRole`); a platform admin or that org's Operations Manager may invite dispatcher / finance / driver, only a platform admin may grant Operations Manager. Every `adminClient()` query is filtered by `org_id`. `render-document-pdf` stores `<org_id>/<document_id>/vN.pdf` and reads the company block from `organization_settings`. Redeploy all three functions after this phase: `supabase functions deploy invite-user render-document-pdf route-plan`.

## Regions (Phase 2)
`render-document-pdf` / `_shared/invoice-pdf.ts` read locale, currency symbol, tax label and eTIMS data from the issued document snapshot (`content.region`, written by the database at issue time), not from constants. Invoices issued before Phase 2 have no `region` block: they render with the ISO currency code and a generic "Tax" label. `invite-user` additionally accepts `licence_endorsements`, `licence_restrictions` and `medical_certificate_expiry` in the driver object. No new secrets or environment variables.

## Integrations (Phase 3)

Settings → Integrations shows, per provider, whether the **platform secret** is missing. Set these once per deployment (never in `src/`, never in `VITE_*`):

| Secret | Used by | How to get it |
|---|---|---|
| `INTEGRATION_ENC_KEY` | encrypts per-organisation tokens | `openssl rand -base64 32` (keep a copy: losing it means every organisation must reconnect) |
| `FMCSA_WEBKEY` | `fmcsa-lookup` | register for a QCMobile webKey at mobile.fmcsa.dot.gov/QCDevsite |
| `FMCSA_CACHE_HOURS` | optional, default 24 | |
| `ROUTING_PROVIDER=here` + `HERE_API_KEY` | `route-plan` | HERE developer portal (free tier is limited; check current pricing) |
| `ROUTING_PROVIDER=valhalla\|osrm\|graphhopper` + `ROUTING_BASE_URL` (+ `ROUTING_API_KEY`) | `route-plan` | self-hosted; there is no default endpoint |
| `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_ENVIRONMENT` (`sandbox`\|`production`, default sandbox), `QBO_WEBHOOK_VERIFIER` | `qbo-*` | Intuit developer app. Register the redirect URI `https://<project-ref>.supabase.co/functions/v1/qbo-callback` and the webhook URL `.../functions/v1/qbo-webhook` |
| `SITE_URL` | the QuickBooks return address check | your production URL |
| `CRON_SECRET` | `integration-sync` | any long random string |

```
supabase secrets set INTEGRATION_ENC_KEY=... FMCSA_WEBKEY=... ROUTING_PROVIDER=here HERE_API_KEY=... QBO_CLIENT_ID=... QBO_CLIENT_SECRET=... QBO_ENVIRONMENT=sandbox QBO_WEBHOOK_VERIFIER=... SITE_URL=https://your-app.vercel.app CRON_SECRET=...
supabase functions deploy integration-status fmcsa-lookup route-plan qbo-connect qbo-callback qbo-sync qbo-webhook integration-sync
```
`qbo-callback`, `qbo-webhook` and `integration-sync` have `verify_jwt = false` in `config.toml` on purpose (Intuit and a scheduler carry no user JWT); each authenticates itself (single-use state, HMAC signature, `CRON_SECRET`).

**Scheduling** (optional): call `POST <functions-url>/integration-sync` with header `x-cron-secret: <CRON_SECRET>` every 15 minutes from any scheduler (Supabase scheduled functions, pg_cron + pg_net, or an external cron). Without it, "Sync now" in Settings still works.

Provider failures never stop dispatch: they appear on the connection and in its Activity list. Run `npm run test:functions` (Node 22+) for the adapter tests; they use fixtures and never touch the network.
