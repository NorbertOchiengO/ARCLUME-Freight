-- ============================================================================
-- 0003 Operations: customers, quote requests, routes, assignments, shipments,
-- cargo, containers, status history, trips, trip events, GPS.
-- ============================================================================
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Customers & public quote requests
-- ---------------------------------------------------------------------------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  customer_code text not null unique default app.next_code('CUS'),
  name text not null,
  contact_name text,
  email text,
  phone text,
  address text,
  tax_number text,
  default_invoice_type text not null default 'standard',
  profile_id uuid unique references public.profiles (id) on delete set null, -- future customer portal login
  notes text,
  is_active boolean not null default true,
  deleted_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index customers_name_idx on public.customers (lower(name));
create trigger customers_touch before update on public.customers for each row execute function app.touch_updated_at();
create trigger audit_customers after insert or update or delete on public.customers for each row execute function app.audit_row();

create table public.quote_requests (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default app.next_reference('REQ'),
  name text not null,
  business text,
  email text not null,
  phone text not null,
  origin text not null,
  destination text not null,
  service text not null,
  preferred_date date,
  cargo text not null,
  requirements text,
  status text not null default 'new' check (status in ('new', 'contacted', 'quoted', 'won', 'lost', 'spam')),
  handled_by uuid references public.profiles (id) on delete set null,
  internal_notes text,
  converted_shipment_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index quote_requests_status_idx on public.quote_requests (status, created_at desc);
create trigger quote_requests_touch before update on public.quote_requests for each row execute function app.touch_updated_at();
create trigger audit_quote_requests after update on public.quote_requests for each row execute function app.audit_row();

-- ---------------------------------------------------------------------------
-- Routes & stops
-- ---------------------------------------------------------------------------
create table public.routes (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default app.next_reference('RTE'),
  name text not null,
  origin_name text not null,
  origin_lat double precision check (origin_lat between -90 and 90),
  origin_lng double precision check (origin_lng between -180 and 180),
  destination_name text not null,
  dest_lat double precision check (dest_lat between -90 and 90),
  dest_lng double precision check (dest_lng between -180 and 180),
  distance_km numeric(9, 2) check (distance_km >= 0),
  est_duration_min int check (est_duration_min >= 0),
  geometry jsonb,                -- [[lat,lng], ...] planned polyline
  routing_provider text,         -- 'osrm' | 'valhalla' | 'graphhopper' | 'estimate' | 'manual'
  delivery_instructions text,
  status text not null default 'draft' check (status in ('draft', 'planned', 'active', 'completed', 'cancelled')),
  created_by uuid references public.profiles (id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger routes_touch before update on public.routes for each row execute function app.touch_updated_at();
create trigger audit_routes after insert or update or delete on public.routes for each row execute function app.audit_row();

create table public.route_stops (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes (id) on delete cascade,
  sequence int not null check (sequence >= 0),
  stop_type text not null default 'waypoint' check (stop_type in ('pickup', 'delivery', 'waypoint', 'rest')),
  name text not null,
  address text,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  shipment_id uuid, -- FK added after shipments
  planned_arrival timestamptz,
  instructions text,
  actual_arrival timestamptz,
  constraint route_stops_seq unique (route_id, sequence) deferrable initially deferred
);
create index route_stops_route_idx on public.route_stops (route_id, sequence);

-- ---------------------------------------------------------------------------
-- Assignments (a "run": one driver + one vehicle + one time window, carrying
-- one or more shipments on a route). Overlaps are impossible at DB level.
-- ---------------------------------------------------------------------------
create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default app.next_reference('ASN'),
  route_id uuid references public.routes (id) on delete set null,
  driver_id uuid not null references public.drivers (id),
  vehicle_id uuid not null references public.vehicles (id),
  scheduled_start timestamptz not null,
  scheduled_end timestamptz not null,
  status text not null default 'planned' check (status in ('planned', 'confirmed', 'active', 'completed', 'cancelled')),
  warnings jsonb not null default '[]'::jsonb,
  override_reason text,
  delivery_instructions text,
  assigned_by uuid references public.profiles (id) on delete set null,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (scheduled_end > scheduled_start),
  -- BUSINESS RULES 1 & 2: no overlapping live assignments for a driver or a vehicle
  constraint assignments_no_driver_overlap exclude using gist
    (driver_id with =, tstzrange(scheduled_start, scheduled_end, '[)') with &&)
    where (status in ('planned', 'confirmed', 'active')),
  constraint assignments_no_vehicle_overlap exclude using gist
    (vehicle_id with =, tstzrange(scheduled_start, scheduled_end, '[)') with &&)
    where (status in ('planned', 'confirmed', 'active'))
);
create index assignments_driver_idx on public.assignments (driver_id, scheduled_start);
create index assignments_vehicle_idx on public.assignments (vehicle_id, scheduled_start);
create index assignments_status_idx on public.assignments (status, scheduled_start);
create trigger assignments_touch before update on public.assignments for each row execute function app.touch_updated_at();
create trigger audit_assignments after insert or update or delete on public.assignments for each row execute function app.audit_row();

-- ---------------------------------------------------------------------------
-- Shipments
-- ---------------------------------------------------------------------------
create table public.shipments (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default app.next_reference('SHP'),
  customer_id uuid not null references public.customers (id),
  quote_request_id uuid references public.quote_requests (id) on delete set null,
  status text not null default 'pending' check (status in (
    'pending', 'assigned', 'ready_for_dispatch', 'dispatched', 'in_transit', 'arrived', 'delivered', 'completed',
    'delayed', 'cancelled', 'failed_delivery', 'partially_delivered', 'on_hold')),
  priority text not null default 'standard' check (priority in ('standard', 'express', 'urgent')),
  service_type text,
  origin_name text not null,
  origin_address text,
  origin_lat double precision check (origin_lat between -90 and 90),
  origin_lng double precision check (origin_lng between -180 and 180),
  destination_name text not null,
  destination_address text,
  dest_lat double precision check (dest_lat between -90 and 90),
  dest_lng double precision check (dest_lng between -180 and 180),
  consignee_name text,
  consignee_phone text,
  special_handling text,
  internal_notes text,            -- staff only; never exposed publicly
  public_note text,               -- customer-safe note shown on public tracking
  est_departure timestamptz,
  est_arrival timestamptz,
  actual_departure timestamptz,
  actual_arrival timestamptz,
  assignment_id uuid references public.assignments (id) on delete set null,
  quoted_amount numeric(14, 2) check (quoted_amount >= 0),
  invoice_type text not null default 'standard',
  status_reason text,             -- hold / delay / cancel / failure reason
  total_weight_kg numeric(12, 2) not null default 0,
  total_packages int not null default 0,
  container_count int not null default 0,
  deleted_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (est_arrival is null or est_departure is null or est_arrival >= est_departure)
);
create index shipments_status_idx on public.shipments (status) where deleted_at is null;
create index shipments_customer_idx on public.shipments (customer_id);
create index shipments_assignment_idx on public.shipments (assignment_id) where assignment_id is not null;
create index shipments_est_arrival_idx on public.shipments (est_arrival) where deleted_at is null;
create trigger shipments_touch before update on public.shipments for each row execute function app.touch_updated_at();
create trigger audit_shipments after insert or update or delete on public.shipments for each row execute function app.audit_row();

alter table public.route_stops add constraint route_stops_shipment_fk foreign key (shipment_id) references public.shipments (id) on delete set null;
alter table public.quote_requests add constraint quote_converted_fk foreign key (converted_shipment_id) references public.shipments (id) on delete set null;

-- Staff-only secrets that customers are given out-of-band.
create table public.shipment_secrets (
  shipment_id uuid primary key references public.shipments (id) on delete cascade,
  tracking_code text not null default upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 6)),
  delivery_code text not null default lpad((floor(random() * 1000000))::int::text, 6, '0')
);

