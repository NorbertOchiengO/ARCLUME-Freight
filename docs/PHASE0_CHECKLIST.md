# Phase 0 checklist — run these in order and send the output back

Use a **throwaway** Supabase project (never production) and a backup before touching real data.

## A. Local build and tests
```bash
npm install                 # regenerates package-lock.json (the stale one was removed)
npm run build               # expect: "built in …s", no errors. Send the first 40 lines if it fails.
npm test                    # expect: "# pass 15 / # fail 0" (numbers may grow later)
```

## B. Database tests on a local throwaway Postgres (needs psql and a superuser)
```bash
PGHOST=localhost PGPORT=5432 PGUSER=postgres npm run test:db
# expect the last line:  DATABASE TESTS PASSED   (it prints FAILED + the failing assertions otherwise)
```
Sandbox result for reference: these same commands were run by me in a sandbox Postgres 16 and passed (138 assertions); that is not a substitute for your run.

## C. Throwaway Supabase project
1. Create a new project. Settings → API: copy the URL and anon key into `.env` (`.env.example` lists the variables).
2. `supabase login && supabase link --project-ref <ref> && supabase db push` — expect 8 migrations applied with no error.
3. Authentication → Providers → Email: disable "Allow new users to sign up"; keep "Confirm email" ON.
4. Authentication → URL configuration: Site URL = your app URL; add `<url>/accept-invite` and `<url>/reset-password` to Redirect URLs.
5. Dev data only (throwaway project): SQL editor, first line `set arclume.allow_dev_seed = 'on';` then paste `supabase/seed.sql`. Without the flag it must refuse; please also try it once without the flag and confirm the error "seed.sql refused to run".
6. Secrets and functions:
```bash
supabase secrets set SITE_URL=https://<your-app-url>
supabase functions deploy invite-user render-document-pdf route-plan
```
   Send me any type-check or deploy error verbatim (functions have never been type-checked).
7. Run the app (`npm run dev`), sign in as `admin@arclume.test` (seed accounts), then:
   - Settings → Users → invite a real mailbox you control. **Check:** an invite e-mail arrives; the link opens `/accept-invite`; you choose your own password; no password is shown anywhere in the UI or in the browser network response of `invite-user`.
   - "Resend invite" for a not-yet-accepted user. **Check and report:** does the e-mail arrive, and where does the link land? (This path is unverified.)
   - Create a shipment, dispatch a run, sign a dispatch note, issue an invoice and open its PDF.

## D. What to send back
- Output (or last 40 lines) of `npm run build`, `npm test`, `npm run test:db`.
- Any error from `supabase db push` and `supabase functions deploy`.
- Result of the invite and resend checks above, and any red toast or "Couldn't load this" screen with the page name.
