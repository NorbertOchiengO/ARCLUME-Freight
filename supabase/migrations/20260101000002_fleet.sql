-- ============================================================================
-- 0002 Fleet: licence categories, drivers, vehicles (owned vs hired),
-- vehicle documents, hire agreements, maintenance.
-- ============================================================================
set search_path = public, extensions;

-- Licence categories ranked so a higher category covers a lower one.
create table public.licence_categories (
  code text primary key,
  rank int not null,
  description text not null
);
insert into public.licence_categories values
  ('B',  1, 'Cars and vans up to 3.5 t'),
  ('C1', 2, 'Rigid vehicles 3.5 – 7.5 t'),
  ('C',  3, 'Rigid vehicles over 7.5 t'),
  ('CE', 4, 'Articulated / drawbar combinations');

-- ---------------------------------------------------------------------------
-- Drivers
-- ---------------------------------------------------------------------------
create table public.drivers (
  id uuid primary key default gen_random_uuid(),
  driver_code text not null unique default app.next_code('DRV'),
  profile_id uuid unique references public.profiles (id) on delete set null,
  address text,
  emergency_contact_name text,
  emergency_contact_phone text,
  years_experience numeric(4, 1) check (years_experience >= 0),
  licence_number text,
  licence_category text references public.licence_categories (code),
  licence_expiry date,
  qualifications text[] not null default '{}',
  employment_status text not null default 'active'
    check (employment_status in ('active', 'on_leave', 'suspended', 'terminated')),
  date_joined date default current_date,
  notes text,
  deleted_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index drivers_licence_number_key on public.drivers (lower(licence_number)) where licence_number is not null and deleted_at is null;
create index drivers_status_idx on public.drivers (employment_status) where deleted_at is null;
create trigger drivers_touch before update on public.drivers for each row execute function app.touch_updated_at();
create trigger audit_drivers after insert or update or delete on public.drivers for each row execute function app.audit_row();

alter table public.staff_invitations
  add constraint staff_invitations_driver_fk foreign key (driver_id) references public.drivers (id) on delete set null;

-- Drivers may maintain only their own contact details; everything else is admin-only.
create or replace function app.guard_driver() returns trigger
language plpgsql set search_path = public as $$
begin
  if app.is_trusted() or app.is_admin() then return new; end if;
  if (to_jsonb(new) - 'address' - 'emergency_contact_name' - 'emergency_contact_phone' - 'updated_at')
     is distinct from
     (to_jsonb(old) - 'address' - 'emergency_contact_name' - 'emergency_contact_phone' - 'updated_at') then
    raise exception 'Drivers can only edit their address and emergency contact' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger drivers_guard before update on public.drivers for each row execute function app.guard_driver();

create or replace function app.current_driver_id() returns uuid
language sql stable security definer set search_path = public as $$
  select d.id from public.drivers d
   join public.profiles p on p.id = d.profile_id
  where d.profile_id = auth.uid() and d.deleted_at is null and p.is_active and p.role = 'driver'
$$;

-- ---------------------------------------------------------------------------
-- Vehicles
-- ---------------------------------------------------------------------------
create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  fleet_id text not null unique default app.next_code('VEH'),          -- internal vehicle ID
  registration_number text not null,                                    -- legal plate; unique across owned + hired
  make text not null,
  model text not null,
  vehicle_type text not null check (vehicle_type in
    ('van', 'pickup', 'box_truck', 'rigid_truck', 'tractor_unit', 'flatbed', 'container_trailer', 'refrigerated', 'tanker', 'other')),
  ownership_type text not null check (ownership_type in ('owned', 'hired')),
  -- Company asset serial: ONLY for company-owned vehicles. Not the registration number.
  asset_serial_no text unique,
  required_licence_category text not null default 'C' references public.licence_categories (code),
  capacity_cbm numeric(8, 2) check (capacity_cbm >= 0),
  max_payload_kg numeric(10, 2) not null check (max_payload_kg > 0),
  fuel_type text not null default 'diesel' check (fuel_type in ('diesel', 'petrol', 'electric', 'hybrid', 'lpg', 'other')),
  current_mileage_km numeric(10, 1) not null default 0 check (current_mileage_km >= 0),
  default_driver_id uuid references public.drivers (id) on delete set null,
  availability_status text not null default 'available'
    check (availability_status in ('available', 'in_use', 'maintenance', 'unavailable')),
  unavailable_reason text,
  insurance_provider text,
  insurance_policy_no text,
  insurance_expiry date,
  inspection_expiry date,
  last_inspection_date date,
  -- Company-owned acquisition details
  acquisition_date date,
  acquisition_cost numeric(14, 2),
  ownership_doc_ref text,
  notes text,
  deleted_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vehicles_owned_has_serial check (
    (ownership_type = 'owned' and asset_serial_no is not null)
    or (ownership_type = 'hired' and asset_serial_no is null)
  ),
  constraint vehicles_hired_no_acquisition check (
    ownership_type = 'owned' or (acquisition_date is null and acquisition_cost is null and ownership_doc_ref is null)
  )
);
-- Registration is unique regardless of case/spacing/dashes, across BOTH ownership types.
create unique index vehicles_registration_key
  on public.vehicles (upper(regexp_replace(registration_number, '[^A-Za-z0-9]', '', 'g')))
  where deleted_at is null;
