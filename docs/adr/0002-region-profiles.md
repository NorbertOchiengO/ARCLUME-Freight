# ADR 0002 — Region profiles (Kenya, US, UK, extensible)

Status: **proposed, awaiting your answers (§9)**. Nothing in `src/` or `supabase/` has been changed for Phase 2 yet.
Written, not run. All "current state" facts come from reading the repo; all external facts come from the pages named in §6.

## 1. Goal
An organisation picks a region; currency, units, tax label/rate, locale, time zone, licence classes, compliance requirements and feature flags come from **data**. Stored values stay metric. Adding Uganda later = inserting rows.

## 2. Design

### 2.1 `region_profiles` (global reference data, not tenant data)
`code` PK (`KE`,`US`,`GB`), `name`, `currency_code`, `currency_symbol`, `locale`, `default_timezone`, `distance_unit` (`km`|`mi`), `weight_unit` (`kg`|`lb`), `tax_label`, `default_tax_rate numeric(5,2)`, `identifier_labels jsonb` (e.g. `{"tax_id":"KRA PIN"}`; US: EIN, USDOT, MC; GB: VAT number, company no.), `regulators jsonb` (display only), `features jsonb` (`hos`, `fmcsa`, `us_load_boards`, `etims`, …), `verified boolean`, `source_note text`, `updated_at/by`.
- RLS: everyone signed-in may read; only a platform admin may write (RPC `update_region_profile`, audited). Structural columns (`code`, units' allowed values) are not editable; display/tax/flag values are.
- `organizations.region_code` (already exists, default `'GB'`) gains the FK. Existing org `ARF` stays `GB`; no data is rewritten.
- Time zone: `organization_settings.operations.timezone` stays the per-org value (US needs per-org zones); the region supplies the default when it is unset. `app.ops_tz()` is unchanged in shape.
- Currency/tax per org: derived from the region; an org may override **only** if `region_profiles.allow_org_overrides` is true (default false). `organization_settings.finance` keeps payment terms, instructions and the org's own default tax rate (initialised from the region, editable by platform admin).

### 2.2 Tax per invoice line
- New `tax_codes (region_code, code, label, rate, kind standard|zero_rated|exempt, verified, source_note)`. Seeded per region with `standard` (rate = region default), `zero_rated` (0), `exempt` (0). **Which freight services get which code is not seeded and not hard-coded** (see §6.2).
- `invoice_items` gains `tax_code text` and `tax_rate numeric(5,2)` (snapshot at the time of entry); the line's tax = `round(line_net * tax_rate/100, 2)`. `invoices.vat_rate` / `vat_amount` stay for compatibility; `vat_amount` becomes the sum of line tax, recomputed by the existing trigger (`app.invoice_vat_recalc`, migration 0005). Old invoices are backfilled: every line gets `standard` with the invoice's `vat_rate`, so totals do not change (verified by a test comparing before/after totals on seed data).
- Column naming: I keep `vat_*` column names (no destructive rename). UI and PDFs read the label from the region (`VAT` for KE/GB, "Sales tax" or editable for US).
- No automatic US sales-tax calculation.

### 2.3 eTIMS (Kenya) — fields only
Optional invoice columns `etims_invoice_no`, `etims_qr_data`, `etims_verified_at`, recorded **by a person** from KRA's system, printed on the PDF, shown/accepted only when the org's region has `features.etims`. No API integration, no invented field rules. See §6.3 for what KRA's page does and does not say.

### 2.4 Units and formatting
- Storage stays km/kg/numeric money.
- New `src/lib/units.js` (pure: `kmToDisplay`, `displayToKm`, `kgToDisplay`, `displayToKg`, rounding rules) with Node tests (written, not run; round-trip tolerance tests).
- `src/lib/format.js`: `fmtMoney`, `fmtDate`, `fmtTime`, `fmtKm`, `fmtKg` keep their names (≈120 call sites) but read the active region from a module-level store set by the auth/org context — the same pattern as `activeOrg.js`. This avoids touching every call site and avoids an `OrgContext` prop-drilling rewrite; `OrgContext` is exposed through `useAuth()` (already has `activeOrg`) plus a `useRegion()` hook for components that need labels (tax label, identifier labels, feature flags).
- Inputs that take distance/weight (shipments, vehicles, routes) convert at the form boundary through `units.js`.
- Documents rendered server-side (`invoice-pdf.ts`, `render-document-pdf`) read currency/locale/tax label from the org's region (they currently hard-code GBP/en-GB/VAT: 2+2+2 hits).

### 2.5 Licence classes as data
`licence_classes (region_code, code, rank, description, verified, source_note, primary key (region_code, code))`, editable by platform admin. `drivers.licence_category` and `vehicles.required_licence_category` currently reference `licence_categories(code)`. Plan:
1. Create `licence_classes`; copy the four UK rows (`GB`, verified = **false** until you confirm); add US and KE starter sets, all `verified=false`.
2. FKs become composite `(region_code, code)`. A driver/vehicle's region is its organisation's region, so `drivers`/`vehicles` get **no** new column; a trigger `app.licence_class_exists()` validates `(org.region_code, code)` on insert/update (a plain composite FK is impossible without storing region_code on the row, and storing it duplicates the org's region and can drift).
3. `check_assignment` ranks within the org's region, exactly as now.
4. `licence_categories` stays until the end of the phase (a view over `licence_classes where region_code='GB'` replaces it for any leftover reader), then is dropped in its own migration, last.
US additionally: endorsements/restrictions as `drivers.licence_endorsements text[]` and `licence_restrictions text[]` (free codes, editable list per region in `licence_endorsements` reference table — **the code lists are unverified and need your confirmation**), and `medical_certificate_expiry date`.

### 2.6 Compliance requirements as data
`compliance_requirements (region_code, subject_type driver|vehicle, requirement_code, label, requires_expiry, blocks_assignment_if_missing_or_expired, verified, source_note)`.
- Seeded from existing code only: driver `licence` (expiry, blocks), vehicle `insurance` (expiry, blocks if expired / warns if unknown), vehicle `inspection` (same). Plus US driver `medical_certificate` (expiry; **blocks**: your brief asks for it; US rule itself is for you to confirm, §9 Q5). **No Kenyan requirements are seeded** (§9 Q3).
- Values live in new tables `driver_compliance (driver_id, requirement_code, expiry_date, reference, org_id)` and `vehicle_compliance (...)`. Existing columns (`licence_expiry`, `insurance_expiry`, `inspection_expiry`) keep working: backfill creates rows from them, and a sync trigger keeps both in step during this phase (no destructive change). `check_assignment` loops over the org's region requirements and returns the **same `{ok, blockers, warnings}` shape with the same issue codes** for the existing three checks (`licence_expired`, `insurance_expired`, …) so the UI and tests keep working.
- The notification/expiry job (`app.expiry_notifications_for_org`) is extended to the same table.

### 2.7 Vehicles
Add `vin`, `plate_country`, `gvwr_kg`, `axle_count`, `height_m`, `hazmat boolean default false`, `equipment_type`; extend `vehicle_type` CHECK by a new migration (drop/re-add constraint) with `dry_van`, `reefer`, `step_deck`, `lowboy`, `car_hauler`. (`refrigerated`, `flatbed`, `tanker`, `container_trailer` exist.) `equipment_type` is a controlled list in a `vehicle_equipment_types` table, not a CHECK.

### 2.8 Payments
Checked in migration 0005: `payments.method` is already a CHECK list (`bank_transfer, cash, card, mobile_money, cheque, other`) and a `reference` text column exists. Step 2 re-creates the CHECK with `mpesa` added (keeping `mobile_money` so old rows stay valid) and the M-Pesa transaction code is recorded in `reference`. No M-Pesa integration.

### 2.9 Seed and tests
Seed: one org per region (`KEN` Kenya, `USA`/`ARF`… codes are your call, §9 Q7) each with one driver and one vehicle. Tests (written, not run): region-specific `check_assignment` outcomes (rank within region; US medical certificate blocking; Kenya having only the requirements you confirm); RLS on all new tables (generated from a list, like isolation tests); region switch test (changing `organizations.region_code` changes returned currency/tax label); tax-per-line totals equal old totals on backfilled data; Node tests for units.

## 3. Migration plan (new files only)
`0015_region_profiles` → `0016_tax_codes_invoice_lines` → `0017_licence_classes` → `0018_compliance_requirements` → `0019_vehicle_fields_payments` → `0020_region_seed_tests_support`; `0021_drop_licence_categories` last. (`0014` is reserved for the deferred carrier-owner role.) Rollback: additive ones are drop-column/drop-table; 0016's trigger change and 0017/0018 constraint swaps need the pre-migration backup. Back up before touching real data.

## 4. Frontend plan
Region store + `useRegion`; rewrite `format.js` internals; `units.js`; org-aware labels (tax label in invoice form, PDF, tables); Settings → **Regions** tab for platform admins (edit display values, tax codes, licence classes, requirements, with "Unverified" badges until marked confirmed); org create form picks a region; remove every hard-coded `GBP`/`en-GB`/`Europe/London`/`VAT`/`km`/`kg` and publish the grep inventory with justified leftovers.

## 5. Out of scope here
eTIMS API (ADR-only, below), M-Pesa integration, US sales-tax calculation, cross-border documents, anything from Phase 3+.

## 6. What I found in official sources (and what I could not read)

### 6.1 Kenya licence classes — **could not be read; nothing seeded as fact**
- The Kenya Law pages for the Traffic (Driving Schools, Driving Instructors and Driving Licences) Rules (LN 28/2020) and the Operation of Commercial Vehicles Regulations (LN 3/2018) returned **empty content** to my fetch tool, and the PDF fetch failed. I therefore have **not** read the official class schedule, ages, validity or progression rules.
- The only thing I could read was a news report (Kenyans.co.ke, 21 Aug 2026): the Long Distance Drivers and Conductors Association protested the alleged removal of the "CD" endorsement from renewed licences; the article says CD allows operation of heavy commercial vehicles including trucks/trailers; **it reports no NTSA response**. This is a trade-body claim, not a rule.
- Consequence: the Kenyan class set and ranking in the seed will be a **placeholder labelled unverified**, or left empty until you paste the schedule (or the PDF) — your call (§9 Q2). Dispatch for a region with an empty or unverified class set: licence-rank checks are **warnings, not blockers**, until a platform admin marks the set verified (proposal, §9 Q4).

### 6.2 Kenya VAT (KRA VAT FAQ, reviewed 2024)
Read: 16% general rate for goods and services; zero-rated includes export of goods, supplies to EPZ/SEZ enterprises, specified privileged persons/public bodies, and from 1 July 2023 "exportation of taxable services" and "inbound international sea freight services provided by registered companies"; the page gives no list of exempt supplies. **Domestic freight/haulage and road/rail/air freight are not mentioned.** So I will seed `standard` 16% as the region default (your instruction), seed no mapping of services to tax codes, and flag: **confirm with KRA or a tax adviser the VAT treatment of each service you invoice.**

### 6.3 eTIMS (KRA eTIMS page)
Read: all persons in business must onboard and issue electronic tax invoices (including VAT-exempt businesses); channels listed are eTIMS Lite (web/USSD/mobile app), online portal (service sector), eTIMS Client, and system-to-system **VSCU** and **OSCU** for integrators, plus buyer-initiated/reverse invoicing; invoices carry a QR code and can be verified by invoice number on iTax. **Not stated on the page:** invoice field requirements, control-unit number format, API endpoints/schemas, VSCU/OSCU specifications, integrator pricing/certification details (it points to a separate "how to onboard" page for integrator certification that I have not read).
**What an integration would take (to be confirmed from KRA's technical documentation, which I have not read):** choosing VSCU or OSCU, KRA-approved certification as integrator or self-integrator, device/branch registration per taxpayer (so per organisation, credentials held server-side), mapping our invoice and tax codes to KRA's, signing/submitting each invoice and storing the returned receipt data/QR, handling credit notes and failures. That is a Phase-3-sized item. **Question for you (§9 Q6): do Kenyan carriers using this platform need ARCLUME to submit invoices to eTIMS, or will they keep issuing in KRA's own tools and paste the numbers?**

### 6.4 Not re-read
UK values (B, C1, C, CE; 20% VAT) are the existing seed; US CDL A/B/C and the medical examiner's certificate come from your brief; neither has been checked against FMCSA/DVLA text by me in this phase. They are seeded `verified=false`.

## 7. Current hard-coding inventory (before)
Counts of matching lines: `GBP` src 1 / SQL files 4 / functions 2; `en-GB` src 6 / functions 2; `Europe/London` SQL 1; `VAT` src 8 / SQL 1 / functions 2; `fmtKm` 4; `fmtKg` 21; `fmtMoney` 33; `fmtDate` 47; `fmtTime` 14. The final inventory with justification of each remaining hit is part of Gate 2.

## 8. Risks
- Rewriting `check_assignment` (the most safety-critical function) — mitigated by keeping issue codes/shape and re-running the existing workflow tests unchanged before adding region tests.
- Tax-per-line changes totals if backfill is wrong — mitigated by the before/after test and by keeping `invoices.vat_rate` readable.
- Composite licence references enforced by trigger, not FK — weaker than an FK; mitigated by a test and a validate function; alternative in Q4.

## 9. Questions for you (answers decide step 2)
1. **Scope of Kenya licence data.** The official text was unreadable for me. Option A: you paste the class schedule (or attach the PDF) and I seed from it, still `unverified` until you confirm. Option B (default): seed Kenya with **no classes**, licence-rank checks produce warnings only until classes are entered and verified. Option C: seed the secondary-source set (C1, C, CE, CD, E, G, B2) as unverified placeholders. *Recommend A, else B.*
2. **Kenya compliance requirements.** Please send the list (e.g. which expiries a Kenyan carrier must track). Default: seed only licence, insurance, inspection (what exists today), all `unverified`.
3. **Kenya VAT on freight.** Default: `standard` 16% with no service mapping; you confirm with KRA/a tax adviser. OK?
4. **Licence reference enforcement.** Trigger-validated `(org region, code)` (recommended, no duplicate region column) vs. storing `region_code` on drivers/vehicles with a true composite FK.
5. **US medical certificate** should **block** assignment when missing/expired, or **warn** when missing and block only when expired? (Default: block when expired, warn when missing.)
6. **eTIMS**: fields-only now (recommended), and do Kenyan carriers need real integration later (Phase 3-sized)?
7. **Seed org codes/names** for the three regions (default: `KEN` "Savannah Freight Ltd (demo)", `USA` "Lone Star Carriers LLC (demo)", existing `ARF` = UK). Must be obviously fictional.
8. **Org overrides** of currency/time zone: default *no* currency override, time zone per org always allowed (needed for US). OK?
9. **US distance/weight display**: miles and pounds for `US`; the brief's handbook example uses miles. Any region mixing units (e.g. Kenya km but tonnes)? Default: `kg` stored; display kg/lb, with tonnes only in labels where already used.

---

## Addendum A — decisions and deviations in implementation (Phase 2 step 2)

Answers adopted ("defaults on all"): Q1 Kenya gets **no** licence classes (licence-rank check becomes a warning `licence_class_unchecked`); Q2 Kenya compliance = licence / insurance / inspection only, unverified; Q3 Kenya VAT standard 16 % with no service mapping; Q4 trigger-validated licence class against the organisation's region; Q5 US medical certificate: missing warns, expired blocks; Q6 eTIMS fields only; Q7 demo orgs KEN "Savannah Freight Ltd (demo)", USA "Lone Star Carriers LLC (demo)"; Q8 time-zone override per org allowed, currency override not; Q9 US shows miles and pounds, GB/KE unchanged (km, kg).

Deviations from §2 above:
1. **Migration numbers.** 0015 region_profiles + tax_codes + helpers, 0016 invoice line tax + eTIMS, 0017 licence classes + driver/vehicle fields + payment method + directory views, 0018 compliance requirements + `check_assignment` + expiry job, 0019 drop `licence_categories`. (0014 stays reserved for the deferred carrier-owner role.)
2. **Compliance values** stay in the existing columns (`licence_expiry`, `insurance_expiry`, `inspection_expiry`, new `medical_certificate_expiry`); `compliance_requirements.value_column` names the column. No `driver_compliance` / `vehicle_compliance` tables and no sync trigger yet: they are added when a region needs a requirement with no column (the Kenyan list, Q2).
3. **Standard-rated lines follow the invoice's rate** (`invoices.vat_rate`) instead of a per-line snapshot; zero-rated / exempt lines store the code's rate. Invoice tax = `round(sum(line × rate)/100, 2)` with one rounding, which equals the old calculation for every existing invoice.
4. **Organisation tax rate**: `app.org_tax_rate()` is the region's default unless the region has `allow_org_overrides` (same rule as currency). Otherwise switching an organisation's region would not change its rate.
5. **`create_organization` no longer copies UK specifics** (company address / phone / tax number, currency, tax rate, time zone) from the intake organisation; it copies only neutral settings. (Found while testing: new Kenyan/US orgs were inheriting UK company details.) Existing organisations are not rewritten.
6. **Latent Phase-1 bug fixed in `check_assignment`**: org settings were read in `DECLARE`, before the org guard set the context, so a dispatcher in two orgs got UTC / default expiry days. Read after the guard now.
7. **No endorsement/restriction code lists**: no official list was read, so `licence_endorsements` / `licence_restrictions` are free-text lists.
8. `vehicles.required_licence_category` is now nullable with no default (the silent `'C'` default was a UK assumption).
9. Currency/units for **public tracking** pages (no login, no organisation context) use the browser locale and metric units.
10. The first-time region load happens in `AuthContext` (`listRegions`), the active region is held in `src/lib/region.js`; `format.js` keeps its function names so the ~120 call sites did not change.
