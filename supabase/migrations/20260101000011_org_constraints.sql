-- ============================================================================
-- ARCLUME Freight LMS — 0011 Org constraints (multi-tenancy, part 3 of 5)
--
--  * unique (org_id, id) on every table that is the target of a cross-link
--  * composite foreign keys (org_id, x_id) -> parent (org_id, id): a driver of
--    org A can never be linked to a run, trip, expense ... of org B, even if an
--    RPC has a bug (ADR §3)
--  * app.inherit_org(): child rows take org_id from their parent; a client
--    supplied value that disagrees with the parent is rejected
--  * org_id is immutable after insert
--  * per-organisation reference/code generation (<ORGCODE>-<PREFIX>-<YYYY>-<NNNN>)
--  * unique keys re-scoped from global to per organisation
--
-- ROLLBACK: restore the pre-migration backup (behaviour changes from here on).
-- ============================================================================
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Per-organisation reference and code generation
-- ---------------------------------------------------------------------------
create or replace function app.next_reference(p_org uuid, p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_year int := extract(year from (now() at time zone 'UTC'))::int;
  v_code text;
  v int;
begin
  select code into v_code from public.organizations where id = p_org;
  if v_code is null then raise exception 'Unknown organisation for reference generation'; end if;
  insert into public.reference_counters (org_id, prefix, year, last_value) values (p_org, p_prefix, v_year, 1)
  on conflict (org_id, prefix, year) do update set last_value = reference_counters.last_value + 1
  returning last_value into v;
  return format('%s-%s-%s-%s', v_code, p_prefix, v_year, lpad(v::text, 4, '0'));
end $$;

create or replace function app.next_code(p_org uuid, p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text; v int;
begin
  select code into v_code from public.organizations where id = p_org;
  if v_code is null then raise exception 'Unknown organisation for code generation'; end if;
  insert into public.reference_counters (org_id, prefix, year, last_value) values (p_org, p_prefix, 0, 1)
  on conflict (org_id, prefix, year) do update set last_value = reference_counters.last_value + 1
  returning last_value into v;
  return format('%s-%s-%s', v_code, p_prefix, lpad(v::text, 4, '0'));
end $$;

-- The one-argument forms had no way to know the organisation. Removing them means
-- any forgotten call site fails loudly instead of minting a wrong-org reference.
-- (Existing column defaults are dropped below; functions that called them are patched in 0013.)
revoke all on function app.next_reference(text), app.next_code(text) from public, anon, authenticated;
revoke all on function app.next_reference(uuid, text), app.next_code(uuid, text) from public, anon, authenticated;
grant execute on function app.next_reference(uuid, text), app.next_code(uuid, text) to service_role;

-- BEFORE INSERT: fill a reference/code column from the row's org.
-- Args: column, prefix, kind ('ref' = ORG-PFX-YYYY-NNNN, 'code' = ORG-PFX-NNNN)
create function app.assign_code() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if to_jsonb(new) ->> tg_argv[0] is null then
    new := jsonb_populate_record(new, jsonb_build_object(tg_argv[0],
             case tg_argv[2] when 'ref' then app.next_reference(new.org_id, tg_argv[1])
                             else app.next_code(new.org_id, tg_argv[1]) end));
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- app.inherit_org(): args are pairs  parent_table, fk_column [, parent_table, fk_column ...].
-- The org comes from the FIRST non-null parent link. If the client also sent an
-- org_id it must match. If there is no parent link at all, a supplied org_id is
-- kept (the RLS/RPC layer has already validated it); otherwise the insert fails.
-- SECURITY DEFINER so the parent can be read whatever the caller's RLS says; it
-- only ever returns an org id for comparison, never row data.
-- ---------------------------------------------------------------------------
create function app.inherit_org() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  i int; v_fk uuid; v_org uuid; v_json jsonb := to_jsonb(new);
begin
  for i in 0 .. (tg_nargs / 2 - 1) loop
    v_fk := nullif(v_json ->> tg_argv[i * 2 + 1], '')::uuid;
    if v_fk is not null then
      execute format('select org_id from public.%I where id = $1', tg_argv[i * 2]) into v_org using v_fk;
      if v_org is null then
        raise exception 'Parent % (%) not found', tg_argv[i * 2], v_fk using errcode = '23503';
      end if;
      if new.org_id is not null and new.org_id <> v_org then
        raise exception 'org_id does not match the organisation of the linked %', tg_argv[i * 2] using errcode = '23514';
      end if;
      new.org_id := v_org;
      return new;
    end if;
  end loop;
  if new.org_id is null then
    raise exception 'org_id is required on %', tg_table_name using errcode = '23502';
  end if;
  return new;
end $$;

create function app.org_id_immutable() returns trigger
language plpgsql as $$
begin
  if new.org_id is distinct from old.org_id then
    raise exception 'org_id cannot be changed (%)', tg_table_name using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- unique (org_id, id) on cross-link targets, composite FKs, triggers
-- ---------------------------------------------------------------------------
do $$
declare
  t text; r record;
  v_targets text[] := array['drivers', 'vehicles', 'routes', 'shipments', 'assignments', 'customers', 'invoices',
                            'trips', 'documents', 'shifts', 'shift_schedules', 'containers', 'quote_requests',
                            'attendance', 'document_versions', 'incidents'];
  -- (child, column, parent): extra composite FK next to the existing single-column FK
  v_links text[][] := array[
    ['vehicles', 'default_driver_id', 'drivers'],
    ['assignments', 'driver_id', 'drivers'], ['assignments', 'vehicle_id', 'vehicles'], ['assignments', 'route_id', 'routes'],
    ['shipments', 'assignment_id', 'assignments'], ['shipments', 'customer_id', 'customers'],
    ['shipments', 'quote_request_id', 'quote_requests'],
    ['quote_requests', 'converted_shipment_id', 'shipments'],
    ['route_stops', 'shipment_id', 'shipments'],
    ['trips', 'assignment_id', 'assignments'], ['trips', 'driver_id', 'drivers'], ['trips', 'vehicle_id', 'vehicles'],
    ['trip_events', 'driver_id', 'drivers'], ['trip_events', 'shipment_id', 'shipments'],
    ['gps_locations', 'driver_id', 'drivers'], ['gps_locations', 'vehicle_id', 'vehicles'],
    ['cargo_acknowledgements', 'driver_id', 'drivers'],
    ['shift_schedules', 'driver_id', 'drivers'], ['shift_schedules', 'shift_id', 'shifts'],
    ['attendance', 'driver_id', 'drivers'], ['attendance', 'schedule_id', 'shift_schedules'],
    ['invoices', 'customer_id', 'customers'], ['invoices', 'shipment_id', 'shipments'],
    ['documents', 'assigned_driver_id', 'drivers'], ['documents', 'assignment_id', 'assignments'],
    ['documents', 'customer_id', 'customers'], ['documents', 'invoice_id', 'invoices'],
    ['documents', 'shipment_id', 'shipments'], ['documents', 'trip_id', 'trips'],
    ['delivery_notes', 'trip_id', 'trips'],
    ['expenses', 'driver_id', 'drivers'], ['expenses', 'shipment_id', 'shipments'],
    ['expenses', 'trip_id', 'trips'], ['expenses', 'vehicle_id', 'vehicles'],
    ['incidents', 'driver_id', 'drivers'], ['incidents', 'shipment_id', 'shipments'],
    ['incidents', 'trip_id', 'trips'], ['incidents', 'vehicle_id', 'vehicles'],
    ['cargo_items', 'container_id', 'containers'],
    ['vehicle_maintenance', 'incident_id', 'incidents'],
    ['document_signatures', 'version_id', 'document_versions']];
  i int;
begin
  foreach t in array v_targets loop
    execute format('alter table public.%I add constraint %I unique (org_id, id)', t, t || '_org_id_id_key');
  end loop;
  for i in 1 .. array_length(v_links, 1) loop
    execute format('alter table public.%I add constraint %I foreign key (org_id, %I) references public.%I (org_id, id)',
                   v_links[i][1], v_links[i][1] || '_' || v_links[i][2] || '_org_fk', v_links[i][2], v_links[i][3]);
  end loop;

  -- org_id immutable on every tenant table.
  for r in select table_name from information_schema.columns
            where table_schema = 'public' and column_name = 'org_id'
              and table_name not in ('organization_members', 'organization_identifiers', 'organization_settings',
                                     'reference_counters', 'public_request_log')
              and table_name in (select tablename from pg_tables where schemaname = 'public') loop
    execute format('create trigger _02_org_immutable before update on public.%I for each row execute function app.org_id_immutable()', r.table_name);
  end loop;
end $$;

-- Inherit triggers: child table -> ordered list of (parent table, fk column).
create trigger _00_inherit_org before insert on public.containers for each row execute function app.inherit_org('shipments', 'shipment_id');
create trigger _00_inherit_org before insert on public.cargo_items for each row execute function app.inherit_org('shipments', 'shipment_id');
create trigger _00_inherit_org before insert on public.shipment_stops for each row execute function app.inherit_org('shipments', 'shipment_id');
create trigger _00_inherit_org before insert on public.shipment_secrets for each row execute function app.inherit_org('shipments', 'shipment_id');
create trigger _00_inherit_org before insert on public.shipment_status_history for each row execute function app.inherit_org('shipments', 'shipment_id');
create trigger _00_inherit_org before insert on public.delivery_notes for each row execute function app.inherit_org('shipments', 'shipment_id');
create trigger _00_inherit_org before insert on public.route_stops for each row execute function app.inherit_org('routes', 'route_id');
create trigger _00_inherit_org before insert on public.trips for each row execute function app.inherit_org('assignments', 'assignment_id');
create trigger _00_inherit_org before insert on public.trip_events for each row execute function app.inherit_org('trips', 'trip_id');
create trigger _00_inherit_org before insert on public.gps_locations for each row execute function app.inherit_org('trips', 'trip_id');
create trigger _00_inherit_org before insert on public.cargo_acknowledgements for each row execute function app.inherit_org('assignments', 'assignment_id');
create trigger _00_inherit_org before insert on public.dispatch_notes for each row execute function app.inherit_org('assignments', 'assignment_id');
create trigger _00_inherit_org before insert on public.documents for each row execute function app.inherit_org(
  'shipments', 'shipment_id', 'assignments', 'assignment_id', 'invoices', 'invoice_id', 'customers', 'customer_id',
  'trips', 'trip_id', 'drivers', 'assigned_driver_id');
create trigger _00_inherit_org before insert on public.document_versions for each row execute function app.inherit_org('documents', 'document_id');
create trigger _00_inherit_org before insert on public.document_signatures for each row execute function app.inherit_org('documents', 'document_id');
create trigger _00_inherit_org before insert on public.invoice_items for each row execute function app.inherit_org('invoices', 'invoice_id');
create trigger _00_inherit_org before insert on public.payments for each row execute function app.inherit_org('invoices', 'invoice_id');
create trigger _00_inherit_org before insert on public.vehicle_documents for each row execute function app.inherit_org('vehicles', 'vehicle_id');
create trigger _00_inherit_org before insert on public.vehicle_hire_agreements for each row execute function app.inherit_org('vehicles', 'vehicle_id');
create trigger _00_inherit_org before insert on public.vehicle_maintenance for each row execute function app.inherit_org('vehicles', 'vehicle_id');
create trigger _00_inherit_org before insert on public.attendance for each row execute function app.inherit_org('drivers', 'driver_id');
create trigger _00_inherit_org before insert on public.attendance_corrections for each row execute function app.inherit_org('attendance', 'attendance_id');
create trigger _00_inherit_org before insert on public.shift_schedules for each row execute function app.inherit_org('drivers', 'driver_id');
create trigger _00_inherit_org before insert on public.assignments for each row execute function app.inherit_org('drivers', 'driver_id');
create trigger _00_inherit_org before insert on public.invoices for each row execute function app.inherit_org('customers', 'customer_id');
create trigger _00_inherit_org before insert on public.shipments for each row execute function app.inherit_org(
  'customers', 'customer_id', 'assignments', 'assignment_id', 'quote_requests', 'quote_request_id');
create trigger _00_inherit_org before insert on public.expenses for each row execute function app.inherit_org(
  'drivers', 'driver_id', 'trips', 'trip_id', 'shipments', 'shipment_id', 'vehicles', 'vehicle_id');
create trigger _00_inherit_org before insert on public.incidents for each row execute function app.inherit_org(
  'drivers', 'driver_id', 'trips', 'trip_id', 'shipments', 'shipment_id', 'vehicles', 'vehicle_id');

-- ---------------------------------------------------------------------------
-- Reference / code columns: drop the (org-blind) defaults, fill by trigger.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select * from (values
    ('drivers', 'driver_code', 'DRV', 'code'), ('vehicles', 'fleet_id', 'VEH', 'code'), ('customers', 'customer_code', 'CUS', 'code'),
    ('quote_requests', 'reference', 'REQ', 'ref'), ('routes', 'reference', 'RTE', 'ref'), ('assignments', 'reference', 'ASN', 'ref'),
    ('shipments', 'reference', 'SHP', 'ref'), ('trips', 'reference', 'TRP', 'ref'), ('invoices', 'reference', 'INV', 'ref'),
    ('expenses', 'reference', 'EXP', 'ref'), ('incidents', 'reference', 'INC', 'ref')) as v(t, c, p, k) loop
    execute format('alter table public.%I alter column %I drop default', r.t, r.c);
    execute format('create trigger _01_assign_code before insert on public.%I for each row execute function app.assign_code(%L, %L, %L)', r.t, r.c, r.p, r.k);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Unique keys: global -> per organisation
-- ---------------------------------------------------------------------------
alter table public.drivers drop constraint drivers_driver_code_key;
alter table public.drivers add constraint drivers_driver_code_key unique (org_id, driver_code);
drop index public.drivers_licence_number_key;
create unique index drivers_licence_number_key on public.drivers (org_id, lower(licence_number))
  where licence_number is not null and deleted_at is null;
alter table public.customers drop constraint customers_customer_code_key;
alter table public.customers add constraint customers_customer_code_key unique (org_id, customer_code);
alter table public.customers drop constraint customers_profile_id_key;
alter table public.customers add constraint customers_profile_id_key unique (org_id, profile_id);
drop index public.vehicles_registration_key;
create unique index vehicles_registration_key on public.vehicles
  (org_id, upper(regexp_replace(registration_number, '[^A-Za-z0-9]', '', 'g'))) where deleted_at is null;
alter table public.vehicles drop constraint vehicles_asset_serial_no_key;
alter table public.vehicles add constraint vehicles_asset_serial_no_key unique (org_id, asset_serial_no);
alter table public.vehicles drop constraint vehicles_fleet_id_key;
alter table public.vehicles add constraint vehicles_fleet_id_key unique (org_id, fleet_id);
-- Left global on purpose: every *_reference key (the org code is inside the reference),
-- client idempotency UUIDs, drivers.profile_id, profiles e-mail.

-- ---------------------------------------------------------------------------
-- Invoice approval rules are per organisation: (org_id, invoice_type) is the key and the
-- three tables that point at a rule reference it with their own org_id.
-- Every function that looks a rule up is patched in 0013 to filter by org_id.
-- ---------------------------------------------------------------------------
alter table public.invoice_approval_rules drop constraint invoice_approval_rules_pkey cascade;
alter table public.invoice_approval_rules add primary key (org_id, invoice_type);
alter table public.customers add constraint customers_invoice_type_fk
  foreign key (org_id, default_invoice_type) references public.invoice_approval_rules (org_id, invoice_type);
alter table public.shipments add constraint shipments_invoice_type_fk
  foreign key (org_id, invoice_type) references public.invoice_approval_rules (org_id, invoice_type);
alter table public.invoices add constraint invoices_invoice_type_fkey
  foreign key (org_id, invoice_type) references public.invoice_approval_rules (org_id, invoice_type);
