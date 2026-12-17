-- ============================================================================
-- 0008 Row Level Security, directory views, driver data RPC, public RPCs,
-- dashboard & report functions, expiry reminders, Storage policies, Realtime
-- ============================================================================
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Helper predicates used by policies
-- ---------------------------------------------------------------------------
create or replace function app.driver_has_assignment(p_assignment uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.assignments a where a.id = p_assignment and a.driver_id = app.current_driver_id())
$$;
create or replace function app.driver_has_shipment(p_shipment uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shipments s join public.assignments a on a.id = s.assignment_id
                  where s.id = p_shipment and a.driver_id = app.current_driver_id())
$$;
create or replace function app.driver_has_route(p_route uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.assignments a where a.route_id = p_route and a.driver_id = app.current_driver_id())
$$;
create or replace function app.driver_has_vehicle(p_vehicle uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.assignments a where a.vehicle_id = p_vehicle and a.driver_id = app.current_driver_id()
                    and a.status in ('planned', 'confirmed', 'active'))
      or exists (select 1 from public.vehicles v where v.id = p_vehicle and v.default_driver_id = app.current_driver_id())
$$;

-- Enable RLS everywhere ------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'staff_invitations', 'system_settings', 'audit_logs', 'notifications', 'licence_categories', 'drivers', 'vehicles',
    'vehicle_hire_agreements', 'vehicle_documents', 'vehicle_maintenance', 'customers', 'quote_requests', 'routes', 'route_stops',
    'assignments', 'shipments', 'shipment_secrets', 'shipment_status_history', 'containers', 'cargo_items', 'shipment_stops', 'trips',
    'trip_events', 'gps_locations', 'cargo_acknowledgements', 'shifts', 'shift_schedules', 'attendance', 'attendance_corrections',
    'invoice_approval_rules', 'invoices', 'invoice_items', 'payments', 'documents', 'document_versions', 'document_signatures',
    'dispatch_notes', 'delivery_notes', 'expenses', 'incidents', 'reference_counters']
  loop execute format('alter table public.%I enable row level security', t); end loop;
end $$;

-- profiles ---------------------------------------------------------------
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or app.is_staff());
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy profiles_update_admin on public.profiles for update to authenticated
  using (app.is_admin()) with check (app.is_admin());

-- reference data ---------------------------------------------------------
create policy licence_cat_select on public.licence_categories for select to authenticated using (true);
create policy settings_select on public.system_settings for select to authenticated using (app.is_staff() or app.has_role('driver'));
create policy settings_write on public.system_settings for update to authenticated using (app.has_role('super_admin')) with check (app.has_role('super_admin'));
create policy rules_select on public.invoice_approval_rules for select to authenticated using (app.is_staff());
create policy rules_write on public.invoice_approval_rules for all to authenticated using (app.can_finance()) with check (app.can_finance());
create policy audit_select on public.audit_logs for select to authenticated using (app.is_admin());
create policy notifications_own on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notifications_update_own on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- drivers ----------------------------------------------------------------
create policy drivers_select on public.drivers for select to authenticated
  using (app.is_staff() or profile_id = auth.uid());
create policy drivers_write_admin on public.drivers for all to authenticated using (app.is_admin()) with check (app.is_admin());
create policy drivers_update_self on public.drivers for update to authenticated using (profile_id = auth.uid()) with check (profile_id = auth.uid());

-- vehicles ---------------------------------------------------------------
create policy vehicles_select on public.vehicles for select to authenticated
  using (app.is_staff() or app.driver_has_vehicle(id));
create policy vehicles_update_admin on public.vehicles for update to authenticated using (app.is_admin()) with check (app.is_admin());
create policy vehicles_delete_admin on public.vehicles for delete to authenticated using (app.is_admin());
-- (inserts go through register_vehicle so hired vehicles always carry supplier details)
create policy hire_select on public.vehicle_hire_agreements for select to authenticated using (app.has_role('super_admin', 'operations_manager', 'finance_officer'));
create policy hire_write on public.vehicle_hire_agreements for all to authenticated using (app.is_admin()) with check (app.is_admin());
create policy vdocs_select on public.vehicle_documents for select to authenticated using (app.is_staff());
create policy vdocs_write on public.vehicle_documents for all to authenticated using (app.is_admin()) with check (app.is_admin());
create policy maint_select on public.vehicle_maintenance for select to authenticated using (app.is_staff());
create policy maint_write on public.vehicle_maintenance for all to authenticated using (app.is_admin()) with check (app.is_admin());

-- customers / quotes -----------------------------------------------------
create policy customers_select on public.customers for select to authenticated using (app.is_staff() or profile_id = auth.uid());
create policy customers_insert on public.customers for insert to authenticated with check (app.can_dispatch() or app.can_finance());
create policy customers_update on public.customers for update to authenticated using (app.can_dispatch() or app.can_finance()) with check (app.can_dispatch() or app.can_finance());
create policy quotes_select on public.quote_requests for select to authenticated using (app.can_dispatch());
create policy quotes_update on public.quote_requests for update to authenticated using (app.can_dispatch()) with check (app.can_dispatch());

-- routes -----------------------------------------------------------------
create policy routes_select on public.routes for select to authenticated using (app.is_staff() or app.driver_has_route(id));
create policy routes_write on public.routes for all to authenticated using (app.can_dispatch()) with check (app.can_dispatch());
create policy route_stops_select on public.route_stops for select to authenticated using (app.is_staff() or app.driver_has_route(route_id));
create policy route_stops_write on public.route_stops for all to authenticated using (app.can_dispatch()) with check (app.can_dispatch());

