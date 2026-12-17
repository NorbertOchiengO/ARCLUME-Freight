-- ============================================================================
-- 0006a Workflow RPCs — assignment validation, dispatch notes, documents
-- Every function below is SECURITY DEFINER and authorises the caller itself.
-- Clients cannot write these tables directly (see RLS), so these ARE the rules.
-- ============================================================================
set search_path = public, extensions;

create or replace function app.setting(p_key text, p_field text, p_default text default null) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> p_field from public.system_settings where key = p_key), p_default)
$$;

create or replace function app.driver_user(p_driver uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select profile_id from public.drivers where id = p_driver
$$;

create or replace function app.driver_name(p_driver uuid) returns text
language sql stable security definer set search_path = public as $$
  select p.full_name from public.drivers d join public.profiles p on p.id = d.profile_id where d.id = p_driver
$$;

create or replace function app.jadd(p_arr jsonb, p_code text, p_msg text) returns jsonb
language sql immutable as $$ select p_arr || jsonb_build_array(jsonb_build_object('code', p_code, 'message', p_msg)) $$;

create or replace function app.apply_shipment_status(p_ship uuid, p_to text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.status_note', coalesce(p_note, ''), true);
  update public.shipments set status = p_to where id = p_ship and status <> p_to;
  perform set_config('app.status_note', '', true);
end $$;

-- ---------------------------------------------------------------------------
-- Assignment validation: blockers stop the assignment, warnings need confirmation
-- ---------------------------------------------------------------------------
create or replace function public.check_assignment(
  p_driver uuid, p_vehicle uuid, p_start timestamptz, p_end timestamptz,
  p_shipments uuid[] default '{}', p_exclude uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  d public.drivers%rowtype;
  dp public.profiles%rowtype;
  v public.vehicles%rowtype;
  h public.vehicle_hire_agreements%rowtype;
  blockers jsonb := '[]'; warnings jsonb := '[]';
  v_warn_days int := coalesce(app.setting('operations', 'expiry_warning_days')::int, 30);
  v_tz text := app.ops_tz();
  v_day date := (p_start at time zone v_tz)::date;
  v_payload numeric := 0;
  v_dr int; v_vr int;
  r record;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_end <= p_start then
    blockers := app.jadd(blockers, 'bad_window', 'The scheduled end must be after the start');
  end if;

  select * into d from public.drivers where id = p_driver and deleted_at is null;
  select * into v from public.vehicles where id = p_vehicle and deleted_at is null;
  if d.id is null then blockers := app.jadd(blockers, 'driver_missing', 'Driver not found'); end if;
  if v.id is null then blockers := app.jadd(blockers, 'vehicle_missing', 'Vehicle not found'); end if;

  if d.id is not null then
    select * into dp from public.profiles where id = d.profile_id;
    if dp.id is null or not dp.is_active then
      blockers := app.jadd(blockers, 'driver_account', 'Driver does not have an active account');
    end if;
    if d.employment_status <> 'active' then
      blockers := app.jadd(blockers, 'driver_status', format('Driver is %s', replace(d.employment_status, '_', ' ')));
    end if;
    if d.licence_expiry is null or d.licence_category is null then
      blockers := app.jadd(blockers, 'licence_missing', 'Driver licence details are incomplete');
    elsif d.licence_expiry < p_end::date then
      blockers := app.jadd(blockers, 'licence_expired', format('Driver licence expires %s, before the assignment ends', d.licence_expiry));
    elsif d.licence_expiry < current_date + v_warn_days then
      warnings := app.jadd(warnings, 'licence_expiring', format('Driver licence expires on %s', d.licence_expiry));
    end if;

    if exists (select 1 from public.attendance where driver_id = d.id and work_date = v_day and status = 'approved_leave') then
      blockers := app.jadd(blockers, 'on_leave', 'Driver is on approved leave that day');
    end if;
    if not exists (select 1 from public.shift_schedules where driver_id = d.id and work_date = v_day) then
      warnings := app.jadd(warnings, 'no_shift', 'Driver has no shift scheduled on that day');
    end if;
    select a.reference into r from public.assignments a
     where a.driver_id = d.id and a.status in ('planned', 'confirmed', 'active') and a.id is distinct from p_exclude
       and tstzrange(a.scheduled_start, a.scheduled_end, '[)') && tstzrange(p_start, p_end, '[)') limit 1;
    if found then blockers := app.jadd(blockers, 'driver_overlap', format('Driver is already booked on %s in that window', r.reference)); end if;
  end if;

  if v.id is not null then
    if v.availability_status in ('maintenance', 'unavailable') then
      blockers := app.jadd(blockers, 'vehicle_unavailable', format('Vehicle is marked %s%s', v.availability_status, coalesce(' — ' || v.unavailable_reason, '')));
    end if;
    if v.insurance_expiry is null then
      warnings := app.jadd(warnings, 'insurance_unknown', 'No insurance expiry recorded for this vehicle');
    elsif v.insurance_expiry < p_end::date then
      blockers := app.jadd(blockers, 'insurance_expired', format('Vehicle insurance expires %s', v.insurance_expiry));
    elsif v.insurance_expiry < current_date + v_warn_days then
      warnings := app.jadd(warnings, 'insurance_expiring', format('Vehicle insurance expires on %s', v.insurance_expiry));
    end if;
    if v.inspection_expiry is null then
      warnings := app.jadd(warnings, 'inspection_unknown', 'No inspection expiry recorded for this vehicle');
    elsif v.inspection_expiry < p_end::date then
      blockers := app.jadd(blockers, 'inspection_expired', format('Vehicle inspection expires %s', v.inspection_expiry));
    elsif v.inspection_expiry < current_date + v_warn_days then
      warnings := app.jadd(warnings, 'inspection_expiring', format('Vehicle inspection expires on %s', v.inspection_expiry));
    end if;
    if v.ownership_type = 'hired' then
      select * into h from public.vehicle_hire_agreements where vehicle_id = v.id and status = 'active';
      if h.id is null then
        blockers := app.jadd(blockers, 'hire_missing', 'Hired vehicle has no active hire agreement');
      elsif h.hire_end is not null and h.hire_end < p_end::date then
        blockers := app.jadd(blockers, 'hire_expired', format('Hire agreement ends %s, before the assignment ends', h.hire_end));
      elsif h.hire_start > p_start::date then
        blockers := app.jadd(blockers, 'hire_not_started', format('Hire agreement starts %s', h.hire_start));
      end if;
    end if;
    select a.reference into r from public.assignments a
     where a.vehicle_id = v.id and a.status in ('planned', 'confirmed', 'active') and a.id is distinct from p_exclude
       and tstzrange(a.scheduled_start, a.scheduled_end, '[)') && tstzrange(p_start, p_end, '[)') limit 1;
    if found then blockers := app.jadd(blockers, 'vehicle_overlap', format('Vehicle is already booked on %s in that window', r.reference)); end if;
  end if;

  -- BUSINESS RULE 4: licence category must cover the vehicle's requirement
  if d.id is not null and v.id is not null and d.licence_category is not null then
    select rank into v_dr from public.licence_categories where code = d.licence_category;
    select rank into v_vr from public.licence_categories where code = v.required_licence_category;
    if coalesce(v_dr, 0) < coalesce(v_vr, 99) then
      blockers := app.jadd(blockers, 'licence_category',
        format('Vehicle requires licence category %s; driver holds %s', v.required_licence_category, d.licence_category));
    end if;
    if v.default_driver_id is not null and v.default_driver_id <> d.id then
      warnings := app.jadd(warnings, 'not_default_driver', 'This vehicle is normally allocated to a different driver');
    end if;
  end if;

  -- Shipments & BUSINESS RULE 3: payload capacity
  for r in select id, reference, status, assignment_id, total_weight_kg, est_arrival from public.shipments
            where id = any (p_shipments) and deleted_at is null loop
    v_payload := v_payload + r.total_weight_kg;
    if r.status not in ('pending', 'assigned') or (r.assignment_id is not null and r.assignment_id is distinct from p_exclude) then
      blockers := app.jadd(blockers, 'shipment_unavailable', format('%s is %s and cannot be (re)assigned', r.reference, replace(r.status, '_', ' ')));
    end if;
    if r.total_weight_kg = 0 then
      warnings := app.jadd(warnings, 'no_cargo', format('%s has no cargo weight recorded', r.reference));
    end if;
    if r.est_arrival is not null and r.est_arrival < p_end - interval '1 minute' and r.est_arrival < p_start then
      warnings := app.jadd(warnings, 'eta_conflict', format('%s is due before this assignment starts', r.reference));
    end if;
  end loop;
  if v.id is not null and v_payload > v.max_payload_kg then
    blockers := app.jadd(blockers, 'payload', format('Cargo weighs %s kg but the vehicle payload limit is %s kg', v_payload, v.max_payload_kg));
  elsif v.id is not null and v_payload > v.max_payload_kg * 0.95 then
    warnings := app.jadd(warnings, 'payload_near', format('Cargo is within 5%% of the payload limit (%s / %s kg)', v_payload, v.max_payload_kg));
  end if;

  return jsonb_build_object('ok', blockers = '[]'::jsonb, 'blockers', blockers, 'warnings', warnings,
                            'payload_kg', v_payload, 'max_payload_kg', v.max_payload_kg);
end $$;

-- ---------------------------------------------------------------------------
-- Document building blocks
-- ---------------------------------------------------------------------------
create or replace function app.shipment_snapshot(p_shipment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', s.id, 'reference', s.reference, 'customer', c.name, 'consignee_name', s.consignee_name, 'consignee_phone', s.consignee_phone,
    'origin', s.origin_name, 'origin_address', s.origin_address, 'destination', s.destination_name, 'destination_address', s.destination_address,
    'special_handling', s.special_handling, 'est_departure', s.est_departure, 'est_arrival', s.est_arrival,
    'total_weight_kg', s.total_weight_kg, 'total_packages', s.total_packages, 'container_count', s.container_count,
    'cargo', coalesce((select jsonb_agg(jsonb_build_object('id', ci.id, 'description', ci.description, 'category', ci.category,
          'quantity', ci.quantity, 'package_type', ci.package_type, 'weight_kg', ci.weight_kg, 'length_cm', ci.length_cm,
          'width_cm', ci.width_cm, 'height_cm', ci.height_cm, 'hazardous', ci.hazardous, 'handling', ci.handling_instructions,
          'container_no', k.container_no) order by ci.created_at)
        from public.cargo_items ci left join public.containers k on k.id = ci.container_id where ci.shipment_id = s.id), '[]'::jsonb),
    'containers', coalesce((select jsonb_agg(jsonb_build_object('container_no', k.container_no, 'type', k.container_type,
          'seal_no', k.seal_no, 'gross_kg', k.gross_kg) order by k.container_no)
        from public.containers k where k.shipment_id = s.id), '[]'::jsonb))
  from public.shipments s join public.customers c on c.id = s.customer_id where s.id = p_shipment
$$;

create or replace function app.company_block() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.system_settings where key = 'company'), '{}'::jsonb)
$$;

create or replace function app.build_assignment_content(p_assignment uuid, p_kind text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'kind', p_kind, 'company', app.company_block(), 'generated_at', now(),
    'assignment', jsonb_build_object('reference', a.reference, 'scheduled_start', a.scheduled_start,
                                     'scheduled_end', a.scheduled_end, 'instructions', a.delivery_instructions),
    'driver', jsonb_build_object('name', p.full_name, 'code', d.driver_code, 'phone', p.phone,
                                 'licence_number', d.licence_number, 'licence_category', d.licence_category),
    'vehicle', jsonb_build_object('registration', v.registration_number, 'make', v.make, 'model', v.model, 'type', v.vehicle_type,
                                  'ownership', v.ownership_type, 'fleet_id', v.fleet_id, 'max_payload_kg', v.max_payload_kg),
    'route', case when r.id is null then null else jsonb_build_object('reference', r.reference, 'name', r.name,
        'origin', r.origin_name, 'destination', r.destination_name, 'distance_km', r.distance_km, 'est_duration_min', r.est_duration_min,
        'stops', coalesce((select jsonb_agg(jsonb_build_object('sequence', rs.sequence, 'type', rs.stop_type, 'name', rs.name,
                    'planned_arrival', rs.planned_arrival, 'instructions', rs.instructions) order by rs.sequence)
                   from public.route_stops rs where rs.route_id = r.id), '[]'::jsonb)) end,
    'shipments', coalesce((select jsonb_agg(app.shipment_snapshot(s.id) order by s.reference)
                   from public.shipments s where s.assignment_id = a.id), '[]'::jsonb),
    'totals', jsonb_build_object(
      'weight_kg', coalesce((select sum(total_weight_kg) from public.shipments where assignment_id = a.id), 0),
      'packages', coalesce((select sum(total_packages) from public.shipments where assignment_id = a.id), 0),
      'containers', coalesce((select sum(container_count) from public.shipments where assignment_id = a.id), 0)))
  from public.assignments a
  join public.drivers d on d.id = a.driver_id join public.profiles p on p.id = d.profile_id
  join public.vehicles v on v.id = a.vehicle_id
  left join public.routes r on r.id = a.route_id
  where a.id = p_assignment
$$;

create or replace function app.content_hash(p_content jsonb) returns text
language sql immutable as $$ select encode(extensions.digest(p_content::text, 'sha256'), 'hex') $$;

create or replace function app.create_doc(
  p_type text, p_prefix text, p_title text, p_content jsonb, p_status text,
  p_shipment uuid default null, p_assignment uuid default null, p_trip uuid default null, p_driver uuid default null,
  p_customer uuid default null, p_invoice uuid default null, p_req_driver boolean default false, p_req_recipient boolean default false,
  p_reference text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_ref text := coalesce(p_reference, app.next_reference(p_prefix));
begin
  insert into public.documents (reference, doc_type, title, status, shipment_id, assignment_id, trip_id, assigned_driver_id, customer_id,
                                invoice_id, content, requires_driver_signature, requires_recipient_signature, issued_by, issued_at, created_by)
  values (v_ref, p_type, p_title, p_status, p_shipment, p_assignment, p_trip, p_driver, p_customer, p_invoice,
          p_content || jsonb_build_object('reference', v_ref), p_req_driver, p_req_recipient,
          case when p_status <> 'draft' then auth.uid() end, case when p_status <> 'draft' then now() end, auth.uid())
  returning id into v_id;
  insert into public.document_versions (document_id, version_no, content, content_hash, reason, created_by)
  select id, 1, content, app.content_hash(content), 'Initial issue', auth.uid() from public.documents where id = v_id;
  return v_id;
end $$;

create or replace function app.new_doc_version(p_doc uuid, p_content jsonb, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_no int; v_vid uuid; v_ref text; v_content jsonb;
begin
  select reference into v_ref from public.documents where id = p_doc;
  v_content := p_content || jsonb_build_object('reference', v_ref);
  select coalesce(max(version_no), 0) + 1 into v_no from public.document_versions where document_id = p_doc;
  insert into public.document_versions (document_id, version_no, content, content_hash, reason, created_by)
  values (p_doc, v_no, v_content, app.content_hash(v_content), p_reason, auth.uid()) returning id into v_vid;
  update public.documents set content = v_content, current_version = v_no where id = p_doc;
  return v_vid;
end $$;

-- ---------------------------------------------------------------------------
-- Assignments
-- ---------------------------------------------------------------------------
create or replace function app.sync_assignment_shipments(p_assignment uuid, p_shipments uuid[], p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  -- release shipments no longer on this assignment
  for r in select id, status from public.shipments where assignment_id = p_assignment and not (id = any (p_shipments)) loop
    update public.shipments set assignment_id = null where id = r.id;
    if r.status in ('assigned', 'ready_for_dispatch') then
      perform app.apply_shipment_status(r.id, case when r.status = 'ready_for_dispatch' then 'assigned' else r.status end);
      perform app.apply_shipment_status(r.id, 'pending', 'Removed from assignment');
    end if;
  end loop;
  -- attach new ones
  for r in select id, status from public.shipments where id = any (p_shipments) and assignment_id is distinct from p_assignment loop
    update public.shipments set assignment_id = p_assignment where id = r.id;
    perform app.apply_shipment_status(r.id, 'assigned', p_note);
  end loop;
end $$;

create or replace function public.create_assignment(
  p_driver uuid, p_vehicle uuid, p_start timestamptz, p_end timestamptz, p_shipments uuid[],
  p_route uuid default null, p_instructions text default null, p_acknowledge_warnings boolean default false
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_chk jsonb; v_id uuid;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if coalesce(array_length(p_shipments, 1), 0) = 0 then raise exception 'Select at least one shipment' using errcode = '23514'; end if;
  v_chk := public.check_assignment(p_driver, p_vehicle, p_start, p_end, p_shipments, null);
  if not (v_chk ->> 'ok')::boolean then
    raise exception 'Assignment blocked: %', (select string_agg(x ->> 'message', '; ') from jsonb_array_elements(v_chk -> 'blockers') x) using errcode = '23514';
  end if;
  if jsonb_array_length(v_chk -> 'warnings') > 0 and not coalesce(p_acknowledge_warnings, false) then
    raise exception 'warnings_unacknowledged: %', (select string_agg(x ->> 'message', '; ') from jsonb_array_elements(v_chk -> 'warnings') x) using errcode = '23514';
  end if;

  begin
    insert into public.assignments (route_id, driver_id, vehicle_id, scheduled_start, scheduled_end, warnings, delivery_instructions, assigned_by,
                                    override_reason)
    values (p_route, p_driver, p_vehicle, p_start, p_end, v_chk -> 'warnings', p_instructions, auth.uid(),
            case when jsonb_array_length(v_chk -> 'warnings') > 0 then 'Warnings acknowledged by dispatcher' end)
    returning id into v_id;
  exception when exclusion_violation then
    raise exception 'The driver or vehicle is already booked for an overlapping assignment' using errcode = '23P01';
  end;

  insert into public.trips (assignment_id, driver_id, vehicle_id) values (v_id, p_driver, p_vehicle);
  perform app.sync_assignment_shipments(v_id, p_shipments, 'Assigned to driver and vehicle');
  if p_route is not null then update public.routes set status = 'planned' where id = p_route and status = 'draft'; end if;

  perform app.notify_user(app.driver_user(p_driver), 'assignment_new', 'New shipment assignment',
    format('You have been assigned %s shipment(s) starting %s.', array_length(p_shipments, 1), to_char(p_start at time zone app.ops_tz(), 'DD Mon HH24:MI')),
    '/driver/assignments', 'info', jsonb_build_object('assignment_id', v_id));
  return v_id;
end $$;

create or replace function public.update_assignment(
  p_id uuid, p_driver uuid, p_vehicle uuid, p_start timestamptz, p_end timestamptz, p_shipments uuid[],
  p_route uuid default null, p_instructions text default null, p_acknowledge_warnings boolean default false
) returns void language plpgsql security definer set search_path = public as $$
declare
  a public.assignments%rowtype; v_chk jsonb; v_doc uuid; v_trip public.trips%rowtype;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into a from public.assignments where id = p_id for update;
  if not found then raise exception 'Assignment not found' using errcode = 'P0002'; end if;
  select * into v_trip from public.trips where assignment_id = p_id;
  if a.status not in ('planned', 'confirmed') or v_trip.status <> 'scheduled' then
    raise exception 'Only assignments that have not started can be changed' using errcode = '55000';
  end if;
  v_chk := public.check_assignment(p_driver, p_vehicle, p_start, p_end, p_shipments, p_id);
  if not (v_chk ->> 'ok')::boolean then
    raise exception 'Assignment blocked: %', (select string_agg(x ->> 'message', '; ') from jsonb_array_elements(v_chk -> 'blockers') x) using errcode = '23514';
  end if;
  if jsonb_array_length(v_chk -> 'warnings') > 0 and not coalesce(p_acknowledge_warnings, false) then
    raise exception 'warnings_unacknowledged: %', (select string_agg(x ->> 'message', '; ') from jsonb_array_elements(v_chk -> 'warnings') x) using errcode = '23514';
  end if;

  begin
    update public.assignments set driver_id = p_driver, vehicle_id = p_vehicle, scheduled_start = p_start, scheduled_end = p_end,
           route_id = p_route, delivery_instructions = p_instructions, warnings = v_chk -> 'warnings', status = 'planned'
     where id = p_id;
  exception when exclusion_violation then
    raise exception 'The driver or vehicle is already booked for an overlapping assignment' using errcode = '23P01';
  end;
  update public.trips set driver_id = p_driver, vehicle_id = p_vehicle where assignment_id = p_id;
  perform app.sync_assignment_shipments(p_id, p_shipments, 'Assignment updated');

  -- An existing dispatch note is superseded by a new version that must be re-signed and re-approved.
  select document_id into v_doc from public.dispatch_notes where assignment_id = p_id;
  if v_doc is not null then
    perform app.new_doc_version(v_doc, app.build_assignment_content(p_id, 'dispatch_note'), 'Assignment changed');
    update public.documents set status = 'issued', assigned_driver_id = p_driver, approved_by = null, approved_at = null, issued_at = now() where id = v_doc;
    update public.dispatch_notes set approved_by = null, approved_at = null, driver_signed_at = null, confirmed_at = null,
           checks_passed_at = null where document_id = v_doc;
    update public.shipments set status = 'assigned' where assignment_id = p_id and status = 'ready_for_dispatch';
  end if;

  if p_route is not null then update public.routes set status = 'planned' where id = p_route and status = 'draft'; end if;
  perform app.notify_user(app.driver_user(p_driver), 'assignment_updated', 'Route assignment updated',
    'Your assignment details have changed. Review the updated schedule' || case when v_doc is not null then ' and re-sign the dispatch note.' else '.' end,
    '/driver/assignments', 'warning', jsonb_build_object('assignment_id', p_id));
  if a.driver_id <> p_driver then
    perform app.notify_user(app.driver_user(a.driver_id), 'assignment_removed', 'Assignment removed',
      'You are no longer assigned to ' || a.reference, '/driver/assignments', 'warning');
  end if;
end $$;

create or replace function public.cancel_assignment(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.assignments%rowtype; v_trip public.trips%rowtype;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'A reason is required' using errcode = '23514'; end if;
  select * into a from public.assignments where id = p_id for update;
  select * into v_trip from public.trips where assignment_id = p_id;
  if a.status in ('completed', 'cancelled') or v_trip.status = 'in_progress' then
    raise exception 'This assignment is already %; it cannot be cancelled', case when v_trip.status = 'in_progress' then 'under way' else a.status end using errcode = '55000';
  end if;
  update public.assignments set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason where id = p_id;
  update public.trips set status = 'cancelled' where assignment_id = p_id;
  perform app.sync_assignment_shipments(p_id, '{}', 'Assignment cancelled: ' || p_reason);
  update public.documents set status = 'void' where assignment_id = p_id and doc_type in ('dispatch_note', 'cargo_manifest') and status <> 'void';
  perform app.notify_user(app.driver_user(a.driver_id), 'assignment_cancelled', 'Assignment cancelled', a.reference || ': ' || p_reason, '/driver/assignments', 'warning');
end $$;

-- ---------------------------------------------------------------------------
-- Dispatch notes
-- ---------------------------------------------------------------------------
create or replace function app.dispatch_checks(p_assignment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  a public.assignments%rowtype; d public.drivers%rowtype; v public.vehicles%rowtype;
  v_out jsonb := '[]'; v_payload numeric; v_hash text; v_ack text;
begin
  select * into a from public.assignments where id = p_assignment;
  select * into d from public.drivers where id = a.driver_id;
  select * into v from public.vehicles where id = a.vehicle_id;
  select coalesce(sum(total_weight_kg), 0) into v_payload from public.shipments where assignment_id = p_assignment;

  v_out := v_out || jsonb_build_array(jsonb_build_object('code', 'licence_valid',
    'ok', d.licence_expiry is not null and d.licence_expiry >= current_date, 'message', 'Driver licence is valid today'));
  v_out := v_out || jsonb_build_array(jsonb_build_object('code', 'insurance_valid',
    'ok', v.insurance_expiry is not null and v.insurance_expiry >= current_date, 'message', 'Vehicle insurance is valid today'));
  v_out := v_out || jsonb_build_array(jsonb_build_object('code', 'inspection_valid',
    'ok', v.inspection_expiry is not null and v.inspection_expiry >= current_date, 'message', 'Vehicle inspection is valid today'));
  v_out := v_out || jsonb_build_array(jsonb_build_object('code', 'vehicle_serviceable',
    'ok', v.availability_status not in ('maintenance', 'unavailable'), 'message', 'Vehicle is not in maintenance or unavailable'));
  v_out := v_out || jsonb_build_array(jsonb_build_object('code', 'payload_ok',
    'ok', v_payload <= v.max_payload_kg, 'message', 'Cargo is within the vehicle payload limit'));
  v_hash := app.cargo_hash(p_assignment);
  select snapshot_hash into v_ack from public.cargo_acknowledgements where assignment_id = p_assignment order by acknowledged_at desc limit 1;
  v_out := v_out || jsonb_build_array(jsonb_build_object('code', 'cargo_acknowledged',
    'ok', v_ack is not null and v_ack = v_hash, 'message', 'Driver has acknowledged the current cargo manifest'));
  return v_out;
end $$;

create or replace function public.create_dispatch_note(p_assignment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.assignments%rowtype; v_doc uuid; v_trip uuid;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into a from public.assignments where id = p_assignment;
  if not found or a.status not in ('planned', 'confirmed') then raise exception 'Assignment is not open for dispatch' using errcode = '55000'; end if;
  if exists (select 1 from public.dispatch_notes where assignment_id = p_assignment) then
    raise exception 'A dispatch note already exists for this assignment; revise it instead' using errcode = '23505';
  end if;
  select id into v_trip from public.trips where assignment_id = p_assignment;
  v_doc := app.create_doc('dispatch_note', 'DSP', 'Dispatch note', app.build_assignment_content(p_assignment, 'dispatch_note'), 'issued',
                          null, p_assignment, v_trip, a.driver_id, null, null, true, false);
  insert into public.dispatch_notes (document_id, assignment_id) values (v_doc, p_assignment);
  perform app.notify_user(app.driver_user(a.driver_id), 'document_awaiting_signature', 'Dispatch note awaiting your signature',
    'Review the dispatch note and sign it to confirm you accept the load.', '/driver/documents', 'info', jsonb_build_object('document_id', v_doc));
  return v_doc;
end $$;

create or replace function public.update_dispatch_checklist(p_document uuid, p_checklist jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  update public.dispatch_notes set checklist = checklist || (
    select coalesce(jsonb_object_agg(k, (p_checklist ->> k)::boolean), '{}'::jsonb)
      from unnest(array['cargo_loaded', 'seals_verified', 'vehicle_inspected', 'paperwork_attached']) k where p_checklist ? k)
   where document_id = p_document and confirmed_at is null;
end $$;

-- Create other staff-issued documents (delivery note, manifest, quotation)
create or replace function public.create_document(
  p_type text, p_shipment uuid default null, p_assignment uuid default null, p_title text default null, p_content jsonb default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_drv uuid; v_trip uuid; v_cust uuid; v_content jsonb; v_status text := 'issued';
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_type = 'delivery_note' then
    if p_shipment is null then raise exception 'A shipment is required' using errcode = '23514'; end if;
    if exists (select 1 from public.delivery_notes where shipment_id = p_shipment) then
      raise exception 'A delivery note already exists for this shipment' using errcode = '23505';
    end if;
    select a.driver_id, t.id, s.customer_id into v_drv, v_trip, v_cust
      from public.shipments s left join public.assignments a on a.id = s.assignment_id left join public.trips t on t.assignment_id = a.id
     where s.id = p_shipment;
    v_content := jsonb_build_object('kind', 'delivery_note', 'company', app.company_block(), 'generated_at', now(),
                                    'shipment', app.shipment_snapshot(p_shipment));
    v_id := app.create_doc('delivery_note', 'DEL', coalesce(p_title, 'Delivery note'), v_content, v_status, p_shipment, p_assignment, v_trip, v_drv, v_cust, null, true, true);
    insert into public.delivery_notes (document_id, shipment_id, trip_id) values (v_id, p_shipment, v_trip);
  elsif p_type = 'cargo_manifest' then
    if p_assignment is null then raise exception 'An assignment is required' using errcode = '23514'; end if;
    select driver_id into v_drv from public.assignments where id = p_assignment;
    select id into v_trip from public.trips where assignment_id = p_assignment;
    v_id := app.create_doc('cargo_manifest', 'MAN', coalesce(p_title, 'Cargo manifest'), app.build_assignment_content(p_assignment, 'cargo_manifest'),
                           v_status, null, p_assignment, v_trip, v_drv, null, null, false, false);
  elsif p_type = 'quotation' then
    select customer_id into v_cust from public.shipments where id = p_shipment;
    v_id := app.create_doc('quotation', 'QTE', coalesce(p_title, 'Quotation'),
      coalesce(p_content, '{}'::jsonb) || jsonb_build_object('kind', 'quotation', 'company', app.company_block(), 'generated_at', now(),
        'shipment', case when p_shipment is not null then app.shipment_snapshot(p_shipment) end),
      'issued', p_shipment, null, null, null, v_cust, null, false, false);
  else
    raise exception 'Document type % cannot be created manually', p_type using errcode = '23514';
  end if;
  if v_drv is not null and p_type <> 'quotation' then
    perform app.notify_user(app.driver_user(v_drv), 'document_assigned', 'New document: ' || coalesce(p_title, initcap(replace(p_type, '_', ' '))),
      null, '/driver/documents', 'info', jsonb_build_object('document_id', v_id));
  end if;
  return v_id;
end $$;

-- Staff correction: always creates a NEW version; prior versions and signatures are kept.
create or replace function public.revise_document(p_document uuid, p_reason text, p_content jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
declare doc public.documents%rowtype; v_trip_status text;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'A reason is required for every revision' using errcode = '23514'; end if;
  select * into doc from public.documents where id = p_document for update;
  if not found then raise exception 'Document not found' using errcode = 'P0002'; end if;
  if doc.doc_type in ('invoice', 'proof_of_delivery') then raise exception 'Invoices and proof-of-delivery records are corrected through their own workflows' using errcode = '55000'; end if;
  if doc.status = 'void' then raise exception 'Void documents cannot be revised' using errcode = '55000'; end if;
  if doc.doc_type = 'dispatch_note' then
    select status into v_trip_status from public.trips where id = doc.trip_id;
    if v_trip_status in ('in_progress', 'completed') then raise exception 'The journey has started; dispatch notes can no longer be revised' using errcode = '55000'; end if;
  end if;

  perform app.new_doc_version(p_document, coalesce(p_content, doc.content), p_reason);
  update public.documents set status = case when doc.requires_driver_signature or doc.requires_recipient_signature then 'issued' else doc.status end,
         approved_by = null, approved_at = null, review_note = null where id = p_document;
  if doc.doc_type = 'dispatch_note' then
    update public.dispatch_notes set approved_by = null, approved_at = null, driver_signed_at = null, confirmed_at = null where document_id = p_document;
    update public.shipments set status = 'assigned' where assignment_id = doc.assignment_id and status = 'ready_for_dispatch';
  end if;
  perform app.audit_event('revise_document', 'documents', p_document::text, jsonb_build_object('from_version', doc.current_version), p_reason);
  if doc.assigned_driver_id is not null and doc.status in ('submitted', 'approved', 'rejected', 'signed') then
    perform app.notify_user(app.driver_user(doc.assigned_driver_id), 'document_awaiting_signature', 'Document revised — please re-sign',
      doc.reference || ': ' || p_reason, '/driver/documents', 'warning', jsonb_build_object('document_id', p_document));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Driver signs & submits (BUSINESS RULE 7: drivers cannot create/approve, only sign)
-- ---------------------------------------------------------------------------
create or replace function public.driver_sign_document(
  p_document uuid, p_signer_name text, p_signature_path text, p_lat double precision default null,
  p_lng double precision default null, p_client_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_driver uuid := app.current_driver_id();
  doc public.documents%rowtype; v_ver public.document_versions%rowtype; v_sig uuid;
  dn public.delivery_notes%rowtype;
begin
  if v_driver is null then raise exception 'Only drivers can sign as driver' using errcode = '42501'; end if;
  if p_client_id is not null then
    select id into v_sig from public.document_signatures where client_signature_id = p_client_id;
    if found then return v_sig; end if;
  end if;
  select * into doc from public.documents where id = p_document for update;
  if not found or doc.assigned_driver_id is distinct from v_driver then raise exception 'Document not found' using errcode = '42501'; end if;
  if not doc.requires_driver_signature then raise exception 'This document does not need your signature' using errcode = '55000'; end if;
  if doc.status <> 'issued' then raise exception 'Document is % and cannot be signed', doc.status using errcode = '55000'; end if;
  if p_signature_path is null or length(btrim(p_signature_path)) = 0 then raise exception 'A signature is required' using errcode = '23514'; end if;
  if p_signature_path not like v_driver::text || '/%' and p_signature_path not like auth.uid()::text || '/%' then
    raise exception 'Signature file must be uploaded to your own folder' using errcode = '42501';
  end if;

  if doc.doc_type = 'delivery_note' then
    select * into dn from public.delivery_notes where document_id = doc.id;
    if dn.submitted_at is null then raise exception 'Submit the delivery details before signing the delivery note' using errcode = '55000'; end if;
  end if;

  select * into v_ver from public.document_versions where document_id = doc.id and version_no = doc.current_version;
  insert into public.document_signatures (document_id, version_id, signer_role, signer_id, signer_name, signature_path, content_hash, lat, lng, client_signature_id)
  values (doc.id, v_ver.id, 'driver', auth.uid(), btrim(p_signer_name), p_signature_path, v_ver.content_hash, p_lat, p_lng, p_client_id)
  returning id into v_sig;

  update public.documents set status = 'submitted' where id = doc.id;
  if doc.doc_type = 'dispatch_note' then
    update public.dispatch_notes set driver_signed_at = now() where document_id = doc.id;
  end if;
  perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'document_submitted',
    doc.reference || ' signed and submitted for review', app.driver_name(v_driver) || ' signed ' || replace(doc.doc_type, '_', ' ') || '.',
    '/admin/documents', 'info', jsonb_build_object('document_id', doc.id));
  return v_sig;
end $$;

-- Admin review
create or replace function public.reject_document(p_document uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare doc public.documents%rowtype;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_note is null or length(btrim(p_note)) < 3 then raise exception 'Explain what needs to be corrected' using errcode = '23514'; end if;
  select * into doc from public.documents where id = p_document for update;
  if doc.status not in ('submitted', 'signed') then raise exception 'Only submitted documents can be rejected' using errcode = '55000'; end if;
  update public.documents set status = 'rejected', review_note = p_note where id = p_document;
  perform app.audit_event('reject_document', 'documents', p_document::text, null, p_note);
  perform app.notify_user(app.driver_user(doc.assigned_driver_id), 'document_rejected', doc.reference || ' needs correction', p_note, '/driver/documents', 'warning',
                          jsonb_build_object('document_id', p_document));
end $$;

create or replace function public.approve_document(p_document uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  doc public.documents%rowtype; dn public.delivery_notes%rowtype; dsp public.dispatch_notes%rowtype;
  v_fail text; s public.shipments%rowtype; v_status text; v_pod uuid; r record; v_all_done boolean; v_trip public.trips%rowtype;
  v_content jsonb; v_lines jsonb;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into doc from public.documents where id = p_document for update;
  if not found then raise exception 'Document not found' using errcode = 'P0002'; end if;
  if doc.status not in ('submitted', 'signed') then raise exception 'Only submitted documents can be approved (status: %)', doc.status using errcode = '55000'; end if;

  if doc.doc_type = 'dispatch_note' then
    select * into dsp from public.dispatch_notes where document_id = doc.id for update;
    if dsp.driver_signed_at is null then raise exception 'The driver has not signed this dispatch note' using errcode = '55000'; end if;
    select string_agg(x ->> 'message', '; ') into v_fail from jsonb_array_elements(app.dispatch_checks(dsp.assignment_id)) x where not (x ->> 'ok')::boolean;
    if v_fail is not null then raise exception 'Dispatch checks failed: %', v_fail using errcode = '23514'; end if;
    select string_agg(k, ', ') into v_fail from jsonb_each_text(dsp.checklist) c(k, val) where val <> 'true';
    if v_fail is not null then raise exception 'Dispatch checklist incomplete: %', replace(v_fail, '_', ' ') using errcode = '23514'; end if;

    update public.dispatch_notes set approved_by = auth.uid(), approved_at = now(), checks_passed_at = now(), confirmed_at = now() where document_id = doc.id;
    update public.assignments set status = 'confirmed' where id = dsp.assignment_id;
    for r in select id from public.shipments where assignment_id = dsp.assignment_id and status = 'assigned' loop
      perform app.apply_shipment_status(r.id, 'ready_for_dispatch', 'Dispatch note ' || doc.reference || ' confirmed');
      -- every shipment gets a delivery note ready for the driver at the destination
      if not exists (select 1 from public.delivery_notes where shipment_id = r.id) then
        perform public.create_document('delivery_note', r.id, dsp.assignment_id);
      end if;
    end loop;
    select * into v_trip from public.trips where assignment_id = dsp.assignment_id;
    insert into public.trip_events (trip_id, driver_id, event_type, note, recorded_by) values (v_trip.id, doc.assigned_driver_id, 'dispatch_confirmed', doc.reference, auth.uid());
    perform app.notify_user(app.driver_user(doc.assigned_driver_id), 'dispatch_confirmed', 'Dispatch confirmed — ready to depart',
      doc.reference || ' was approved. You can start the journey.', '/driver/journey', 'info');

  elsif doc.doc_type = 'delivery_note' then
    select * into dn from public.delivery_notes where document_id = doc.id for update;
    select * into s from public.shipments where id = dn.shipment_id for update;
    if dn.submitted_at is null then raise exception 'No delivery details have been submitted' using errcode = '55000'; end if;
    if dn.outcome <> 'failed' and dn.recipient_verified_by is null then
      raise exception 'Recipient acknowledgement is required before delivery can be confirmed' using errcode = '23514';
    end if;
    v_status := case dn.outcome when 'delivered' then 'delivered' when 'partial' then 'partially_delivered' else 'failed_delivery' end;
    if s.status not in ('arrived', 'delayed', 'in_transit') then
      raise exception 'Shipment is % and cannot be marked as %', s.status, v_status using errcode = '55000';
    end if;
    if s.status <> 'arrived' then perform app.apply_shipment_status(s.id, 'arrived', 'Arrival recorded with delivery submission'); end if;
    update public.shipments set actual_arrival = coalesce(dn.arrival_at, now()) where id = s.id;
    perform app.apply_shipment_status(s.id, v_status, coalesce(p_note, 'Delivery ' || dn.outcome || ' — approved ' || doc.reference));

    -- per-line quantities when the driver supplied them
    v_lines := doc.content #> '{delivery,lines}';
    if jsonb_typeof(v_lines) = 'array' then
      update public.cargo_items ci set delivered_quantity = (l ->> 'delivered_quantity')::int, rejected_quantity = coalesce((l ->> 'rejected_quantity')::int, 0)
        from jsonb_array_elements(v_lines) l where ci.id = (l ->> 'cargo_id')::uuid and ci.shipment_id = s.id;
    end if;

    if dn.outcome <> 'failed' then
      v_content := jsonb_build_object('kind', 'proof_of_delivery', 'company', app.company_block(), 'generated_at', now(),
        'source_document', doc.reference, 'shipment', app.shipment_snapshot(s.id), 'delivery', doc.content -> 'delivery', 'approved_at', now());
      v_pod := app.create_doc('proof_of_delivery', 'POD', 'Proof of delivery', v_content, 'approved', s.id, doc.assignment_id, doc.trip_id,
                              doc.assigned_driver_id, s.customer_id, null, false, false);
      update public.documents set approved_by = auth.uid(), approved_at = now() where id = v_pod;
      perform app.run_invoice_workflow(s.id);
    end if;
    perform app.notify_user(app.driver_user(doc.assigned_driver_id), 'delivery_approved', 'Delivery approved',
      s.reference || ' was confirmed as ' || replace(v_status, '_', ' '), '/driver/assignments', 'info');
    -- close the assignment once every shipment on it has reached a delivery outcome
    if s.assignment_id is not null then
      select bool_and(status in ('delivered', 'partially_delivered', 'failed_delivery', 'completed', 'cancelled')) into v_all_done
        from public.shipments where assignment_id = s.assignment_id;
      if v_all_done and exists (select 1 from public.trips where assignment_id = s.assignment_id and status = 'completed') then
        update public.assignments set status = 'completed' where id = s.assignment_id;
      end if;
    end if;
  end if;

  update public.documents set status = 'approved', approved_by = auth.uid(), approved_at = now(), review_note = p_note where id = doc.id;
  perform app.audit_event('approve_document', 'documents', doc.id::text, jsonb_build_object('type', doc.doc_type), p_note);
end $$;

-- Status changes initiated by staff (the rest happen via trips / document approval)
create or replace function public.set_shipment_status(p_shipment uuid, p_to text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare s public.shipments%rowtype;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into s from public.shipments where id = p_shipment for update;
  if not found then raise exception 'Shipment not found' using errcode = 'P0002'; end if;
  if p_to not in ('pending', 'on_hold', 'delayed', 'in_transit', 'cancelled', 'failed_delivery', 'completed') then
    raise exception 'Status "%" is set automatically by the dispatch / delivery workflow', p_to using errcode = '42501';
  end if;
  if p_to in ('on_hold', 'delayed', 'cancelled', 'failed_delivery') and (p_note is null or length(btrim(p_note)) < 3) then
    raise exception 'A reason is required for this status change' using errcode = '23514';
  end if;
  if p_to = 'completed' and not exists (
       select 1 from public.delivery_notes dn join public.documents d on d.id = dn.document_id
        where dn.shipment_id = p_shipment and d.status = 'approved') and s.status <> 'failed_delivery' then
    raise exception 'A shipment cannot be completed without an approved delivery confirmation' using errcode = '23514';
  end if;
  if p_to = 'pending' and s.assignment_id is not null then
    raise exception 'Remove the shipment from its assignment first' using errcode = '55000';
  end if;
  update public.shipments set status_reason = case when p_to in ('on_hold', 'delayed', 'cancelled', 'failed_delivery') then p_note end where id = p_shipment;
  perform app.apply_shipment_status(p_shipment, p_to, p_note);
  if p_to = 'cancelled' and s.assignment_id is not null then
    update public.shipments set assignment_id = null where id = p_shipment;
  end if;
  if p_to = 'delayed' then
    perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'shipment_delayed',
      s.reference || ' marked delayed', p_note, '/admin/shipments/' || s.id, 'warning');
  end if;
end $$;

-- Super-admin / operations-manager correction: may set any status; always flagged in history + audit.
create or replace function public.correct_shipment_status(p_shipment uuid, p_to text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.is_admin() then raise exception 'Only an Operations Manager or Super Admin can record status corrections' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) < 5 then raise exception 'A detailed reason is required for corrections' using errcode = '23514'; end if;
  perform set_config('app.force_transition', 'on', true);
  perform app.apply_shipment_status(p_shipment, p_to, 'CORRECTION: ' || p_reason);
  perform set_config('app.force_transition', '', true);
  perform app.audit_event('correct_shipment_status', 'shipments', p_shipment::text, jsonb_build_object('to', p_to), p_reason);
end $$;
