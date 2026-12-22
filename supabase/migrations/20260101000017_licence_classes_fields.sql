-- ============================================================================
-- ARCLUME Freight LMS — 0017 licence classes as data, driver / vehicle fields, payment method (Phase 2, part 3 of 5)
--
--  * licence_classes (region_code, code, rank, ...) replaces the hard-coded licence_categories as the source of truth.
--    drivers.licence_category and vehicles.required_licence_category lose their FK to licence_categories and are validated by a trigger
--    against the ORGANISATION's region (ADR 0002 §2.5, decision Q4). licence_categories itself is dropped in 0019.
--  * Seeds: GB (the existing four), US (starter set), KE: NONE (ADR Q1 default: Kenya classes could not be read from an official
--    source). Every seeded row is verified = false.
--  * A region with NO classes accepts any text and cannot rank licences: check_assignment then warns "licence_class_unchecked".
--  * drivers: licence_endorsements, licence_restrictions (free text lists; no official code lists were read, none are invented),
--    medical_certificate_expiry (US).
--  * vehicles: vin, plate_country, gvwr_kg, axle_count, height_m, hazmat, equipment_type; vehicle_type list extended.
--  * payments.method gains 'mpesa' (reference goes in payments.reference). No M-Pesa integration.
--
-- ROLLBACK (before 0018/0019 are applied): drop the added columns and tables, re-add the FKs to licence_categories, restore the two
-- CHECK constraints from migrations 0002/0005. Otherwise restore the backup.
-- ============================================================================

create table public.licence_classes (
  region_code text not null references public.region_profiles (code) on delete cascade,
  code text not null check (code ~ '^[A-Za-z0-9-]{1,12}$'),
  rank int not null check (rank > 0),
  description text not null,
  verified boolean not null default false,
  source_note text,
  primary key (region_code, code)
);

insert into public.licence_classes (region_code, code, rank, description, verified, source_note)
select 'GB', code, rank, description, false, 'Carried over from the original licence_categories seed; not re-checked against DVLA text in Phase 2.' from public.licence_categories;

insert into public.licence_classes (region_code, code, rank, description, verified, source_note) values
  ('US', 'DL',    1, 'Non-commercial driver licence (light vehicles)', false, 'Starter set from the project brief. Ranks are a simplification. Confirm against FMCSA / state rules.'),
  ('US', 'CDL-C', 2, 'Commercial licence Class C', false, 'Starter set from the project brief. Confirm against FMCSA / state rules.'),
  ('US', 'CDL-B', 3, 'Commercial licence Class B (single heavy vehicle)', false, 'Starter set from the project brief. Confirm against FMCSA / state rules.'),
  ('US', 'CDL-A', 4, 'Commercial licence Class A (combination vehicles)', false, 'Starter set from the project brief. Confirm against FMCSA / state rules.');

-- Generic "an edit makes the row unverified again" guard (used by the reference tables of this phase).
create function app.reset_verified() returns trigger
language plpgsql as $$
begin
  if new.verified = old.verified and (to_jsonb(new) - 'verified' - 'source_note') is distinct from (to_jsonb(old) - 'verified' - 'source_note') then
    new.verified := false;
  end if;
  return new;
end $$;
create trigger licence_classes_reset before update on public.licence_classes for each row execute function app.reset_verified();
create trigger tax_codes_reset before update on public.tax_codes for each row execute function app.reset_verified();

alter table public.licence_classes enable row level security;
create policy licence_classes_select on public.licence_classes for select to authenticated using (true);
create policy licence_classes_write on public.licence_classes for all to authenticated using (app.is_platform_admin()) with check (app.is_platform_admin());
revoke all on public.licence_classes from anon, public;
grant select, insert, update, delete on public.licence_classes to authenticated;
create trigger audit_licence_classes after insert or update or delete on public.licence_classes for each row execute function app.audit_row();

-- ---------------------------------------------------------------------------
-- Driver and vehicle columns
-- ---------------------------------------------------------------------------
alter table public.drivers
  add column licence_endorsements text[] not null default '{}',
  add column licence_restrictions text[] not null default '{}',
  add column medical_certificate_expiry date;

create table public.vehicle_equipment_types (
  code text primary key check (code ~ '^[a-z_]{2,30}$'),
  label text not null,
  sort_order int not null default 0
);
insert into public.vehicle_equipment_types (code, label, sort_order) values
  ('dry_van', 'Dry van', 1), ('reefer', 'Refrigerated (reefer)', 2), ('flatbed', 'Flatbed', 3), ('step_deck', 'Step deck', 4),
  ('lowboy', 'Lowboy', 5), ('tanker', 'Tanker', 6), ('container', 'Container chassis / trailer', 7), ('car_hauler', 'Car hauler', 8),
  ('box_truck', 'Box truck', 9), ('other', 'Other', 99);