-- assignments / trips (read-only for clients; writes are RPC-only) --------
create policy assignments_select on public.assignments for select to authenticated using (app.is_staff() or driver_id = app.current_driver_id());
create policy trips_select on public.trips for select to authenticated using (app.is_staff() or driver_id = app.current_driver_id());
create policy trip_events_select on public.trip_events for select to authenticated using (app.is_staff() or driver_id = app.current_driver_id());
create policy gps_select on public.gps_locations for select to authenticated using (app.can_dispatch());
create policy cargo_ack_select on public.cargo_acknowledgements for select to authenticated using (app.is_staff() or driver_id = app.current_driver_id());

-- shipments & cargo ------------------------------------------------------
create policy shipments_select on public.shipments for select to authenticated using (app.is_staff() or app.driver_has_shipment(id));
create policy shipments_insert on public.shipments for insert to authenticated with check (app.can_dispatch());
create policy shipments_update on public.shipments for update to authenticated using (app.can_dispatch()) with check (app.can_dispatch());
create policy secrets_select on public.shipment_secrets for select to authenticated using (app.can_dispatch());
create policy history_select on public.shipment_status_history for select to authenticated using (app.is_staff() or app.driver_has_shipment(shipment_id));
create policy cargo_select on public.cargo_items for select to authenticated using (app.is_staff() or app.driver_has_shipment(shipment_id));
create policy cargo_write on public.cargo_items for all to authenticated using (app.can_dispatch()) with check (app.can_dispatch());
create policy containers_select on public.containers for select to authenticated using (app.is_staff() or app.driver_has_shipment(shipment_id));
create policy containers_write on public.containers for all to authenticated using (app.can_dispatch()) with check (app.can_dispatch());
create policy sstops_select on public.shipment_stops for select to authenticated using (app.is_staff() or app.driver_has_shipment(shipment_id));
create policy sstops_write on public.shipment_stops for all to authenticated using (app.can_dispatch()) with check (app.can_dispatch());

-- attendance -------------------------------------------------------------
create policy shifts_select on public.shifts for select to authenticated using (app.is_staff() or app.current_driver_id() is not null);
create policy shifts_write on public.shifts for all to authenticated using (app.can_dispatch()) with check (app.can_dispatch());
create policy schedules_select on public.shift_schedules for select to authenticated using (app.is_staff() or driver_id = app.current_driver_id());
create policy schedules_write on public.shift_schedules for all to authenticated using (app.can_dispatch()) with check (app.can_dispatch());
create policy attendance_select on public.attendance for select to authenticated using (app.is_staff() or driver_id = app.current_driver_id());
create policy att_corr_select on public.attendance_corrections for select to authenticated using (app.can_dispatch());

-- documents ----------------------------------------------------------------
create policy documents_select on public.documents for select to authenticated using (
  (app.can_dispatch() and doc_type not in ('invoice'))
  or (app.can_view_finance() and doc_type in ('invoice', 'quotation', 'proof_of_delivery', 'delivery_note', 'expense_receipt'))
  or (assigned_driver_id is not null and assigned_driver_id = app.current_driver_id() and doc_type not in ('invoice', 'quotation')));
create policy doc_versions_select on public.document_versions for select to authenticated using (exists (select 1 from public.documents d where d.id = document_id));
create policy doc_sigs_select on public.document_signatures for select to authenticated using (exists (select 1 from public.documents d where d.id = document_id));
create policy dispatch_notes_select on public.dispatch_notes for select to authenticated using (exists (select 1 from public.documents d where d.id = document_id));
create policy delivery_notes_select on public.delivery_notes for select to authenticated using (exists (select 1 from public.documents d where d.id = document_id));

-- finance --------------------------------------------------------------------
create policy invoices_select on public.invoices for select to authenticated using (app.can_view_finance());
create policy invoices_insert on public.invoices for insert to authenticated with check (app.can_finance());
create policy invoices_update on public.invoices for update to authenticated using (app.can_finance()) with check (app.can_finance());
create policy invoice_items_select on public.invoice_items for select to authenticated using (app.can_view_finance());
create policy invoice_items_write on public.invoice_items for all to authenticated using (app.can_finance()) with check (app.can_finance());
create policy payments_select on public.payments for select to authenticated using (app.can_view_finance());

create policy expenses_select on public.expenses for select to authenticated
  using (app.can_view_finance() or app.can_dispatch() or driver_id = app.current_driver_id());
create policy expenses_insert_staff on public.expenses for insert to authenticated with check (app.can_view_finance());
create policy expenses_update_staff on public.expenses for update to authenticated using (app.can_view_finance()) with check (app.can_view_finance());

create policy incidents_select on public.incidents for select to authenticated using (app.is_staff() or driver_id = app.current_driver_id());

