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

## Temporary password for new accounts
`invite-user` creates the account immediately (no email link) with the temporary password `Password123!` and marks it `must_change_password`.
The person is sent to `/change-password` after their first sign-in and cannot use the app until they choose their own password.
Override the temporary password with `supabase secrets set DEFAULT_INVITE_PASSWORD=...` if you want something different. "Resend invite" resets an unactivated account back to the temporary password.