alter table public.vehicle_equipment_types enable row level security;
create policy vehicle_equipment_types_select on public.vehicle_equipment_types for select to authenticated using (true);
create policy vehicle_equipment_types_write on public.vehicle_equipment_types for all to authenticated using (app.is_platform_admin()) with check (app.is_platform_admin());
revoke all on public.vehicle_equipment_types from anon, public;
grant select, insert, update, delete on public.vehicle_equipment_types to authenticated;

alter table public.vehicles
  add column vin text,
  add column plate_country text,
  add column gvwr_kg numeric(10, 2) check (gvwr_kg is null or gvwr_kg > 0),
  add column axle_count int check (axle_count is null or axle_count between 1 and 20),
  add column height_m numeric(4, 2) check (height_m is null or (height_m > 0 and height_m < 10)),
  add column hazmat boolean not null default false,
  add column equipment_type text references public.vehicle_equipment_types (code);

alter table public.vehicles drop constraint vehicles_vehicle_type_check;
alter table public.vehicles add constraint vehicles_vehicle_type_check check (vehicle_type in
  ('van', 'pickup', 'box_truck', 'rigid_truck', 'tractor_unit', 'flatbed', 'container_trailer', 'refrigerated', 'tanker', 'other',
   'dry_van', 'reefer', 'step_deck', 'lowboy', 'car_hauler'));

alter table public.payments drop constraint payments_method_check;
alter table public.payments add constraint payments_method_check
  check (method in ('bank_transfer', 'cash', 'card', 'mobile_money', 'mpesa', 'cheque', 'other'));

-- ---------------------------------------------------------------------------
-- Licence class references: from FK to region-aware trigger
-- ---------------------------------------------------------------------------
alter table public.drivers drop constraint drivers_licence_category_fkey;
alter table public.vehicles drop constraint vehicles_required_licence_category_fkey;
alter table public.vehicles alter column required_licence_category drop not null, alter column required_licence_category drop default;

create function app.validate_licence_class() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_code text; v_region text;
begin
  v_code := to_jsonb(new) ->> case tg_table_name when 'drivers' then 'licence_category' else 'required_licence_category' end;
  if v_code is null then return new; end if;
  v_region := app.org_region(new.org_id);
  -- a region without any classes cannot validate; it accepts free text (and dispatch will warn it cannot rank it)
  if exists (select 1 from public.licence_classes where region_code = v_region)
     and not exists (select 1 from public.licence_classes where region_code = v_region and code = v_code) then
    raise exception 'Licence class "%" is not defined for region %', v_code, v_region using errcode = '23514';
  end if;
  return new;
end $$;
create trigger drivers_licence_class before insert or update of licence_category, org_id on public.drivers for each row execute function app.validate_licence_class();
create trigger vehicles_licence_class before insert or update of required_licence_category, org_id on public.vehicles for each row execute function app.validate_licence_class();

-- register_vehicle: no silent 'C' default (a UK-only assumption), and the new region-neutral columns
select app._patch_function('public.register_vehicle(jsonb,jsonb)', jsonb_build_array(
  jsonb_build_array('acquisition_date, acquisition_cost, ownership_doc_ref, notes, created_by)',
                    'acquisition_date, acquisition_cost, ownership_doc_ref, notes, created_by, vin, plate_country, gvwr_kg, axle_count, height_m, hazmat, equipment_type)'),
  jsonb_build_array('coalesce(v.required_licence_category, ''C'')', 'v.required_licence_category'),
  jsonb_build_array('v.acquisition_cost, v.ownership_doc_ref, v.notes, auth.uid())',
                    'v.acquisition_cost, v.ownership_doc_ref, v.notes, auth.uid(), nullif(btrim(v.vin), ''''), nullif(btrim(v.plate_country), ''''), v.gvwr_kg, v.axle_count, v.height_m, coalesce(v.hazmat, false), v.equipment_type)')));

-- ---------------------------------------------------------------------------
-- Directory views expose the new columns (appended last; the views stay security_invoker)
-- ---------------------------------------------------------------------------
do $$
declare d text; n text;
begin
  d := pg_get_viewdef('public.vehicle_directory'::regclass);
  n := replace(d, E'    v.org_id\n   FROM', E'    v.org_id,\n    v.vin,\n    v.plate_country,\n    v.gvwr_kg,\n    v.axle_count,\n    v.height_m,\n    v.hazmat,\n    v.equipment_type\n   FROM');
  if n = d then raise exception 'vehicle_directory definition not recognised'; end if;
  execute 'create or replace view public.vehicle_directory with (security_invoker = true) as ' || rtrim(n, ';');

  d := pg_get_viewdef('public.driver_directory'::regclass);
  n := replace(d, E'    d.org_id\n   FROM', E'    d.org_id,\n    d.licence_endorsements,\n    d.licence_restrictions,\n    d.medical_certificate_expiry\n   FROM');
  if n = d then raise exception 'driver_directory definition not recognised'; end if;
  execute 'create or replace view public.driver_directory with (security_invoker = true) as ' || rtrim(n, ';');
end $$;
