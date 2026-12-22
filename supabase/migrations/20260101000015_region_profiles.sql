-- ============================================================================
-- ARCLUME Freight LMS — 0015 region profiles (Phase 2, part 1 of 5)
-- ADR: docs/adr/0002-region-profiles.md
--
-- Region reference data (global, read-only for everyone but platform admins):
--   region_profiles   currency, locale, units, tax label/rate, identifier labels, regulators, feature flags
--   tax_codes         per-region tax codes (standard / zero_rated / exempt). NO service-to-code mapping is seeded.
-- organizations.region_code becomes a foreign key. Currency, default tax rate and default time zone are read
-- through app.org_currency() / app.org_tax_rate() / app.ops_tz(), which fall back to the region.
--
-- Every seeded value is marked verified = false until a platform admin confirms it in the UI.
--
-- ROLLBACK (additive; run only if 0016+ are not applied):
--   alter table public.organizations drop constraint organizations_region_fk;
--   drop function app.org_region(uuid), app.org_currency(), app.org_tax_rate(), app.region_feature(text);
--   drop function public.update_region_profile(text, jsonb), public.set_region_verified(text, boolean);
--   drop table public.tax_codes, public.region_profiles;
--   -- and restore app.ops_tz() and the four patched functions from the pre-migration backup.
-- ============================================================================

create table public.region_profiles (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  name text not null,
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  currency_symbol text not null,
  locale text not null,
  default_timezone text not null,
  distance_unit text not null check (distance_unit in ('km', 'mi')),
  weight_unit text not null check (weight_unit in ('kg', 'lb')),
  tax_label text not null,
  default_tax_rate numeric(5, 2) not null check (default_tax_rate >= 0 and default_tax_rate <= 100),
  identifier_labels jsonb not null default '{}',
  regulators jsonb not null default '[]',
  features jsonb not null default '{}',
  allow_org_overrides boolean not null default false,
  verified boolean not null default false,
  source_note text,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);
create trigger region_profiles_touch before update on public.region_profiles for each row execute function app.touch_updated_at();

create table public.tax_codes (
  region_code text not null references public.region_profiles (code) on delete cascade,
  code text not null check (code ~ '^[a-z_]{2,30}$'),
  label text not null,
  rate numeric(5, 2) not null check (rate >= 0 and rate <= 100),
  kind text not null check (kind in ('standard', 'zero_rated', 'exempt')),
  verified boolean not null default false,
  source_note text,
  primary key (region_code, code)
);

insert into public.region_profiles
  (code, name, currency_code, currency_symbol, locale, default_timezone, distance_unit, weight_unit, tax_label, default_tax_rate,
   identifier_labels, regulators, features, verified, source_note) values
  ('GB', 'United Kingdom', 'GBP', '£', 'en-GB', 'Europe/London', 'km', 'kg', 'VAT', 20.00,
   '{"tax_id": "VAT number", "company_no": "Company number"}', '["DVSA", "DVLA", "HMRC"]', '{}', false,
   'Carried over from the original single-tenant configuration (GBP, en-GB, Europe/London, 20 % VAT, km/kg as before). Not re-checked against an official source in Phase 2.'),
  ('KE', 'Kenya', 'KES', 'KSh', 'en-KE', 'Africa/Nairobi', 'km', 'kg', 'VAT', 16.00,
   '{"tax_id": "KRA PIN", "company_no": "Business registration no."}', '["NTSA", "KRA"]', '{"etims": true}', false,
   '16 % general VAT rate per KRA VAT FAQ (reviewed 2024); which freight services are standard/zero-rated/exempt is NOT stated there and is not mapped. Confirm with KRA or a tax adviser.'),
  ('US', 'United States', 'USD', '$', 'en-US', 'America/New_York', 'mi', 'lb', 'Sales tax', 0.00,
   '{"tax_id": "EIN", "usdot": "USDOT number", "mc": "MC number"}', '["FMCSA", "DOT", "IRS"]', '{"hos": true, "fmcsa": true, "us_load_boards": true}', false,
   'Tax rate 0 with an editable label: no automatic US sales-tax calculation. Time zone default is a placeholder; set per organisation.');

insert into public.tax_codes (region_code, code, label, rate, kind, verified, source_note)
select r.code, c.code, c.label || case when c.kind = 'standard' then ' (' || r.default_tax_rate || '%)' else '' end,
       case when c.kind = 'standard' then r.default_tax_rate else 0 end, c.kind, false,
       'Seeded structure only. Which services use which code must be confirmed with the tax authority or an adviser.'
  from public.region_profiles r
 cross join (values ('standard', 'Standard rate', 'standard'), ('zero_rated', 'Zero-rated', 'zero_rated'), ('exempt', 'Exempt', 'exempt')) as c(code, label, kind);