-- ---------------------------------------------------------------------------
-- Directory views (security_invoker => the caller's RLS applies)
-- ---------------------------------------------------------------------------
create or replace view public.driver_directory with (security_invoker = true) as
select d.*, p.full_name, p.email, p.phone, p.avatar_path, p.is_active, p.activated_at, p.invited_at,
       v.id as vehicle_id, v.registration_number as vehicle_registration, v.fleet_id as vehicle_fleet_id,
       (select a.clock_in is not null and a.clock_out is null from public.attendance a
         where a.driver_id = d.id order by a.work_date desc limit 1) as on_duty,
       (select t.id from public.trips t where t.driver_id = d.id and t.status = 'in_progress' limit 1) as active_trip_id,
       exists (select 1 from public.assignments a where a.driver_id = d.id and a.status in ('planned', 'confirmed', 'active')) as has_active_assignment,
       (d.licence_expiry is not null and d.licence_expiry < current_date) as licence_expired,
       (d.licence_expiry is not null and d.licence_expiry >= current_date and d.licence_expiry < current_date + 30) as licence_expiring
  from public.drivers d
  left join public.profiles p on p.id = d.profile_id
  left join public.vehicles v on v.default_driver_id = d.id and v.deleted_at is null
 where d.deleted_at is null;

create or replace view public.vehicle_directory with (security_invoker = true) as
select v.*, p.full_name as default_driver_name, dr.driver_code as default_driver_code,
       h.supplier_name, h.supplier_vehicle_ref, h.hire_start, h.hire_end, h.hire_charge, h.charge_period, h.agreement_ref,
       (select t.id from public.trips t where t.vehicle_id = v.id and t.status = 'in_progress' limit 1) as active_trip_id,
       (select min(m.scheduled_for) from public.vehicle_maintenance m where m.vehicle_id = v.id and m.status = 'scheduled') as next_service_date,
       (v.insurance_expiry is not null and v.insurance_expiry < current_date) as insurance_expired,
       (v.inspection_expiry is not null and v.inspection_expiry < current_date) as inspection_expired
  from public.vehicles v
  left join public.drivers dr on dr.id = v.default_driver_id
  left join public.profiles p on p.id = dr.profile_id
  left join public.vehicle_hire_agreements h on h.vehicle_id = v.id and h.status = 'active'
 where v.deleted_at is null;

create or replace view public.shipment_directory with (security_invoker = true) as
select s.*, c.name as customer_name, c.customer_code, a.reference as assignment_reference, a.driver_id, a.vehicle_id,
       p.full_name as driver_name, v.registration_number as vehicle_registration, a.scheduled_start, a.scheduled_end,
       (s.est_arrival is not null and s.est_arrival < now() and s.status in ('pending', 'assigned', 'ready_for_dispatch', 'dispatched', 'in_transit', 'delayed')) as overdue
  from public.shipments s
  join public.customers c on c.id = s.customer_id
  left join public.assignments a on a.id = s.assignment_id
  left join public.drivers d on d.id = a.driver_id
  left join public.profiles p on p.id = d.profile_id
  left join public.vehicles v on v.id = a.vehicle_id
 where s.deleted_at is null;

-- Live fleet: one row per in-progress trip with last known position (staff only)
create or replace view public.live_fleet with (security_invoker = true) as
select t.id as trip_id, t.reference as trip_reference, t.status, t.started_at, t.tracking_mode, t.last_lat, t.last_lng, t.last_accuracy_m, t.last_ping_at,
       a.id as assignment_id, a.reference as assignment_reference, a.scheduled_end, a.route_id,
       p.full_name as driver_name, d.driver_code, v.id as vehicle_id, v.registration_number, v.make, v.model,
       r.name as route_name, r.geometry as route_geometry, r.origin_lat, r.origin_lng, r.dest_lat, r.dest_lng, r.destination_name,
       (select jsonb_agg(jsonb_build_object('id', s.id, 'reference', s.reference, 'status', s.status, 'destination', s.destination_name,
                 'dest_lat', s.dest_lat, 'dest_lng', s.dest_lng, 'est_arrival', s.est_arrival)) from public.shipments s where s.assignment_id = a.id) as shipments
  from public.trips t
  join public.assignments a on a.id = t.assignment_id
  join public.drivers d on d.id = t.driver_id
  join public.profiles p on p.id = d.profile_id
  join public.vehicles v on v.id = t.vehicle_id
  left join public.routes r on r.id = a.route_id
 where t.status = 'in_progress' and app.is_staff();

-- ---------------------------------------------------------------------------
-- Driver data bundle (one call; also the offline cache payload)
-- ---------------------------------------------------------------------------
create or replace function public.driver_bundle() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_driver uuid := app.current_driver_id();
begin
  if v_driver is null then raise exception 'Only drivers can load this' using errcode = '42501'; end if;
  return jsonb_build_object(
    'fetched_at', now(),
    'driver', (select to_jsonb(x) from (select d.id, d.driver_code, p.full_name, p.email, p.phone, p.avatar_path, d.licence_number, d.licence_category,
                 d.licence_expiry, d.years_experience, d.address, d.emergency_contact_name, d.emergency_contact_phone, d.employment_status, d.date_joined
               from public.drivers d join public.profiles p on p.id = d.profile_id where d.id = v_driver) x),
    'attendance', (select to_jsonb(a) from public.attendance a where a.driver_id = v_driver and a.work_date = (now() at time zone app.ops_tz())::date),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'reference', a.reference, 'status', a.status, 'scheduled_start', a.scheduled_start, 'scheduled_end', a.scheduled_end,
        'instructions', a.delivery_instructions,
        'trip', (select jsonb_build_object('id', t.id, 'reference', t.reference, 'status', t.status, 'started_at', t.started_at, 'tracking_mode', t.tracking_mode,
                   'odometer_start', t.odometer_start) from public.trips t where t.assignment_id = a.id),
        'vehicle', (select jsonb_build_object('id', v.id, 'registration', v.registration_number, 'make', v.make, 'model', v.model,
                   'type', v.vehicle_type, 'max_payload_kg', v.max_payload_kg, 'fleet_id', v.fleet_id) from public.vehicles v where v.id = a.vehicle_id),
        'route', (select jsonb_build_object('id', r.id, 'name', r.name, 'origin_name', r.origin_name, 'origin_lat', r.origin_lat, 'origin_lng', r.origin_lng,
                   'destination_name', r.destination_name, 'dest_lat', r.dest_lat, 'dest_lng', r.dest_lng, 'distance_km', r.distance_km,
                   'est_duration_min', r.est_duration_min, 'geometry', r.geometry, 'delivery_instructions', r.delivery_instructions,
                   'stops', coalesce((select jsonb_agg(to_jsonb(rs) order by rs.sequence) from public.route_stops rs where rs.route_id = r.id), '[]'::jsonb))
                   from public.routes r where r.id = a.route_id),
        'cargo_acknowledged', (select ca.snapshot_hash = app.cargo_hash(a.id) from public.cargo_acknowledgements ca
                                where ca.assignment_id = a.id order by ca.acknowledged_at desc limit 1),
        'dispatch_confirmed', (select dn.confirmed_at is not null from public.dispatch_notes dn where dn.assignment_id = a.id),
        'shipments', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'reference', s.reference, 'status', s.status, 'customer_name', c.name, 'origin_name', s.origin_name, 'destination_name', s.destination_name,
            'destination_address', s.destination_address, 'dest_lat', s.dest_lat, 'dest_lng', s.dest_lng, 'consignee_name', s.consignee_name,
            'consignee_phone', s.consignee_phone, 'special_handling', s.special_handling, 'est_departure', s.est_departure, 'est_arrival', s.est_arrival,
            'total_weight_kg', s.total_weight_kg, 'total_packages', s.total_packages, 'container_count', s.container_count,
            'cargo', coalesce((select jsonb_agg(to_jsonb(ci) - 'created_at' - 'updated_at' order by ci.created_at) from public.cargo_items ci where ci.shipment_id = s.id), '[]'::jsonb),
            'containers', coalesce((select jsonb_agg(to_jsonb(k) - 'created_at' - 'updated_at' order by k.container_no) from public.containers k where k.shipment_id = s.id), '[]'::jsonb),
            'delivery', (select jsonb_build_object('document_id', dn.document_id, 'submitted_at', dn.submitted_at, 'outcome', dn.outcome,
                           'document_status', d.status, 'review_note', d.review_note)
                         from public.delivery_notes dn join public.documents d on d.id = dn.document_id where dn.shipment_id = s.id)
          ) order by s.reference)
          from public.shipments s join public.customers c on c.id = s.customer_id where s.assignment_id = a.id), '[]'::jsonb))
        order by a.scheduled_start)
      from public.assignments a where a.driver_id = v_driver and a.status in ('planned', 'confirmed', 'active')
         or (a.driver_id = v_driver and a.status = 'completed' and a.scheduled_end > now() - interval '7 days')), '[]'::jsonb),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'reference', d.reference, 'doc_type', d.doc_type, 'title', d.title, 'status', d.status,
        'current_version', d.current_version, 'requires_driver_signature', d.requires_driver_signature, 'review_note', d.review_note,
        'issued_at', d.issued_at, 'shipment_id', d.shipment_id, 'assignment_id', d.assignment_id, 'content', d.content) order by d.created_at desc)
        from public.documents d where d.assigned_driver_id = v_driver and d.doc_type not in ('invoice', 'quotation') and d.status <> 'void'
          and d.created_at > now() - interval '60 days'), '[]'::jsonb),
    'settings', jsonb_build_object('gps_interval_seconds', coalesce(app.setting('operations', 'gps_interval_seconds')::int, 30),
                                   'gps_min_distance_m', coalesce(app.setting('operations', 'gps_min_distance_m')::int, 25))
  );