-- A driver has at most one default vehicle.
create unique index vehicles_default_driver_key on public.vehicles (default_driver_id)
  where default_driver_id is not null and deleted_at is null;
create index vehicles_status_idx on public.vehicles (availability_status) where deleted_at is null;
create trigger vehicles_touch before update on public.vehicles for each row execute function app.touch_updated_at();
create trigger audit_vehicles after insert or update or delete on public.vehicles for each row execute function app.audit_row();

-- Assign the internal asset serial automatically for owned vehicles; strip it from hired ones.
create or replace function app.vehicle_before_write() returns trigger
language plpgsql set search_path = public as $$
begin
  new.registration_number := upper(btrim(new.registration_number));
  if new.ownership_type = 'owned' then
    if tg_op = 'INSERT' then
      new.asset_serial_no := coalesce(new.asset_serial_no, app.next_code('AST'));
    elsif new.asset_serial_no is distinct from old.asset_serial_no and not app.is_trusted() then
      raise exception 'The company asset serial number is system-assigned and cannot be edited' using errcode = '42501';
    end if;
  else
    new.asset_serial_no := null;
  end if;
  if tg_op = 'UPDATE' and new.ownership_type is distinct from old.ownership_type and not app.is_trusted() then
    raise exception 'Ownership type cannot be changed after registration; register a new vehicle record' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger vehicles_before_write before insert or update on public.vehicles
  for each row execute function app.vehicle_before_write();

-- ---------------------------------------------------------------------------
-- Hire agreements (hired / third-party vehicles only)
-- ---------------------------------------------------------------------------
create table public.vehicle_hire_agreements (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  supplier_name text not null,
  supplier_contact text,
  supplier_phone text,
  supplier_vehicle_ref text,
  agreement_ref text,
  hire_start date not null,
  hire_end date,
  hire_charge numeric(12, 2) not null default 0 check (hire_charge >= 0),
  charge_period text not null default 'day' check (charge_period in ('hour', 'day', 'week', 'month', 'trip', 'fixed')),
  terms text,
  status text not null default 'active' check (status in ('active', 'expired', 'terminated')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (hire_end is null or hire_end >= hire_start)
);
create index hire_vehicle_idx on public.vehicle_hire_agreements (vehicle_id);
create unique index hire_one_active_key on public.vehicle_hire_agreements (vehicle_id) where status = 'active';
create trigger hire_touch before update on public.vehicle_hire_agreements for each row execute function app.touch_updated_at();
create trigger audit_hire after insert or update or delete on public.vehicle_hire_agreements for each row execute function app.audit_row();

create or replace function app.hire_only_for_hired() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select ownership_type from public.vehicles where id = new.vehicle_id) is distinct from 'hired' then
    raise exception 'Hire agreements can only be attached to hired (third-party) vehicles' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger hire_check_owner before insert or update of vehicle_id on public.vehicle_hire_agreements
  for each row execute function app.hire_only_for_hired();