create or replace function app.shipment_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.shipment_secrets (shipment_id) values (new.id);
  insert into public.shipment_status_history (shipment_id, from_status, to_status, note, changed_by)
  values (new.id, null, new.status, 'Shipment created', auth.uid());
  return new;
end $$;

-- Valid status transitions (BUSINESS RULE 10 builds on this)
create or replace function app.shipment_transition_ok(p_from text, p_to text) returns boolean
language sql immutable as $$
  select p_from = p_to or case p_from
    when 'pending'             then p_to in ('assigned', 'on_hold', 'cancelled')
    when 'assigned'            then p_to in ('pending', 'ready_for_dispatch', 'on_hold', 'cancelled')
    when 'ready_for_dispatch'  then p_to in ('assigned', 'dispatched', 'on_hold', 'cancelled')
    when 'dispatched'          then p_to in ('in_transit', 'delayed', 'on_hold', 'failed_delivery')
    when 'in_transit'          then p_to in ('arrived', 'delayed', 'on_hold', 'failed_delivery')
    when 'delayed'             then p_to in ('in_transit', 'arrived', 'on_hold', 'failed_delivery', 'cancelled')
    when 'on_hold'             then p_to in ('pending', 'assigned', 'ready_for_dispatch', 'in_transit', 'cancelled')
    when 'arrived'             then p_to in ('delivered', 'partially_delivered', 'failed_delivery', 'delayed', 'on_hold')
    when 'delivered'           then p_to in ('completed')
    when 'partially_delivered' then p_to in ('delivered', 'completed', 'failed_delivery')
    when 'failed_delivery'     then p_to in ('pending', 'assigned', 'completed', 'cancelled')
    else false end