end $$;

-- ---------------------------------------------------------------------------
-- Public website RPCs (anon). Return only customer-safe data.
-- ---------------------------------------------------------------------------
create table public.public_request_log (
  id bigint generated always as identity primary key,
  kind text not null,
  key text not null,
  ok boolean not null,
  created_at timestamptz not null default now()
);
create index public_request_log_idx on public.public_request_log (kind, key, created_at desc);
alter table public.public_request_log enable row level security;

create or replace function app.caller_key() returns text
language sql stable as $$
  select coalesce(nullif(split_part(coalesce(current_setting('request.headers', true)::jsonb ->> 'x-forwarded-for', ''), ',', 1), ''), 'unknown')
$$;

create or replace function public.public_track_shipment(p_reference text, p_code text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ref text := upper(regexp_replace(coalesce(p_reference, ''), '\s+', '', 'g'));
  s public.shipments%rowtype; v_key text := app.caller_key(); v_fails int; v_req boolean; v_code text; v_milestones jsonb; v_label text;
begin
  select count(*) into v_fails from public.public_request_log where kind = 'track' and key = v_key and not ok and created_at > now() - interval '10 minutes';
  if v_fails >= 20 then raise exception 'Too many lookups. Please wait a few minutes and try again.' using errcode = '54000'; end if;
  if v_ref !~ '^ARF-SHP-\d{4}-\d{4,}$' then
    insert into public.public_request_log (kind, key, ok) values ('track', v_key, false);
    return jsonb_build_object('found', false, 'reason', 'invalid_format');
  end if;
  select * into s from public.shipments where reference = v_ref and deleted_at is null;
  if not found then
    insert into public.public_request_log (kind, key, ok) values ('track', v_key, false);
    return jsonb_build_object('found', false, 'reason', 'not_found');
  end if;
  v_req := coalesce((select (value ->> 'require_code')::boolean from public.system_settings where key = 'public_tracking'), false);
  if v_req then
    select tracking_code into v_code from public.shipment_secrets where shipment_id = s.id;
    if p_code is null or btrim(p_code) = '' then return jsonb_build_object('found', false, 'reason', 'code_required'); end if;
    if upper(btrim(p_code)) <> v_code then
      insert into public.public_request_log (kind, key, ok) values ('track', v_key, false);
      return jsonb_build_object('found', false, 'reason', 'not_found');
    end if;
  end if;
  insert into public.public_request_log (kind, key, ok) values ('track', v_key, true);

  -- Customer-facing milestones: derived from history, with internal states mapped to neutral labels.
  select coalesce(jsonb_agg(jsonb_build_object('label', m.label, 'detail', m.detail, 'at', m.at, 'state', 'done') order by m.at), '[]'::jsonb) into v_milestones
  from (
    select distinct on (label) label, detail, at from (
      select case to_status when 'pending' then 'Shipment received' when 'assigned' then 'Being prepared' when 'ready_for_dispatch' then 'Being prepared'
                  when 'dispatched' then 'Dispatched' when 'in_transit' then 'In transit' when 'delayed' then 'Delayed'
                  when 'arrived' then 'Arrived at destination' when 'delivered' then 'Delivered' when 'partially_delivered' then 'Partially delivered'
                  when 'completed' then 'Delivered' when 'failed_delivery' then 'Delivery attempt unsuccessful' when 'cancelled' then 'Cancelled'
                  when 'on_hold' then 'On hold' end as label,
             case to_status when 'pending' then 'We have your shipment on record' when 'assigned' then 'Resources are being arranged'
                  when 'ready_for_dispatch' then 'Ready to leave the depot' when 'dispatched' then 'Left the origin' when 'in_transit' then 'On the road to the destination'
                  when 'delayed' then 'Your delivery is taking longer than expected' when 'arrived' then 'Your shipment has reached the destination'
                  when 'delivered' then 'Delivery confirmed' when 'partially_delivered' then 'Part of the consignment was delivered'
                  when 'failed_delivery' then 'We will contact you to rearrange' end as detail,
             created_at as at
        from public.shipment_status_history where shipment_id = s.id and not is_correction
    ) h where label is not null order by label, at desc
  ) m;

  return jsonb_build_object(
    'found', true, 'reference', s.reference, 'origin', s.origin_name, 'destination', s.destination_name,
    'status', case s.status when 'pending' then 'Shipment received' when 'assigned' then 'Being prepared' when 'ready_for_dispatch' then 'Being prepared'
        when 'dispatched' then 'Dispatched' when 'in_transit' then 'In transit' when 'delayed' then 'Delayed' when 'arrived' then 'Arrived at destination'
        when 'delivered' then 'Delivered' when 'completed' then 'Delivered' when 'partially_delivered' then 'Partially delivered'
        when 'failed_delivery' then 'Delivery attempt unsuccessful' when 'cancelled' then 'Cancelled' when 'on_hold' then 'On hold' end,
    'status_code', case when s.status in ('assigned', 'ready_for_dispatch') then 'preparing' when s.status = 'completed' then 'delivered' else s.status end,
    'estimated_arrival', s.est_arrival, 'delivered_at', case when s.status in ('delivered', 'completed', 'partially_delivered') then s.actual_arrival end,
    'public_note', s.public_note, 'updated_at', s.updated_at, 'milestones', v_milestones);
end $$;

create or replace function public.submit_quote_request(
  p_name text, p_business text, p_email text, p_phone text, p_origin text, p_destination text, p_service text,
  p_date date, p_cargo text, p_requirements text, p_website text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_key text := app.caller_key(); v_recent int; v_ref text; v_id uuid;
begin
  if nullif(p_website, '') is not null then  -- honeypot: silently accept, store nothing
    return jsonb_build_object('ok', true, 'reference', 'ARF-REQ-0000-0000');
  end if;
  select count(*) into v_recent from public.public_request_log where kind = 'quote' and key = v_key and created_at > now() - interval '1 hour';
  if v_recent >= 5 then raise exception 'Too many requests from your connection. Please try again later or call us.' using errcode = '54000'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 or length(p_name) > 100 or p_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 200
     or length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) not between 7 and 15
     or length(btrim(coalesce(p_origin, ''))) < 2 or length(btrim(coalesce(p_destination, ''))) < 2
     or length(btrim(coalesce(p_cargo, ''))) < 5 or length(p_cargo) > 600 or length(coalesce(p_requirements, '')) > 1000
     or length(coalesce(p_business, '')) > 120 or length(p_origin) > 120 or length(p_destination) > 120
     or p_service not in ('Freight Transportation', 'Last-Mile Delivery', 'Warehousing and Distribution', 'Cargo Coordination', 'Other')
     or (p_date is not null and p_date < current_date - 1) then
    raise exception 'Some details are invalid. Please check the form and try again.' using errcode = '22023';
  end if;
  insert into public.quote_requests (name, business, email, phone, origin, destination, service, preferred_date, cargo, requirements)
  values (btrim(p_name), nullif(btrim(coalesce(p_business, '')), ''), btrim(p_email), btrim(p_phone), btrim(p_origin), btrim(p_destination), p_service,
          p_date, btrim(p_cargo), nullif(btrim(coalesce(p_requirements, '')), ''))
  returning id, reference into v_id, v_ref;
  insert into public.public_request_log (kind, key, ok) values ('quote', v_key, true);
  perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'quote_request', 'New quote request ' || v_ref,
    btrim(p_name) || ' · ' || btrim(p_origin) || ' → ' || btrim(p_destination), '/admin/shipments?tab=quotes', 'info', jsonb_build_object('quote_id', v_id));
  return jsonb_build_object('ok', true, 'reference', v_ref);