alter table public.organizations
  add constraint organizations_region_fk foreign key (region_code) references public.region_profiles (code);

-- ---------------------------------------------------------------------------
-- RLS: readable by any signed-in user; writes only through the RPCs below.
-- ---------------------------------------------------------------------------
alter table public.region_profiles enable row level security;
alter table public.tax_codes enable row level security;
create policy region_profiles_select on public.region_profiles for select to authenticated using (true);
create policy tax_codes_select on public.tax_codes for select to authenticated using (true);
revoke all on public.region_profiles, public.tax_codes from anon, public;
grant select on public.region_profiles, public.tax_codes to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers (region of the active organisation)
-- ---------------------------------------------------------------------------
create function app.org_region(p_org uuid) returns text
language sql stable security definer set search_path = public as $$
  select region_code from public.organizations where id = p_org
$$;

create function app.region_feature(p_flag text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (r.features ->> p_flag)::boolean from public.region_profiles r where r.code = app.org_region(app.cur_org())), false)
$$;

-- Currency is derived from the region. An organisation-level override exists only when the region allows it.
create function app.org_currency() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case when r.allow_org_overrides then app.setting('finance', 'currency') end),
    r.currency_code, 'USD')
    from public.region_profiles r where r.code = app.org_region(app.cur_org())
$$;

-- Default tax rate: the region's rate. An organisation's own default_vat_rate setting is honoured only when the region allows
-- overrides (same rule as currency), so switching an organisation's region really changes its tax rate.
create function app.org_tax_rate() returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select case when r.allow_org_overrides then app.setting('finance', 'default_vat_rate')::numeric end), r.default_tax_rate, 0)
    from public.region_profiles r where r.code = app.org_region(app.cur_org())
$$;

-- Time zone: organisation setting (needed for US), else the region default, else UTC.
create or replace function app.ops_tz() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select value ->> 'timezone' from public.organization_settings where org_id = app.cur_org() and key = 'operations'),
    (select r.default_timezone from public.region_profiles r where r.code = app.org_region(app.cur_org())),
    'UTC')
$$;

-- ---------------------------------------------------------------------------
-- Existing functions that hard-coded GBP / default rate
-- ---------------------------------------------------------------------------
select app._patch_function('app.rpt_admin_dashboard()',
  jsonb_build_array(jsonb_build_array($e$coalesce(app.setting('finance', 'currency'), 'GBP')$e$, 'app.org_currency()')));
select app._patch_function('app.run_invoice_workflow(uuid)', jsonb_build_array(
  jsonb_build_array($e$coalesce(app.setting('finance', 'default_vat_rate')::numeric, 0)$e$, 'app.org_tax_rate()'),
  jsonb_build_array($e$coalesce(app.setting('finance', 'currency'), 'GBP')$e$, 'app.org_currency()')));
select app._patch_function('public.create_invoice(uuid,uuid,text,jsonb,numeric,text)', jsonb_build_array(
  jsonb_build_array($e$v_type, coalesce(app.setting('finance', 'currency'), 'GBP'),$e$, 'v_type, app.org_currency(),'),
  jsonb_build_array($e$coalesce(p_vat_rate, app.setting('finance', 'default_vat_rate')::numeric, 0)$e$, 'coalesce(p_vat_rate, app.org_tax_rate(), 0)')));

-- New organisations start from the intake organisation's NEUTRAL settings only: its company details (UK address / tax number),
-- currency, tax rate and time zone are not copied, so a Kenyan or US organisation never inherits UK values.
select app._patch_function('public.create_organization(text,text,text,text)', jsonb_build_array(
  jsonb_build_array($e$case when key = 'company' then value || jsonb_build_object('name', btrim(p_name)) else value end$e$,
    $e$case key when 'company' then jsonb_build_object('name', btrim(p_name)) when 'finance' then value - 'currency' - 'default_vat_rate'
                when 'operations' then value - 'timezone' else value end$e$)));

-- Column defaults of 'GBP' stay as a last-resort default for rows inserted without a currency; every code path above supplies one.