$$;

create table public.shipment_status_history (
  id bigint generated always as identity primary key,
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  from_status text,
  to_status text not null,
  note text,
  is_correction boolean not null default false,
  changed_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index shipment_history_idx on public.shipment_status_history (shipment_id, created_at);
create trigger shipment_history_immutable before update or delete on public.shipment_status_history
  for each row execute function app.block_mutation();

create trigger shipments_after_insert after insert on public.shipments
  for each row execute function app.shipment_after_insert();

create or replace function app.shipment_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status then
    if not app.is_trusted() then
      raise exception 'Shipment status can only be changed through the workflow functions' using errcode = '42501';
    end if;
    if coalesce(current_setting('app.force_transition', true), '') <> 'on'
       and not app.shipment_transition_ok(old.status, new.status) then
      raise exception 'Invalid shipment status change: % -> %', old.status, new.status using errcode = '23514';
    end if;
    insert into public.shipment_status_history (shipment_id, from_status, to_status, note, changed_by, is_correction)
    values (new.id, old.status, new.status, nullif(current_setting('app.status_note', true), ''), auth.uid(),
            coalesce(current_setting('app.force_transition', true), '') = 'on');
  end if;
  -- Operational dates and assignment links are workflow-managed.
  if not app.is_trusted() and (
       new.actual_departure is distinct from old.actual_departure
    or new.actual_arrival   is distinct from old.actual_arrival
    or new.assignment_id    is distinct from old.assignment_id) then
    raise exception 'Actual dates and assignment are managed by dispatch/trip workflows' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger shipments_guard before update on public.shipments for each row execute function app.shipment_guard();

-- ---------------------------------------------------------------------------
-- Containers, cargo, intermediate stops
-- ---------------------------------------------------------------------------
create table public.containers (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  container_no text not null,
  container_type text not null default '20GP' check (container_type in
    ('20GP', '40GP', '40HC', '20RF', '40RF', '20OT', '40OT', '20FR', '40FR', 'other')),
  seal_no text,
  tare_kg numeric(10, 2),
  gross_kg numeric(10, 2),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shipment_id, container_no)
);
create index containers_shipment_idx on public.containers (shipment_id);
create trigger containers_touch before update on public.containers for each row execute function app.touch_updated_at();
create trigger audit_containers after insert or update or delete on public.containers for each row execute function app.audit_row();