end $$;

-- ---------------------------------------------------------------------------
-- Dashboard & reports (all numbers computed from records)
-- ---------------------------------------------------------------------------
create or replace function public.admin_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := (now() at time zone app.ops_tz())::date; v_out jsonb;
begin
  if not app.is_staff() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select jsonb_build_object(
    'shipments', jsonb_build_object(
      'total', (select count(*) from shipments where deleted_at is null),
      'active', (select count(*) from shipments where deleted_at is null and status in ('assigned', 'ready_for_dispatch', 'dispatched', 'in_transit', 'arrived', 'delayed')),
      'completed', (select count(*) from shipments where deleted_at is null and status in ('delivered', 'completed', 'partially_delivered')),
      'pending_dispatch', (select count(*) from shipments where deleted_at is null and status in ('pending', 'assigned', 'ready_for_dispatch')),
      'delayed', (select count(*) from shipments where deleted_at is null and (status = 'delayed' or (est_arrival < now() and status in ('dispatched', 'in_transit')))),
      'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from shipments where deleted_at is null group by status) x), '{}')),
    'drivers', jsonb_build_object(
      'total', (select count(*) from drivers where deleted_at is null and employment_status = 'active'),
      'on_duty', (select count(*) from attendance where work_date = v_today and clock_in is not null and clock_out is null),
      'active', (select count(distinct driver_id) from trips where status = 'in_progress'),
      'available', (select count(*) from drivers d where d.deleted_at is null and d.employment_status = 'active'
                      and not exists (select 1 from assignments a where a.driver_id = d.id and a.status in ('active') )
                      and (d.licence_expiry is null or d.licence_expiry >= current_date)),
      'licence_expired', (select count(*) from drivers where deleted_at is null and employment_status = 'active' and licence_expiry < current_date)),
    'vehicles', jsonb_build_object(
      'total', (select count(*) from vehicles where deleted_at is null),
      'in_operation', (select count(*) from vehicles where deleted_at is null and availability_status = 'in_use'),
      'available', (select count(*) from vehicles where deleted_at is null and availability_status = 'available'),
      'maintenance', (select count(*) from vehicles where deleted_at is null and availability_status in ('maintenance', 'unavailable')),
      'owned', (select count(*) from vehicles where deleted_at is null and ownership_type = 'owned'),
      'hired', (select count(*) from vehicles where deleted_at is null and ownership_type = 'hired'),
      'utilisation_pct', (select case when count(*) = 0 then null else round(100.0 * count(*) filter (where availability_status = 'in_use') / nullif(count(*) filter (where availability_status <> 'unavailable'), 0), 1) end
                            from vehicles where deleted_at is null),
      'compliance_alerts', (select count(*) from vehicles where deleted_at is null and (insurance_expiry < current_date + 30 or inspection_expiry < current_date + 30))),
    'finance', case when app.can_view_finance() then jsonb_build_object(
      'outstanding_count', (select count(*) from invoices where status in ('issued', 'partially_paid')),
      'outstanding_amount', (select coalesce(sum(total - amount_paid), 0) from invoices where status in ('issued', 'partially_paid')),
      'overdue_amount', (select coalesce(sum(total - amount_paid), 0) from invoices where status in ('issued', 'partially_paid') and due_date < current_date),
      'pending_approval', (select count(*) from invoices where status = 'pending_approval'),
      'revenue_month', (select coalesce(sum(total), 0) from invoices where status in ('issued', 'partially_paid', 'paid') and date_trunc('month', issue_date) = date_trunc('month', current_date)),
      'collected_month', (select coalesce(sum(amount), 0) from payments where date_trunc('month', paid_on) = date_trunc('month', current_date)),
      'currency', coalesce(app.setting('finance', 'currency'), 'GBP')) end,
    'attendance_today', jsonb_build_object(
      'scheduled', (select count(*) from shift_schedules where work_date = v_today),
      'present', (select count(*) from attendance where work_date = v_today and status = 'present'),
      'late', (select count(*) from attendance where work_date = v_today and status = 'late'),
      'absent', (select count(*) from attendance where work_date = v_today and status = 'absent'),
      'leave', (select count(*) from attendance where work_date = v_today and status = 'approved_leave')),
    'open_incidents', (select count(*) from incidents where status <> 'resolved'),
    'pending_documents', (select count(*) from documents where status = 'submitted'),
    'pending_expenses', (select count(*) from expenses where status = 'submitted'),
    'new_quotes', (select count(*) from quote_requests where status = 'new'),
    'upcoming', coalesce((select jsonb_agg(x) from (select id, reference, destination_name, est_arrival, status, customer_name, driver_name
                    from shipment_directory where est_arrival >= now() and status not in ('delivered', 'completed', 'cancelled', 'partially_delivered')
                    order by est_arrival limit 6) x), '[]'),
    'activity', coalesce((select jsonb_agg(x) from (select h.created_at, h.to_status, h.note, s.reference, s.id as shipment_id from shipment_status_history h
                    join shipments s on s.id = h.shipment_id order by h.created_at desc limit 10) x), '[]')
  ) into v_out;
  return v_out;
end $$;

create or replace function public.delivery_performance_series(p_from date, p_to date) returns table (day date, delivered bigint, on_time bigint, late bigint)
language sql stable security definer set search_path = public as $$
  select g.day::date, count(s.id), count(s.id) filter (where s.actual_arrival <= s.est_arrival + make_interval(mins => coalesce(app.setting('operations', 'on_time_grace_minutes')::int, 30))),
         count(s.id) filter (where s.actual_arrival > s.est_arrival + make_interval(mins => coalesce(app.setting('operations', 'on_time_grace_minutes')::int, 30)))
    from generate_series(p_from, p_to, interval '1 day') g(day)
    left join public.shipments s on (s.actual_arrival at time zone app.ops_tz())::date = g.day::date and s.status in ('delivered', 'completed', 'partially_delivered') and s.deleted_at is null
   where app.is_staff()
   group by g.day order by g.day
$$;

-- Driver performance. Measurable facts only; delays with a documented EXTERNAL cause are not counted against the driver.
create or replace function public.driver_performance(p_from date, p_to date) returns table (
  driver_id uuid, driver_name text, driver_code text, deliveries bigint, successful bigint, on_time bigint, late bigint, late_excused bigint,
  on_time_pct numeric, on_time_adjusted_pct numeric, success_pct numeric, assignments_completed bigint, delayed_shipments bigint, incidents bigint,
  attendance_days bigint, attendance_late bigint, attendance_absent bigint, attendance_pct numeric, rankable boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_grace int := coalesce(app.setting('operations', 'on_time_grace_minutes')::int, 30); v_min int := coalesce(app.setting('operations', 'min_trips_for_ranking')::int, 3);
begin
  if not app.is_staff() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return query
  with ship as (
    select a.driver_id, s.id, s.status, s.actual_arrival, s.est_arrival,
           (s.actual_arrival > s.est_arrival + make_interval(mins => v_grace)) as is_late,
           exists (select 1 from trip_events e join trips t on t.id = e.trip_id
                    where t.assignment_id = a.id and e.event_type in ('delay', 'road_closure', 'breakdown', 'accident', 'unexpected_stop')
                      and coalesce(e.cause, 'other') <> 'driver') as external_cause
      from shipments s join assignments a on a.id = s.assignment_id
     where s.deleted_at is null and (s.actual_arrival at time zone app.ops_tz())::date between p_from and p_to
       and s.status in ('delivered', 'completed', 'partially_delivered', 'failed_delivery')),
  perf as (
    select driver_id, count(*) deliveries, count(*) filter (where status in ('delivered', 'completed')) successful,
           count(*) filter (where not coalesce(is_late, false) and status <> 'failed_delivery') on_time,
           count(*) filter (where coalesce(is_late, false)) late,
           count(*) filter (where coalesce(is_late, false) and external_cause) late_excused
      from ship group by driver_id),
  att as (
    select driver_id, count(*) filter (where status in ('present', 'late')) days, count(*) filter (where status = 'late') lates,
           count(*) filter (where status = 'absent') absents, count(*) filter (where status <> 'approved_leave') scheduled
      from attendance where work_date between p_from and p_to group by driver_id)
  select d.id, p.full_name, d.driver_code, coalesce(pf.deliveries, 0), coalesce(pf.successful, 0), coalesce(pf.on_time, 0), coalesce(pf.late, 0), coalesce(pf.late_excused, 0),
         case when coalesce(pf.deliveries, 0) = 0 then null else round(100.0 * pf.on_time / pf.deliveries, 1) end,
         case when coalesce(pf.deliveries, 0) = 0 then null else round(100.0 * (pf.on_time + pf.late_excused) / pf.deliveries, 1) end,
         case when coalesce(pf.deliveries, 0) = 0 then null else round(100.0 * pf.successful / pf.deliveries, 1) end,
         (select count(*) from assignments a where a.driver_id = d.id and a.status = 'completed' and (a.scheduled_end at time zone app.ops_tz())::date between p_from and p_to),
         (select count(*) from ship sh where sh.driver_id = d.id and sh.is_late),
         (select count(*) from incidents i where i.driver_id = d.id and i.occurred_at::date between p_from and p_to),
         coalesce(at.days, 0), coalesce(at.lates, 0), coalesce(at.absents, 0),
         case when coalesce(at.scheduled, 0) = 0 then null else round(100.0 * at.days / at.scheduled, 1) end,
         coalesce(pf.deliveries, 0) >= v_min
    from drivers d join profiles p on p.id = d.profile_id
    left join perf pf on pf.driver_id = d.id left join att at on at.driver_id = d.id
   where d.deleted_at is null;
end $$;

create or replace function public.vehicle_utilisation(p_from date, p_to date) returns table (
  vehicle_id uuid, registration_number text, fleet_id text, ownership_type text, trips bigint, days_used bigint, km_driven numeric,
  utilisation_pct numeric, fuel_cost numeric, maintenance_cost numeric, other_expense_cost numeric)
language sql stable security definer set search_path = public as $$
  select v.id, v.registration_number, v.fleet_id, v.ownership_type,
         (select count(*) from trips t where t.vehicle_id = v.id and t.status = 'completed' and t.ended_at::date between p_from and p_to),
         (select count(distinct t.started_at::date) from trips t where t.vehicle_id = v.id and t.started_at::date between p_from and p_to),
         (select coalesce(sum(t.odometer_end - t.odometer_start), 0) from trips t where t.vehicle_id = v.id and t.status = 'completed' and t.ended_at::date between p_from and p_to),
         round(100.0 * (select count(distinct t.started_at::date) from trips t where t.vehicle_id = v.id and t.started_at::date between p_from and p_to) / greatest(1, p_to - p_from + 1), 1),
         (select coalesce(sum(e.amount), 0) from expenses e where e.vehicle_id = v.id and e.category = 'fuel' and e.status <> 'rejected' and e.expense_date between p_from and p_to),
         (select coalesce(sum(m.cost), 0) from vehicle_maintenance m where m.vehicle_id = v.id and m.status = 'completed' and m.performed_on between p_from and p_to),
         (select coalesce(sum(e.amount), 0) from expenses e where e.vehicle_id = v.id and e.category <> 'fuel' and e.status <> 'rejected' and e.expense_date between p_from and p_to)
    from vehicles v where v.deleted_at is null and app.is_staff()
$$;

-- ---------------------------------------------------------------------------
-- Expiry reminders (schedule with pg_cron — see README)
-- ---------------------------------------------------------------------------
create or replace function public.generate_expiry_notifications() returns int
language plpgsql security definer set search_path = public as $$
declare r record; v_n int := 0; v_days int := coalesce(app.setting('operations', 'expiry_warning_days')::int, 30);
begin
  if not app.is_trusted() and not app.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  for r in
    select 'licence' as kind, d.id::text as ref, p.full_name || ' — driving licence' as label, d.licence_expiry as expires, '/admin/drivers' as link
      from drivers d join profiles p on p.id = d.profile_id where d.deleted_at is null and d.employment_status = 'active' and d.licence_expiry < current_date + v_days
    union all select 'insurance', v.id::text, v.registration_number || ' — insurance', v.insurance_expiry, '/admin/vehicles'
      from vehicles v where v.deleted_at is null and v.insurance_expiry < current_date + v_days
    union all select 'inspection', v.id::text, v.registration_number || ' — inspection', v.inspection_expiry, '/admin/vehicles'
      from vehicles v where v.deleted_at is null and v.inspection_expiry < current_date + v_days
    union all select 'hire', v.id::text, v.registration_number || ' — hire agreement', h.hire_end, '/admin/vehicles'
      from vehicle_hire_agreements h join vehicles v on v.id = h.vehicle_id where h.status = 'active' and h.hire_end < current_date + v_days
    union all select 'service', m.vehicle_id::text || m.id::text, v.registration_number || ' — scheduled ' || m.kind, m.scheduled_for, '/admin/vehicles'
      from vehicle_maintenance m join vehicles v on v.id = m.vehicle_id where m.status = 'scheduled' and m.scheduled_for < current_date + 7
  loop
    perform app.notify_roles(array['super_admin', 'operations_manager']::public.app_role[], 'expiry_' || r.kind,
      r.label || case when r.expires < current_date then ' has EXPIRED' else ' expires soon' end,
      'Date: ' || r.expires, r.link, case when r.expires < current_date then 'critical' else 'warning' end, '{}'::jsonb,
      'expiry:' || r.kind || ':' || r.ref || ':' || r.expires);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- Realtime & Storage
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.gps_locations, public.trips, public.trip_events, public.notifications,
  public.shipments, public.documents, public.incidents, public.attendance;

insert into storage.buckets (id, name, public) values
  ('avatars', 'avatars', false), ('signatures', 'signatures', false), ('delivery-evidence', 'delivery-evidence', false),
  ('receipts', 'receipts', false), ('incident-photos', 'incident-photos', false), ('vehicle-documents', 'vehicle-documents', false),
  ('documents', 'documents', false)
on conflict (id) do nothing;

-- Driver uploads live under <auth.uid()>/…  Staff can read everything operational.
create policy storage_driver_upload on storage.objects for insert to authenticated
  with check (bucket_id in ('avatars', 'signatures', 'delivery-evidence', 'receipts', 'incident-photos')
              and (storage.foldername(name))[1] = auth.uid()::text);
create policy storage_owner_read on storage.objects for select to authenticated
  using (bucket_id in ('avatars', 'signatures', 'delivery-evidence', 'receipts', 'incident-photos') and (storage.foldername(name))[1] = auth.uid()::text);
create policy storage_staff_read on storage.objects for select to authenticated
  using (bucket_id in ('avatars', 'signatures', 'delivery-evidence', 'receipts', 'incident-photos', 'vehicle-documents', 'documents') and app.is_staff());
create policy storage_staff_write_vehicle_docs on storage.objects for all to authenticated
  using (bucket_id in ('vehicle-documents', 'avatars') and app.is_admin()) with check (bucket_id in ('vehicle-documents', 'avatars') and app.is_admin());
-- Rendered PDFs: drivers may read the PDFs of documents assigned to them (path = <document_id>/vN.pdf). Writes are service-role only.
create policy storage_driver_read_docs on storage.objects for select to authenticated
  using (bucket_id = 'documents' and exists (select 1 from public.documents d
          where d.id::text = (storage.foldername(name))[1] and d.assigned_driver_id = app.current_driver_id() and d.doc_type not in ('invoice', 'quotation')));
create policy storage_finance_read_docs on storage.objects for select to authenticated
  using (bucket_id = 'documents' and app.can_view_finance());

create or replace function public.get_dispatch_checks(p_assignment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.is_staff() then raise exception 'Not authorised' using errcode = '42501'; end if;
  return app.dispatch_checks(p_assignment);
end $$;

-- ---------------------------------------------------------------------------
-- Privileges: nothing is callable by anon except the two public RPCs
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on function public.public_track_shipment(text, text), public.submit_quote_request(text, text, text, text, text, text, text, date, text, text, text) to anon, authenticated;
grant execute on all functions in schema public to authenticated, service_role;
revoke execute on function public.public_track_shipment(text, text), public.submit_quote_request(text, text, text, text, text, text, text, date, text, text, text) from service_role;
grant execute on function public.public_track_shipment(text, text), public.submit_quote_request(text, text, text, text, text, text, text, date, text, text, text) to service_role;
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
revoke all on table public.reference_counters, public.public_request_log, public.staff_invitations from authenticated;
grant all on table public.staff_invitations to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
-- Append-only tables: strip DML from clients entirely (belt and braces on top of triggers/RLS)
revoke insert, update, delete on public.audit_logs, public.shipment_status_history, public.trip_events, public.document_versions,
  public.document_signatures, public.payments, public.attendance_corrections, public.cargo_acknowledgements, public.gps_locations,
  public.assignments, public.trips, public.dispatch_notes, public.delivery_notes, public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;
revoke insert, update, delete on public.attendance from authenticated;
revoke insert, update, delete on public.documents from authenticated;
revoke insert, update, delete on public.expenses from authenticated;
revoke insert, update, delete on public.incidents from authenticated;
revoke insert on public.vehicles from authenticated;
grant select on public.public_request_log to service_role;