-- ---------------------------------------------------------------------------
-- Platform-admin editing (non-structural values only), audited
-- ---------------------------------------------------------------------------
create function public.update_region_profile(p_code text, p_patch jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v_allowed text[] := array['name', 'currency_symbol', 'locale', 'default_timezone', 'tax_label', 'default_tax_rate',
  'identifier_labels', 'regulators', 'features', 'allow_org_overrides', 'source_note', 'distance_unit', 'weight_unit'];
begin
  /* org-guard */
  if not app.is_platform_admin() then raise exception 'Only platform administrators can edit region profiles' using errcode = '42501'; end if;
  if not exists (select 1 from public.region_profiles where code = p_code) then raise exception 'Unknown region' using errcode = 'P0002'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if k <> all (v_allowed) then raise exception 'Field "%" cannot be edited', k using errcode = '22023'; end if;
  end loop;
  if p_patch ? 'default_timezone' and not exists (select 1 from pg_timezone_names where name = p_patch ->> 'default_timezone') then
    raise exception 'Unknown time zone' using errcode = '22023';
  end if;
  update public.region_profiles set
    name = coalesce(nullif(btrim(p_patch ->> 'name'), ''), name),
    currency_symbol = coalesce(nullif(p_patch ->> 'currency_symbol', ''), currency_symbol),
    locale = coalesce(nullif(p_patch ->> 'locale', ''), locale),
    default_timezone = coalesce(nullif(p_patch ->> 'default_timezone', ''), default_timezone),
    tax_label = coalesce(nullif(btrim(p_patch ->> 'tax_label'), ''), tax_label),
    default_tax_rate = coalesce((p_patch ->> 'default_tax_rate')::numeric, default_tax_rate),
    identifier_labels = coalesce(p_patch -> 'identifier_labels', identifier_labels),
    regulators = coalesce(p_patch -> 'regulators', regulators),
    features = coalesce(p_patch -> 'features', features),
    allow_org_overrides = coalesce((p_patch ->> 'allow_org_overrides')::boolean, allow_org_overrides),
    source_note = coalesce(p_patch ->> 'source_note', source_note),
    distance_unit = coalesce(p_patch ->> 'distance_unit', distance_unit),
    weight_unit = coalesce(p_patch ->> 'weight_unit', weight_unit),
    verified = false,                                   -- any edit needs re-confirmation
    updated_by = auth.uid()
   where code = p_code;
  perform app.audit_event('region_profile_updated', 'region_profiles', p_code, p_patch);
end $$;

create function public.set_region_verified(p_code text, p_verified boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  /* org-guard */
  if not app.is_platform_admin() then raise exception 'Only platform administrators can confirm region data' using errcode = '42501'; end if;
  update public.region_profiles set verified = p_verified, updated_by = auth.uid() where code = p_code;
  if not found then raise exception 'Unknown region' using errcode = 'P0002'; end if;
  perform app.audit_event(case when p_verified then 'region_profile_confirmed' else 'region_profile_unconfirmed' end, 'region_profiles', p_code);
end $$;

-- Tax codes: edit label/rate/verified, add a code. (The standard code's rate follows the region default only when the admin edits it.)
create function public.save_tax_code(p_region text, p_code text, p_label text, p_rate numeric, p_kind text, p_verified boolean default false, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  /* org-guard */
  if not app.is_platform_admin() then raise exception 'Only platform administrators can edit tax codes' using errcode = '42501'; end if;
  insert into public.tax_codes (region_code, code, label, rate, kind, verified, source_note)
  values (p_region, p_code, p_label, p_rate, p_kind, coalesce(p_verified, false), p_note)
  on conflict (region_code, code) do update set label = excluded.label, rate = excluded.rate, kind = excluded.kind,
    verified = excluded.verified, source_note = coalesce(excluded.source_note, public.tax_codes.source_note);
  perform app.audit_event('tax_code_saved', 'tax_codes', p_region || ':' || p_code, jsonb_build_object('rate', p_rate, 'kind', p_kind, 'verified', p_verified));
end $$;

revoke all on function public.update_region_profile(text, jsonb), public.set_region_verified(text, boolean),
  public.save_tax_code(text, text, text, numeric, text, boolean, text) from public, anon;
grant execute on function public.update_region_profile(text, jsonb), public.set_region_verified(text, boolean),
  public.save_tax_code(text, text, text, numeric, text, boolean, text) to authenticated;
revoke all on function app.org_region(uuid), app.region_feature(text), app.org_currency(), app.org_tax_rate() from public, anon;
grant execute on function app.org_region(uuid), app.region_feature(text), app.org_currency(), app.org_tax_rate() to authenticated, service_role;