create table public.cargo_items (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  container_id uuid references public.containers (id) on delete set null,
  description text not null,
  category text not null default 'general' check (category in
    ('general', 'palletised', 'containerised', 'bulk', 'fragile', 'perishable', 'hazardous', 'oversized', 'documents', 'other')),
  quantity int not null default 1 check (quantity > 0),
  package_type text,                       -- pallets, cartons, drums…
  weight_kg numeric(12, 2) not null default 0 check (weight_kg >= 0),   -- TOTAL weight of this line
  length_cm numeric(8, 1) check (length_cm >= 0),
  width_cm numeric(8, 1) check (width_cm >= 0),
  height_cm numeric(8, 1) check (height_cm >= 0),
  hazardous boolean not null default false,
  handling_instructions text,
  delivered_quantity int not null default 0 check (delivered_quantity >= 0),
  rejected_quantity int not null default 0 check (rejected_quantity >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index cargo_shipment_idx on public.cargo_items (shipment_id);
create trigger cargo_touch before update on public.cargo_items for each row execute function app.touch_updated_at();
create trigger audit_cargo after insert or update or delete on public.cargo_items for each row execute function app.audit_row();

create table public.shipment_stops (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  sequence int not null,
  name text not null,
  address text,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  instructions text,
  unique (shipment_id, sequence)
);

-- Keep shipment totals in step with cargo lines and containers.
create or replace function app.refresh_shipment_totals() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ship uuid := coalesce(new.shipment_id, old.shipment_id);
begin
  update public.shipments s set
    total_weight_kg = coalesce((select sum(weight_kg) from public.cargo_items where shipment_id = v_ship), 0),
    total_packages  = coalesce((select sum(quantity) from public.cargo_items where shipment_id = v_ship), 0),
    container_count = (select count(*) from public.containers where shipment_id = v_ship)
  where s.id = v_ship;
  return null;
end $$;
create trigger cargo_totals after insert or update or delete on public.cargo_items for each row execute function app.refresh_shipment_totals();
create trigger containers_totals after insert or update or delete on public.containers for each row execute function app.refresh_shipment_totals();

-- Cargo lines may not be altered once the load has left, except by admins
-- (every change is audited and invalidates the driver's cargo acknowledgement).
create or replace function app.cargo_lock() returns trigger
language plpgsql set search_path = public as $$
declare v_status text; v_ship uuid := coalesce(new.shipment_id, old.shipment_id);
begin
  select status into v_status from public.shipments where id = v_ship;
  if v_status in ('dispatched', 'in_transit', 'arrived', 'delayed', 'delivered', 'partially_delivered', 'completed')
     and not app.is_trusted() and not app.is_admin() then
    raise exception 'Cargo is locked after dispatch; an Operations Manager must record a correction' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger cargo_lock before insert or update or delete on public.cargo_items for each row execute function app.cargo_lock();
create trigger containers_lock before insert or update or delete on public.containers for each row execute function app.cargo_lock();

-- ---------------------------------------------------------------------------
-- Trips (execution of an assignment) and their immutable event stream
-- ---------------------------------------------------------------------------
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default app.next_reference('TRP'),
  assignment_id uuid not null unique references public.assignments (id) on delete cascade,
  driver_id uuid not null references public.drivers (id),
  vehicle_id uuid not null references public.vehicles (id),
  status text not null default 'scheduled' check (status in ('scheduled', 'in_progress', 'completed', 'aborted', 'cancelled')),
  started_at timestamptz,
  ended_at timestamptz,
  start_lat double precision,
  start_lng double precision,
  odometer_start numeric(10, 1),
  odometer_end numeric(10, 1),
  tracking_mode text not null default 'event' check (tracking_mode in ('live', 'event')),
  tracking_consent_at timestamptz,
  last_lat double precision,
  last_lng double precision,
  last_accuracy_m real,
  last_ping_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (odometer_end is null or odometer_start is null or odometer_end >= odometer_start)
);
create index trips_status_idx on public.trips (status);
create index trips_driver_idx on public.trips (driver_id, started_at desc);
create index trips_vehicle_idx on public.trips (vehicle_id, started_at desc);
create trigger trips_touch before update on public.trips for each row execute function app.touch_updated_at();
create trigger audit_trips after insert or update on public.trips for each row execute function app.audit_row();

create table public.trip_events (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  driver_id uuid references public.drivers (id),
  shipment_id uuid references public.shipments (id) on delete set null,
  event_type text not null check (event_type in (
    'trip_started', 'checkpoint', 'delay', 'road_closure', 'unexpected_stop', 'breakdown', 'accident', 'route_change',
    'arrival', 'delivery_submitted', 'trip_completed', 'tracking_started', 'tracking_stopped', 'cargo_acknowledged',
    'dispatch_confirmed', 'correction', 'note')),
  cause text check (cause in ('traffic', 'road_closure', 'weather', 'breakdown', 'accident', 'border_customs', 'customer', 'loading', 'driver', 'other')),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  accuracy_m real,
  note text,
  occurred_at timestamptz not null default now(),   -- when it happened on the device
  recorded_at timestamptz not null default now(),   -- when the server stored it
  client_event_id uuid unique,                      -- idempotency key for offline replays
  supersedes_event_id uuid references public.trip_events (id),
  recorded_by uuid references public.profiles (id) on delete set null,
  meta jsonb not null default '{}'::jsonb
);
create index trip_events_trip_idx on public.trip_events (trip_id, occurred_at);
create index trip_events_type_idx on public.trip_events (event_type, occurred_at desc);
create trigger trip_events_immutable before update or delete on public.trip_events
  for each row execute function app.block_mutation();

create table public.gps_locations (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips (id) on delete cascade,
  driver_id uuid not null references public.drivers (id),
  vehicle_id uuid not null references public.vehicles (id),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m real,
  speed_mps real,
  heading real,
  recorded_at timestamptz not null,
  received_at timestamptz not null default now(),
  unique (trip_id, recorded_at)
);
create index gps_trip_time_idx on public.gps_locations (trip_id, recorded_at desc);
create index gps_received_idx on public.gps_locations (received_at);

-- Keep the "last known position" on the trip so the live map never scans history.
create or replace function app.gps_update_trip() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.trips set last_lat = new.lat, last_lng = new.lng, last_accuracy_m = new.accuracy_m, last_ping_at = new.recorded_at
   where id = new.trip_id and (last_ping_at is null or last_ping_at < new.recorded_at);
  return null;
end $$;
create trigger gps_update_trip after insert on public.gps_locations for each row execute function app.gps_update_trip();

-- ---------------------------------------------------------------------------
-- Cargo acknowledgement by the driver (snapshot hash detects later changes)
-- ---------------------------------------------------------------------------
create table public.cargo_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  driver_id uuid not null references public.drivers (id),
  snapshot_hash text not null,
  notes text,
  discrepancies text,
  acknowledged_at timestamptz not null default now()
);
create index cargo_ack_idx on public.cargo_acknowledgements (assignment_id, acknowledged_at desc);
create trigger cargo_ack_immutable before update or delete on public.cargo_acknowledgements
  for each row execute function app.block_mutation();

create or replace function app.cargo_hash(p_assignment uuid) returns text
language sql stable security definer set search_path = public, extensions as $$
  select encode(extensions.digest(coalesce(jsonb_agg(x order by x ->> 'k')::text, '[]'), 'sha256'), 'hex')
  from (
    select jsonb_build_object('k', s.reference || c.id::text, 'd', c.description, 'q', c.quantity, 'w', c.weight_kg,
                              'c', c.container_id, 'h', c.handling_instructions) x
      from public.shipments s join public.cargo_items c on c.shipment_id = s.id
     where s.assignment_id = p_assignment
    union all
    select jsonb_build_object('k', s.reference || k.id::text, 'n', k.container_no, 't', k.container_type, 's', k.seal_no)
      from public.shipments s join public.containers k on k.shipment_id = s.id
     where s.assignment_id = p_assignment
  ) t
$$;

-- Notify the assigned driver when cargo changes after they acknowledged it.
create or replace function app.cargo_changed_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_driver uuid; v_ship public.shipments%rowtype;
begin
  select * into v_ship from public.shipments where id = coalesce(new.shipment_id, old.shipment_id);
  if v_ship.assignment_id is not null then
    select p.id into v_driver from public.assignments a join public.drivers d on d.id = a.driver_id join public.profiles p on p.id = d.profile_id
     where a.id = v_ship.assignment_id;
    perform app.notify_user(v_driver, 'cargo_changed', 'Cargo details updated',
      format('Cargo for %s was changed by dispatch. Please re-check your manifest.', v_ship.reference), '/driver/cargo', 'warning');
  end if;
  return null;
end $$;
create trigger cargo_notify after update or delete on public.cargo_items for each row execute function app.cargo_changed_notify();