-- ---------------------------------------------------------------------------
-- Vehicle documents (metadata; files live in Storage bucket `vehicle-documents`)
-- ---------------------------------------------------------------------------
create table public.vehicle_documents (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  doc_type text not null check (doc_type in
    ('insurance', 'inspection', 'ownership', 'hire_agreement', 'registration', 'compliance', 'other')),
  title text not null,
  storage_path text,
  issued_on date,
  expires_on date,
  notes text,
  uploaded_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index vehicle_documents_vehicle_idx on public.vehicle_documents (vehicle_id, doc_type);
create index vehicle_documents_expiry_idx on public.vehicle_documents (expires_on) where expires_on is not null;
create trigger audit_vehicle_documents after insert or update or delete on public.vehicle_documents for each row execute function app.audit_row();

-- ---------------------------------------------------------------------------
-- Maintenance
-- ---------------------------------------------------------------------------
create table public.vehicle_maintenance (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  kind text not null check (kind in
    ('service', 'oil_change', 'tyre_replacement', 'insurance_renewal', 'inspection_renewal', 'breakdown', 'repair', 'other')),
  status text not null default 'scheduled' check (status in ('scheduled', 'in_progress', 'completed', 'cancelled')),
  scheduled_for date,
  performed_on date,
  mileage_km numeric(10, 1),
  cost numeric(12, 2) check (cost >= 0),
  vendor text,
  description text,
  next_due_date date,
  next_due_km numeric(10, 1),
  incident_id uuid, -- FK added with incidents
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index vehicle_maintenance_vehicle_idx on public.vehicle_maintenance (vehicle_id, coalesce(performed_on, scheduled_for) desc);
create index vehicle_maintenance_due_idx on public.vehicle_maintenance (scheduled_for) where status = 'scheduled';
create trigger maintenance_touch before update on public.vehicle_maintenance for each row execute function app.touch_updated_at();
create trigger audit_maintenance after insert or update or delete on public.vehicle_maintenance for each row execute function app.audit_row();

-- Completing maintenance that records mileage keeps the odometer monotonic.
create or replace function app.maintenance_sync_vehicle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'completed' and new.mileage_km is not null then
    update public.vehicles set current_mileage_km = greatest(current_mileage_km, new.mileage_km) where id = new.vehicle_id;
  end if;
  if new.status = 'completed' and new.kind = 'insurance_renewal' and new.next_due_date is not null then
    update public.vehicles set insurance_expiry = new.next_due_date where id = new.vehicle_id;
  end if;
  if new.status = 'completed' and new.kind = 'inspection_renewal' and new.next_due_date is not null then
    update public.vehicles set inspection_expiry = new.next_due_date, last_inspection_date = coalesce(new.performed_on, current_date)
     where id = new.vehicle_id;
  end if;
  return new;
end $$;
create trigger maintenance_sync after insert or update on public.vehicle_maintenance
  for each row execute function app.maintenance_sync_vehicle();

-- Atomically register a vehicle plus its hire agreement (hired) so a hired
-- vehicle can never exist without supplier details.
create or replace function public.register_vehicle(p_vehicle jsonb, p_hire jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v public.vehicles%rowtype;
  v_id uuid;
begin
  if not app.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;

  v := jsonb_populate_record(null::public.vehicles, p_vehicle);

  if v.ownership_type = 'hired' then
    if p_hire is null or nullif(btrim(p_hire ->> 'supplier_name'), '') is null or nullif(p_hire ->> 'hire_start', '') is null then
      raise exception 'Hired vehicles require a supplier name and a hire start date' using errcode = '23514';
    end if;
  end if;

  -- id, fleet_id and asset_serial_no are always system-generated (defaults + before-insert trigger).
  insert into public.vehicles (
    registration_number, make, model, vehicle_type, ownership_type, required_licence_category, capacity_cbm,
    max_payload_kg, fuel_type, current_mileage_km, default_driver_id, availability_status,
    insurance_provider, insurance_policy_no, insurance_expiry, inspection_expiry, last_inspection_date,
    acquisition_date, acquisition_cost, ownership_doc_ref, notes, created_by)
  values (
    v.registration_number, v.make, v.model, v.vehicle_type, v.ownership_type,
    coalesce(v.required_licence_category, 'C'), v.capacity_cbm, v.max_payload_kg,
    coalesce(v.fuel_type, 'diesel'), coalesce(v.current_mileage_km, 0), v.default_driver_id,
    coalesce(v.availability_status, 'available'), v.insurance_provider, v.insurance_policy_no,
    v.insurance_expiry, v.inspection_expiry, v.last_inspection_date, v.acquisition_date,
    v.acquisition_cost, v.ownership_doc_ref, v.notes, auth.uid())
  returning id into v_id;

  if v.ownership_type = 'hired' then
    insert into public.vehicle_hire_agreements
      (vehicle_id, supplier_name, supplier_contact, supplier_phone, supplier_vehicle_ref, agreement_ref,
       hire_start, hire_end, hire_charge, charge_period, terms, created_by)
    values
      (v_id, btrim(p_hire ->> 'supplier_name'), p_hire ->> 'supplier_contact', p_hire ->> 'supplier_phone',
       p_hire ->> 'supplier_vehicle_ref', p_hire ->> 'agreement_ref', (p_hire ->> 'hire_start')::date,
       nullif(p_hire ->> 'hire_end', '')::date, coalesce(nullif(p_hire ->> 'hire_charge', '')::numeric, 0),
       coalesce(nullif(p_hire ->> 'charge_period', ''), 'day'), p_hire ->> 'terms', auth.uid());
  end if;
  return v_id;
end $$;
