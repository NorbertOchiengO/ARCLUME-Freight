-- ============================================================================
-- 0006b Workflow RPCs — trips, GPS, delivery, incidents, expenses, invoices
-- ============================================================================
set search_path = public, extensions;

create or replace function app.event_time(p_at timestamptz) returns timestamptz
language sql stable as $$
  -- Offline devices may replay events later; accept device time only if it is plausible.
  select case when p_at is not null and p_at between now() - interval '7 days' and now() + interval '5 minutes' then p_at else now() end
$$;

create or replace function app.driver_trip(p_trip uuid, p_lock boolean default true) returns public.trips
language plpgsql security definer set search_path = public as $$
declare v_driver uuid := app.current_driver_id(); t public.trips;
begin
  if v_driver is null then raise exception 'Only drivers can perform this action' using errcode = '42501'; end if;
  if p_lock then select * into t from public.trips where id = p_trip for update;
  else select * into t from public.trips where id = p_trip; end if;
  -- BUSINESS RULE 5: drivers can only act on their own assigned trips
  if not found or t.driver_id <> v_driver then raise exception 'You are not assigned to this trip' using errcode = '42501'; end if;
  return t;
end $$;

-- ---------------------------------------------------------------------------
-- Cargo acknowledgement
-- ---------------------------------------------------------------------------
create or replace function public.acknowledge_cargo(p_assignment uuid, p_notes text default null, p_discrepancies text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_driver uuid := app.current_driver_id(); v_id uuid; a public.assignments%rowtype;
begin
  select * into a from public.assignments where id = p_assignment;
  if v_driver is null or not found or a.driver_id <> v_driver then raise exception 'Assignment not found' using errcode = '42501'; end if;
  if a.status not in ('planned', 'confirmed') then raise exception 'Cargo can only be acknowledged before departure' using errcode = '55000'; end if;
  insert into public.cargo_acknowledgements (assignment_id, driver_id, snapshot_hash, notes, discrepancies)
  values (p_assignment, v_driver, app.cargo_hash(p_assignment), p_notes, p_discrepancies) returning id into v_id;
  if p_discrepancies is not null and length(btrim(p_discrepancies)) > 0 then
    perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'cargo_discrepancy',
      'Cargo discrepancy reported on ' || a.reference, app.driver_name(v_driver) || ': ' || left(p_discrepancies, 200), '/admin/dispatch', 'warning');
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Journey control
-- ---------------------------------------------------------------------------
create or replace function public.start_trip(
  p_trip uuid, p_lat double precision default null, p_lng double precision default null, p_accuracy real default null,
  p_odometer numeric default null, p_live_tracking boolean default false, p_client_id uuid default null, p_occurred_at timestamptz default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  t public.trips; a public.assignments%rowtype; dn public.dispatch_notes%rowtype; v_fail text; v_when timestamptz := app.event_time(p_occurred_at);
  r record;
begin
  t := app.driver_trip(p_trip);
  if p_client_id is not null and exists (select 1 from public.trip_events where client_event_id = p_client_id) then return; end if;
  if t.status = 'in_progress' then return; end if;
  if t.status <> 'scheduled' then raise exception 'This trip is % and cannot be started', t.status using errcode = '55000'; end if;
  select * into a from public.assignments where id = t.assignment_id;
  select * into dn from public.dispatch_notes where assignment_id = a.id;
  -- BUSINESS RULE 6: dispatch must be fully confirmed and checks must still pass
  if a.status <> 'confirmed' or dn.confirmed_at is null then
    raise exception 'The dispatch note has not been fully approved yet — you cannot depart' using errcode = '55000';
  end if;
  select string_agg(x ->> 'message', '; ') into v_fail from jsonb_array_elements(app.dispatch_checks(a.id)) x where not (x ->> 'ok')::boolean;
  if v_fail is not null then raise exception 'Pre-departure checks failed: %', v_fail using errcode = '23514'; end if;
  if not exists (select 1 from public.attendance where driver_id = t.driver_id and clock_in is not null and clock_out is null) then
    raise exception 'Clock in to your shift before starting a journey' using errcode = '55000';
  end if;
  if exists (select 1 from public.trips where driver_id = t.driver_id and status = 'in_progress') then
    raise exception 'You already have a journey in progress' using errcode = '55000';
  end if;

  update public.trips set status = 'in_progress', started_at = v_when, start_lat = p_lat, start_lng = p_lng, odometer_start = p_odometer,
         tracking_mode = case when p_live_tracking then 'live' else 'event' end,
         tracking_consent_at = case when p_live_tracking then now() end,
         last_lat = p_lat, last_lng = p_lng, last_accuracy_m = p_accuracy, last_ping_at = case when p_lat is not null then v_when end
   where id = t.id;
  update public.assignments set status = 'active' where id = a.id;
  update public.vehicles set availability_status = 'in_use', current_mileage_km = greatest(current_mileage_km, coalesce(p_odometer, 0)) where id = t.vehicle_id;
  if a.route_id is not null then update public.routes set status = 'active' where id = a.route_id and status in ('planned', 'draft'); end if;

  for r in select id from public.shipments where assignment_id = a.id and status = 'ready_for_dispatch' loop
    update public.shipments set actual_departure = v_when where id = r.id;
    perform app.apply_shipment_status(r.id, 'dispatched', 'Vehicle departed origin');
    perform app.apply_shipment_status(r.id, 'in_transit', 'Journey started');
  end loop;

  insert into public.trip_events (trip_id, driver_id, event_type, lat, lng, accuracy_m, occurred_at, client_event_id, recorded_by, meta)
  values (t.id, t.driver_id, 'trip_started', p_lat, p_lng, p_accuracy, v_when, p_client_id, auth.uid(),
          jsonb_build_object('live_tracking', coalesce(p_live_tracking, false), 'odometer', p_odometer));
  if p_live_tracking then
    insert into public.trip_events (trip_id, driver_id, event_type, lat, lng, occurred_at, recorded_by)
    values (t.id, t.driver_id, 'tracking_started', p_lat, p_lng, v_when, auth.uid());
  end if;
end $$;

create or replace function public.record_trip_event(
  p_trip uuid, p_type text, p_shipment uuid default null, p_cause text default null, p_note text default null,
  p_lat double precision default null, p_lng double precision default null, p_accuracy real default null,
  p_occurred_at timestamptz default null, p_client_id uuid default null, p_meta jsonb default '{}'::jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare t public.trips; v_id uuid; v_when timestamptz := app.event_time(p_occurred_at); r record; v_ref text;
begin
  t := app.driver_trip(p_trip, false);
  if p_client_id is not null then
    select id into v_id from public.trip_events where client_event_id = p_client_id;
    if found then return v_id; end if;
  end if;
  if p_type not in ('checkpoint', 'delay', 'road_closure', 'unexpected_stop', 'breakdown', 'accident', 'route_change', 'note', 'tracking_started', 'tracking_stopped') then
    raise exception 'Event type % cannot be recorded manually', p_type using errcode = '42501';
  end if;
  if t.status <> 'in_progress' then raise exception 'Events can only be recorded during an active journey' using errcode = '55000'; end if;
  if p_type in ('delay', 'road_closure', 'unexpected_stop', 'breakdown', 'accident', 'route_change') and (p_note is null or length(btrim(p_note)) < 2) then
    raise exception 'Add a short note describing what happened' using errcode = '23514';
  end if;
  if p_shipment is not null and not exists (select 1 from public.shipments where id = p_shipment and assignment_id = t.assignment_id) then
    raise exception 'That shipment is not part of this trip' using errcode = '42501';
  end if;

  insert into public.trip_events (trip_id, driver_id, shipment_id, event_type, cause, lat, lng, accuracy_m, note, occurred_at, client_event_id, recorded_by, meta)
  values (t.id, t.driver_id, p_shipment, p_type, p_cause, p_lat, p_lng, p_accuracy, p_note, v_when, p_client_id, auth.uid(), coalesce(p_meta, '{}'::jsonb))
  returning id into v_id;

  if p_type = 'delay' then
    for r in select id, reference from public.shipments where assignment_id = t.assignment_id and status in ('dispatched', 'in_transit') and (p_shipment is null or id = p_shipment) loop
      update public.shipments set status_reason = coalesce(p_cause, 'delay') || ': ' || coalesce(p_note, '') where id = r.id;
      perform app.apply_shipment_status(r.id, 'delayed', 'Driver reported delay' || coalesce(' (' || p_cause || ')', '') || coalesce(': ' || p_note, ''));
      perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'shipment_delayed',
        r.reference || ' delayed', coalesce(p_cause, 'Delay') || ' — ' || coalesce(p_note, ''), '/admin/shipments/' || r.id, 'warning');
    end loop;
  elsif p_type = 'checkpoint' and coalesce(p_meta ->> 'resumed', 'false') = 'true' then
    for r in select id from public.shipments where assignment_id = t.assignment_id and status = 'delayed' loop
      perform app.apply_shipment_status(r.id, 'in_transit', 'Driver resumed journey');
    end loop;
  elsif p_type in ('road_closure', 'route_change', 'unexpected_stop') then
    select reference into v_ref from public.assignments where id = t.assignment_id;
    perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'trip_' || p_type,
      initcap(replace(p_type, '_', ' ')) || ' on ' || v_ref, app.driver_name(t.driver_id) || ': ' || coalesce(p_note, ''), '/admin/tracking', 'warning');
  end if;
  if p_lat is not null then
    update public.trips set last_lat = p_lat, last_lng = p_lng, last_accuracy_m = p_accuracy, last_ping_at = v_when
     where id = t.id and (last_ping_at is null or last_ping_at < v_when);
  end if;
  return v_id;
end $$;

create or replace function public.record_arrival(
  p_trip uuid, p_shipment uuid, p_lat double precision default null, p_lng double precision default null,
  p_accuracy real default null, p_occurred_at timestamptz default null, p_client_id uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare t public.trips; s public.shipments%rowtype; v_when timestamptz := app.event_time(p_occurred_at);
begin
  t := app.driver_trip(p_trip);
  if p_client_id is not null and exists (select 1 from public.trip_events where client_event_id = p_client_id) then return; end if;
  if t.status <> 'in_progress' then raise exception 'Start the journey before recording arrival' using errcode = '55000'; end if;
  select * into s from public.shipments where id = p_shipment and assignment_id = t.assignment_id for update;
  if not found then raise exception 'That shipment is not part of this trip' using errcode = '42501'; end if;
  if s.status = 'arrived' then return; end if;
  if s.status not in ('in_transit', 'delayed', 'dispatched') then raise exception 'Shipment is % and arrival cannot be recorded', s.status using errcode = '55000'; end if;

  update public.shipments set actual_arrival = v_when where id = s.id;
  perform app.apply_shipment_status(s.id, 'arrived', 'Arrived at destination');
  update public.delivery_notes set arrival_at = v_when, arrival_lat = p_lat, arrival_lng = p_lng where shipment_id = s.id and submitted_at is null;
  insert into public.trip_events (trip_id, driver_id, shipment_id, event_type, lat, lng, accuracy_m, occurred_at, client_event_id, recorded_by)
  values (t.id, t.driver_id, s.id, 'arrival', p_lat, p_lng, p_accuracy, v_when, p_client_id, auth.uid());
  perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'driver_arrived',
    app.driver_name(t.driver_id) || ' arrived at ' || s.destination_name, s.reference, '/admin/shipments/' || s.id, 'info');
end $$;

create or replace function public.submit_delivery(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_driver uuid := app.current_driver_id();
  t public.trips; s public.shipments%rowtype; dn public.delivery_notes%rowtype; doc public.documents%rowtype;
  v_outcome text := p ->> 'outcome';
  v_deliv int := coalesce((p ->> 'delivered_quantity')::int, 0);
  v_rej int := coalesce((p ->> 'rejected_quantity')::int, 0);
  v_miss int;
  v_code text := nullif(btrim(coalesce(p ->> 'verification_code', '')), '');
  v_sigpath text := nullif(p ->> 'recipient_signature_path', '');
  v_verified text;
  v_client uuid := nullif(p ->> 'client_submission_id', '')::uuid;
  v_evidence text[];
  v_delivery jsonb;
begin
  if v_driver is null then raise exception 'Only drivers can submit deliveries' using errcode = '42501'; end if;
  t := app.driver_trip((p ->> 'trip_id')::uuid);
  select * into s from public.shipments where id = (p ->> 'shipment_id')::uuid and assignment_id = t.assignment_id for update;
  if not found then raise exception 'That shipment is not part of this trip' using errcode = '42501'; end if;
  select * into dn from public.delivery_notes where shipment_id = s.id for update;
  if not found then raise exception 'Dispatch has not issued a delivery note for this shipment yet' using errcode = '55000'; end if;
  if dn.submitted_at is not null and dn.client_submission_id is not null and dn.client_submission_id = v_client then return dn.document_id; end if;
  select * into doc from public.documents where id = dn.document_id for update;
  if dn.submitted_at is not null and doc.status <> 'rejected' then raise exception 'Delivery details were already submitted' using errcode = '55000'; end if;
  if s.status <> 'arrived' then raise exception 'Record your arrival before submitting delivery details' using errcode = '55000'; end if;
  if v_outcome not in ('delivered', 'partial', 'failed') then raise exception 'Choose a delivery outcome' using errcode = '23514'; end if;
  if v_deliv < 0 or v_rej < 0 then raise exception 'Quantities cannot be negative' using errcode = '23514'; end if;

  v_miss := coalesce((p ->> 'missing_quantity')::int, s.total_packages - v_deliv - v_rej);
  if v_outcome = 'failed' then
    v_deliv := 0; v_rej := 0; v_miss := s.total_packages;
    if nullif(btrim(coalesce(p ->> 'remarks', '')), '') is null then raise exception 'Explain why the delivery failed' using errcode = '23514'; end if;
  else
    if nullif(btrim(coalesce(p ->> 'recipient_name', '')), '') is null then raise exception 'Recipient name is required' using errcode = '23514'; end if;
    if v_deliv <= 0 then raise exception 'Enter the quantity delivered' using errcode = '23514'; end if;
    if v_deliv + v_rej + v_miss <> s.total_packages or v_miss < 0 then
      raise exception 'Delivered + rejected + missing must equal the shipment total of % packages', s.total_packages using errcode = '23514';
    end if;
    if v_outcome = 'delivered' and (v_rej > 0 or v_miss > 0) then
      raise exception 'Rejected or missing quantities mean this is a partial delivery' using errcode = '23514';
    end if;
    -- Recipient acknowledgement: signature, or the one-time delivery code held by the customer
    if v_code is not null then
      if exists (select 1 from public.shipment_secrets where shipment_id = s.id and delivery_code = v_code) then v_verified := 'code';
      else raise exception 'The verification code is not correct' using errcode = '28000'; end if;
    elsif v_sigpath is not null then
      if v_sigpath not like auth.uid()::text || '/%' then raise exception 'Signature file must be uploaded to your own folder' using errcode = '42501'; end if;
      v_verified := 'signature';
    else
      raise exception 'The recipient must sign or provide the verification code' using errcode = '23514';
    end if;
  end if;
  select coalesce(array_agg(x), '{}') into v_evidence from jsonb_array_elements_text(coalesce(p -> 'evidence_paths', '[]'::jsonb)) x
   where x like auth.uid()::text || '/%';

  update public.delivery_notes set
    trip_id = t.id, arrival_at = coalesce(arrival_at, app.event_time((p ->> 'arrival_at')::timestamptz)),
    recipient_name = nullif(btrim(p ->> 'recipient_name'), ''), recipient_phone = nullif(btrim(p ->> 'recipient_phone'), ''),
    delivered_quantity = v_deliv, rejected_quantity = v_rej, missing_quantity = v_miss,
    cargo_condition = nullif(p ->> 'cargo_condition', ''), outcome = v_outcome, remarks = nullif(btrim(p ->> 'remarks'), ''),
    evidence_paths = v_evidence, recipient_signature_path = v_sigpath, recipient_verified_by = v_verified,
    recipient_signed_at = case when v_verified is not null then now() end, submitted_at = now(), client_submission_id = v_client
  where document_id = dn.document_id returning * into dn;

  v_delivery := jsonb_build_object('outcome', v_outcome, 'arrival_at', dn.arrival_at, 'recipient_name', dn.recipient_name,
    'recipient_phone', dn.recipient_phone, 'delivered_quantity', v_deliv, 'rejected_quantity', v_rej, 'missing_quantity', v_miss,
    'cargo_condition', dn.cargo_condition, 'remarks', dn.remarks, 'evidence_count', coalesce(array_length(v_evidence, 1), 0),
    'recipient_verified_by', v_verified, 'recipient_signed_at', dn.recipient_signed_at, 'lines', coalesce(p -> 'lines', '[]'::jsonb));
  perform app.new_doc_version(doc.id, doc.content || jsonb_build_object('delivery', v_delivery), 'Delivery details submitted by driver');
  update public.documents set status = 'issued', review_note = null where id = doc.id;

  if v_verified = 'signature' then
    insert into public.document_signatures (document_id, version_id, signer_role, signer_id, signer_name, signature_path, content_hash, verification_method)
    select doc.id, v.id, 'recipient', null, dn.recipient_name, v_sigpath, v.content_hash, 'drawn'
      from public.document_versions v where v.document_id = doc.id and v.version_no = (select current_version from public.documents where id = doc.id);
  elsif v_verified = 'code' then
    insert into public.document_signatures (document_id, version_id, signer_role, signer_id, signer_name, content_hash, verification_method)
    select doc.id, v.id, 'recipient', null, dn.recipient_name, v.content_hash, 'code'
      from public.document_versions v where v.document_id = doc.id and v.version_no = (select current_version from public.documents where id = doc.id);
  end if;

  insert into public.trip_events (trip_id, driver_id, shipment_id, event_type, note, occurred_at, recorded_by, meta, client_event_id)
  values (t.id, t.driver_id, s.id, 'delivery_submitted', v_outcome, now(), auth.uid(), v_delivery - 'lines', null);
  perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'delivery_submitted',
    'Delivery submitted for ' || s.reference, initcap(v_outcome) || ' · ' || coalesce(dn.recipient_name, 'no recipient'), '/admin/documents', 'info',
    jsonb_build_object('document_id', doc.id));
  return doc.id;
end $$;

create or replace function public.end_trip(
  p_trip uuid, p_odometer numeric default null, p_lat double precision default null, p_lng double precision default null,
  p_note text default null, p_client_id uuid default null, p_occurred_at timestamptz default null
) returns void language plpgsql security definer set search_path = public as $$
declare t public.trips; r record; v_when timestamptz := app.event_time(p_occurred_at); v_done boolean;
begin
  t := app.driver_trip(p_trip);
  if p_client_id is not null and exists (select 1 from public.trip_events where client_event_id = p_client_id) then return; end if;
  if t.status <> 'in_progress' then raise exception 'This trip is not in progress' using errcode = '55000'; end if;
  for r in select s.reference, s.status, s.id from public.shipments s where s.assignment_id = t.assignment_id loop
    if r.status in ('dispatched', 'in_transit', 'delayed') then
      raise exception 'Record arrival and delivery for % before ending the journey', r.reference using errcode = '55000';
    end if;
    if r.status = 'arrived' and not exists (select 1 from public.delivery_notes where shipment_id = r.id and submitted_at is not null) then
      raise exception 'Submit the delivery details for % before ending the journey', r.reference using errcode = '55000';
    end if;
  end loop;
  if p_odometer is not null and t.odometer_start is not null and p_odometer < t.odometer_start then
    raise exception 'The end odometer reading cannot be lower than the start reading' using errcode = '23514';
  end if;
  update public.trips set status = 'completed', ended_at = v_when, odometer_end = p_odometer where id = t.id;
  update public.vehicles set availability_status = 'available', current_mileage_km = greatest(current_mileage_km, coalesce(p_odometer, 0)) where id = t.vehicle_id and availability_status = 'in_use';
  select bool_and(status in ('delivered', 'partially_delivered', 'failed_delivery', 'completed', 'cancelled')) into v_done from public.shipments where assignment_id = t.assignment_id;
  if coalesce(v_done, false) then update public.assignments set status = 'completed' where id = t.assignment_id; end if;
  update public.routes set status = 'completed' where id = (select route_id from public.assignments where id = t.assignment_id) and status = 'active';
  insert into public.trip_events (trip_id, driver_id, event_type, lat, lng, note, occurred_at, client_event_id, recorded_by, meta)
  values (t.id, t.driver_id, 'trip_completed', p_lat, p_lng, p_note, v_when, p_client_id, auth.uid(), jsonb_build_object('odometer', p_odometer));
  insert into public.trip_events (trip_id, driver_id, event_type, occurred_at, recorded_by) values (t.id, t.driver_id, 'tracking_stopped', v_when, auth.uid());
end $$;

-- BUSINESS RULE 12: GPS is accepted only for the driver's own in-progress trip. Batched + de-duplicated.
create or replace function public.record_gps(p_trip uuid, p_points jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare t public.trips; pt jsonb; v_n int := 0; v_at timestamptz; v_last timestamptz; v_ins int;
begin
  t := app.driver_trip(p_trip, false);
  if t.status <> 'in_progress' then raise exception 'GPS is only recorded during an active journey' using errcode = '55000'; end if;
  if jsonb_typeof(p_points) <> 'array' or jsonb_array_length(p_points) > 200 then raise exception 'Send at most 200 points per request' using errcode = '23514'; end if;
  select max(recorded_at) into v_last from public.gps_locations where trip_id = t.id;
  for pt in select x from jsonb_array_elements(p_points) x order by (x ->> 'recorded_at')::timestamptz loop
    v_at := (pt ->> 'recorded_at')::timestamptz;
    continue when v_at is null or v_at < t.started_at - interval '1 minute' or v_at > now() + interval '5 minutes';
    continue when v_last is not null and v_at < v_last + interval '3 seconds' and v_at >= v_last;   -- server-side throttle
    insert into public.gps_locations (trip_id, driver_id, vehicle_id, lat, lng, accuracy_m, speed_mps, heading, recorded_at)
    values (t.id, t.driver_id, t.vehicle_id, (pt ->> 'lat')::float8, (pt ->> 'lng')::float8, (pt ->> 'accuracy')::real,
            (pt ->> 'speed')::real, (pt ->> 'heading')::real, v_at)
    on conflict (trip_id, recorded_at) do nothing;
    get diagnostics v_ins = row_count;
    v_n := v_n + v_ins;
    v_last := greatest(coalesce(v_last, v_at), v_at);
  end loop;
  return v_n;
end $$;

-- Admin-recorded correction: appended as a new event that supersedes the original (originals are never edited).
create or replace function public.correct_trip_event(p_event uuid, p_note text, p_reason text, p_changes jsonb default '{}'::jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare e public.trip_events%rowtype; v_id uuid;
begin
  if not app.is_admin() then raise exception 'Only an Operations Manager or Super Admin can correct trip events' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) < 5 then raise exception 'A detailed reason is required' using errcode = '23514'; end if;
  select * into e from public.trip_events where id = p_event;
  if not found then raise exception 'Event not found' using errcode = 'P0002'; end if;
  insert into public.trip_events (trip_id, driver_id, shipment_id, event_type, note, occurred_at, supersedes_event_id, recorded_by, meta)
  values (e.trip_id, e.driver_id, e.shipment_id, 'correction', p_note, e.occurred_at, e.id, auth.uid(),
          jsonb_build_object('reason', p_reason, 'original_type', e.event_type, 'changes', p_changes))
  returning id into v_id;
  perform app.audit_event('correct_trip_event', 'trip_events', e.id::text, p_changes, p_reason);
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Incidents & expenses
-- ---------------------------------------------------------------------------
create or replace function public.report_incident(
  p_type text, p_severity text, p_description text, p_trip uuid default null, p_shipment uuid default null,
  p_lat double precision default null, p_lng double precision default null, p_photo_paths text[] default '{}',
  p_client_id uuid default null, p_occurred_at timestamptz default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_driver uuid := app.current_driver_id(); v_id uuid; t public.trips; v_veh uuid; v_when timestamptz := app.event_time(p_occurred_at);
  v_ev text; v_photos text[];
begin
  if v_driver is null then raise exception 'Only drivers can report incidents' using errcode = '42501'; end if;
  if p_client_id is not null then select id into v_id from public.incidents where client_id = p_client_id; if found then return v_id; end if; end if;
  if p_trip is not null then t := app.driver_trip(p_trip, false); v_veh := t.vehicle_id;
  else
    select tr.* into t from public.trips tr where tr.driver_id = v_driver and tr.status = 'in_progress' limit 1;
    v_veh := coalesce(t.vehicle_id, (select id from public.vehicles where default_driver_id = v_driver and deleted_at is null limit 1));
  end if;
  select coalesce(array_agg(x), '{}') into v_photos from unnest(coalesce(p_photo_paths, '{}')) x where x like auth.uid()::text || '/%';

  insert into public.incidents (driver_id, vehicle_id, trip_id, shipment_id, incident_type, severity, description, lat, lng, photo_paths, occurred_at, client_id)
  values (v_driver, v_veh, t.id, p_shipment, p_type, coalesce(p_severity, 'medium'), p_description, p_lat, p_lng, v_photos, v_when, p_client_id)
  returning id into v_id;

  if t.id is not null and t.status = 'in_progress' then
    v_ev := case p_type when 'accident' then 'accident' when 'breakdown' then 'breakdown' when 'road_closure' then 'road_closure' else 'note' end;
    insert into public.trip_events (trip_id, driver_id, shipment_id, event_type, cause, lat, lng, note, occurred_at, recorded_by, meta)
    values (t.id, v_driver, p_shipment, v_ev, case p_type when 'accident' then 'accident' when 'breakdown' then 'breakdown' when 'road_closure' then 'road_closure' end,
            p_lat, p_lng, p_description, v_when, auth.uid(), jsonb_build_object('incident_id', v_id, 'incident_type', p_type));
  end if;
  if p_type = 'breakdown' and v_veh is not null then
    insert into public.vehicle_maintenance (vehicle_id, kind, status, performed_on, description, incident_id, created_by)
    values (v_veh, 'breakdown', 'in_progress', v_when::date, left(p_description, 500), v_id, auth.uid());
  end if;
  return v_id;
end $$;

create or replace function public.update_incident(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare i public.incidents%rowtype;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_status not in ('acknowledged', 'investigating', 'resolved') then raise exception 'Invalid status' using errcode = '23514'; end if;
  if p_status = 'resolved' and (p_note is null or length(btrim(p_note)) < 3) then raise exception 'Add a resolution note' using errcode = '23514'; end if;
  update public.incidents set status = p_status, resolution_note = coalesce(p_note, resolution_note),
         resolved_by = case when p_status = 'resolved' then auth.uid() end, resolved_at = case when p_status = 'resolved' then now() end
   where id = p_id returning * into i;
  perform app.notify_user(app.driver_user(i.driver_id), 'incident_update', i.reference || ' is now ' || p_status, p_note, '/driver/incidents', 'info');
end $$;

create or replace function public.submit_expense(
  p_category text, p_amount numeric, p_description text default null, p_expense_date date default null, p_trip uuid default null,
  p_shipment uuid default null, p_receipt_path text default null, p_litres numeric default null, p_odometer numeric default null,
  p_client_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_driver uuid := app.current_driver_id(); v_id uuid; t public.trips; v_veh uuid; v_cur text;
begin
  if v_driver is null then raise exception 'Only drivers can submit driver expenses' using errcode = '42501'; end if;
  if p_client_id is not null then select id into v_id from public.expenses where client_id = p_client_id; if found then return v_id; end if; end if;
  if p_trip is not null then t := app.driver_trip(p_trip, false); v_veh := t.vehicle_id;
  else v_veh := (select vehicle_id from public.trips where driver_id = v_driver and status = 'in_progress' limit 1);
       if v_veh is null then v_veh := (select id from public.vehicles where default_driver_id = v_driver and deleted_at is null limit 1); end if; end if;
  if p_receipt_path is not null and p_receipt_path not like auth.uid()::text || '/%' then raise exception 'Receipt must be uploaded to your own folder' using errcode = '42501'; end if;
  v_cur := coalesce(app.setting('finance', 'currency'), 'GBP');
  insert into public.expenses (driver_id, vehicle_id, trip_id, shipment_id, category, amount, currency, description, expense_date, litres, odometer_km,
                               receipt_path, submitted_by, client_id)
  values (v_driver, v_veh, t.id, p_shipment, p_category, p_amount, v_cur, p_description, coalesce(p_expense_date, current_date), p_litres, p_odometer,
          p_receipt_path, auth.uid(), p_client_id) returning id into v_id;
  perform app.notify_roles(array['super_admin', 'operations_manager', 'finance_officer']::public.app_role[], 'expense_submitted',
    'Expense submitted: ' || v_cur || ' ' || p_amount, app.driver_name(v_driver) || ' · ' || p_category, '/admin/finance', 'info', jsonb_build_object('expense_id', v_id));
  return v_id;
end $$;

create or replace function public.review_expense(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare e public.expenses%rowtype;
begin
  if not app.can_view_finance() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_status not in ('approved', 'rejected') then raise exception 'Invalid status' using errcode = '23514'; end if;
  if p_status = 'rejected' and (p_note is null or length(btrim(p_note)) < 3) then raise exception 'Explain why the expense was rejected' using errcode = '23514'; end if;
  select * into e from public.expenses where id = p_id for update;
  if e.status <> 'submitted' then raise exception 'Expense was already %', e.status using errcode = '55000'; end if;
  update public.expenses set status = p_status, reviewed_by = auth.uid(), reviewed_at = now(), review_note = p_note where id = p_id;
  perform app.notify_user(app.driver_user(e.driver_id), 'expense_reviewed', 'Expense ' || p_status, e.reference || coalesce(': ' || p_note, ''), '/driver/expenses', 'info');
end $$;

-- ---------------------------------------------------------------------------
-- Invoices: configurable approval workflow (BUSINESS RULE 9)
-- ---------------------------------------------------------------------------
create or replace function app.invoice_issue_internal(p_invoice uuid, p_mode text) returns void
language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype; v_doc uuid; v_content jsonb; v_terms int := coalesce(app.setting('finance', 'payment_terms_days')::int, 30);
begin
  select * into inv from public.invoices where id = p_invoice for update;
  update public.invoices set status = 'issued', issue_date = current_date, due_date = current_date + v_terms, issued_at = now(),
         issued_by = auth.uid(), approval_mode = coalesce(approval_mode, p_mode) where id = p_invoice;
  select * into inv from public.invoices where id = p_invoice;
  v_content := jsonb_build_object('kind', 'invoice', 'company', app.company_block(), 'generated_at', now(),
    'invoice', jsonb_build_object('reference', inv.reference, 'issue_date', inv.issue_date, 'due_date', inv.due_date, 'currency', inv.currency,
       'subtotal', inv.subtotal, 'vat_rate', inv.vat_rate, 'vat_amount', inv.vat_amount, 'total', inv.total,
       'payment_instructions', inv.payment_instructions, 'notes', inv.notes,
       'shipment_reference', (select reference from public.shipments where id = inv.shipment_id)),
    'customer', (select jsonb_build_object('name', name, 'address', address, 'email', email, 'tax_number', tax_number) from public.customers where id = inv.customer_id),
    'items', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'description', description, 'quantity', quantity, 'weight_kg', weight_kg,
        'unit_price', unit_price, 'line_total', line_total) order by sort_order, description) from public.invoice_items where invoice_id = inv.id), '[]'::jsonb));
  if not exists (select 1 from public.documents where invoice_id = inv.id and doc_type = 'invoice' and status <> 'void') then
    -- the invoice document reuses the invoice reference so numbering stays 1:1
    v_doc := app.create_doc('invoice', 'INV', 'Invoice ' || inv.reference, v_content, 'approved', inv.shipment_id, null, null, null,
                            inv.customer_id, inv.id, false, false, inv.reference);
  end if;
end $$;

-- Builds the invoice for a delivered shipment and applies the rule configured for its invoice type.
create or replace function app.run_invoice_workflow(p_shipment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s public.shipments%rowtype; c public.customers%rowtype; rule public.invoice_approval_rules%rowtype; v_inv uuid; v_inv_row public.invoices%rowtype;
  v_vat numeric := coalesce(app.setting('finance', 'default_vat_rate')::numeric, 0);
begin
  select * into s from public.shipments where id = p_shipment;
  if exists (select 1 from public.invoices where shipment_id = p_shipment and status <> 'void') then
    return (select id from public.invoices where shipment_id = p_shipment and status <> 'void' limit 1);
  end if;
  select * into c from public.customers where id = s.customer_id;
  select * into rule from public.invoice_approval_rules where invoice_type = s.invoice_type;

  insert into public.invoices (customer_id, shipment_id, invoice_type, status, currency, vat_rate, payment_instructions, created_by)
  values (s.customer_id, s.id, s.invoice_type, 'draft', coalesce(app.setting('finance', 'currency'), 'GBP'), v_vat,
          app.setting('finance', 'payment_instructions'), auth.uid())
  returning id into v_inv;
  insert into public.invoice_items (invoice_id, kind, description, quantity, weight_kg, unit_price, sort_order)
  values (v_inv, 'transport', format('Freight transport %s → %s (%s)', s.origin_name, s.destination_name, s.reference), 1, s.total_weight_kg,
          coalesce(s.quoted_amount, 0), 0);
  select * into v_inv_row from public.invoices where id = v_inv;

  if v_inv_row.total <= 0 then
    perform app.notify_roles(array['super_admin', 'finance_officer']::public.app_role[], 'invoice_needs_price',
      'Draft invoice needs pricing: ' || v_inv_row.reference, s.reference || ' was delivered but has no agreed charge.', '/admin/finance', 'warning', jsonb_build_object('invoice_id', v_inv));
  elsif rule.auto_issue and (rule.auto_issue_max_amount is null or v_inv_row.total <= rule.auto_issue_max_amount) then
    update public.invoices set approval_mode = 'auto' where id = v_inv;
    perform app.invoice_issue_internal(v_inv, 'auto');
  else
    update public.invoices set status = 'pending_approval', submitted_at = now() where id = v_inv;
    perform app.notify_roles(rule.approver_roles, 'invoice_pending_approval', 'Invoice awaiting approval: ' || v_inv_row.reference,
      s.reference || ' · ' || v_inv_row.currency || ' ' || v_inv_row.total, '/admin/finance', 'warning', jsonb_build_object('invoice_id', v_inv));
  end if;
  return v_inv;
end $$;

create or replace function public.create_invoice(
  p_customer uuid, p_shipment uuid default null, p_invoice_type text default null, p_items jsonb default '[]'::jsonb,
  p_vat_rate numeric default null, p_notes text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_type text; it jsonb; v_i int := 0;
begin
  if not app.can_finance() then raise exception 'Only finance staff can create invoices' using errcode = '42501'; end if;
  v_type := coalesce(p_invoice_type, (select invoice_type from public.shipments where id = p_shipment), (select default_invoice_type from public.customers where id = p_customer), 'standard');
  insert into public.invoices (customer_id, shipment_id, invoice_type, currency, vat_rate, payment_instructions, notes, created_by)
  values (p_customer, p_shipment, v_type, coalesce(app.setting('finance', 'currency'), 'GBP'),
          coalesce(p_vat_rate, app.setting('finance', 'default_vat_rate')::numeric, 0), app.setting('finance', 'payment_instructions'), p_notes, auth.uid())
  returning id into v_id;
  for it in select * from jsonb_array_elements(p_items) loop
    insert into public.invoice_items (invoice_id, kind, description, quantity, weight_kg, unit_price, sort_order)
    values (v_id, coalesce(it ->> 'kind', 'transport'), it ->> 'description', coalesce((it ->> 'quantity')::numeric, 1),
            nullif(it ->> 'weight_kg', '')::numeric, coalesce((it ->> 'unit_price')::numeric, 0), v_i);
    v_i := v_i + 1;
  end loop;
  return v_id;
end $$;

create or replace function public.submit_invoice_for_approval(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype; rule public.invoice_approval_rules%rowtype;
begin
  if not app.can_finance() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into inv from public.invoices where id = p_id for update;
  if inv.status <> 'draft' then raise exception 'Only drafts can be submitted' using errcode = '55000'; end if;
  if inv.total <= 0 then raise exception 'Add at least one priced line before submitting' using errcode = '23514'; end if;
  select * into rule from public.invoice_approval_rules where invoice_type = inv.invoice_type;
  update public.invoices set status = 'pending_approval', submitted_at = now() where id = p_id;
  perform app.notify_roles(rule.approver_roles, 'invoice_pending_approval', 'Invoice awaiting approval: ' || inv.reference, null, '/admin/finance', 'warning', jsonb_build_object('invoice_id', p_id));
end $$;

create or replace function public.approve_invoice(p_id uuid, p_issue boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype; rule public.invoice_approval_rules%rowtype; v_role public.app_role := app.user_role();
begin
  select * into inv from public.invoices where id = p_id for update;
  if not found then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  select * into rule from public.invoice_approval_rules where invoice_type = inv.invoice_type;
  if v_role is null or not (v_role = any (rule.approver_roles) or v_role = 'super_admin') then
    raise exception 'Your role is not authorised to approve "%" invoices', rule.label using errcode = '42501';
  end if;
  if inv.status not in ('draft', 'pending_approval') then raise exception 'Invoice is already %', inv.status using errcode = '55000'; end if;
  if inv.total <= 0 then raise exception 'An invoice with a zero total cannot be approved' using errcode = '23514'; end if;
  if rule.requires_delivery_confirmation and inv.shipment_id is not null
     and (select status from public.shipments where id = inv.shipment_id) not in ('delivered', 'partially_delivered', 'completed') then
    raise exception 'Delivery has not been confirmed for this shipment yet' using errcode = '23514';
  end if;
  update public.invoices set status = 'approved', approval_mode = 'manual', approved_by = auth.uid(), approved_at = now() where id = p_id;
  perform app.audit_event('approve_invoice', 'invoices', p_id::text, jsonb_build_object('issue', p_issue), null);
  if p_issue then perform app.invoice_issue_internal(p_id, 'manual'); end if;
end $$;

create or replace function public.issue_invoice(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype;
begin
  if not app.can_finance() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into inv from public.invoices where id = p_id for update;
  if inv.status <> 'approved' then raise exception 'Only approved invoices can be issued (status: %)', inv.status using errcode = '55000'; end if;
  perform app.invoice_issue_internal(p_id, 'manual');
end $$;

create or replace function public.void_invoice(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype;
begin
  if not app.can_finance() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) < 5 then raise exception 'A reason is required to void an invoice' using errcode = '23514'; end if;
  select * into inv from public.invoices where id = p_id for update;
  if inv.amount_paid > 0 then raise exception 'Payments exist against this invoice; it cannot be voided' using errcode = '55000'; end if;
  update public.invoices set status = 'void', voided_at = now(), void_reason = p_reason where id = p_id;
  update public.documents set status = 'void' where invoice_id = p_id and doc_type = 'invoice';
  perform app.audit_event('void_invoice', 'invoices', p_id::text, null, p_reason);
end $$;

create or replace function public.record_payment(
  p_invoice uuid, p_amount numeric, p_method text default 'bank_transfer', p_paid_on date default null, p_reference text default null, p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype; v_id uuid;
begin
  if not app.can_finance() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into inv from public.invoices where id = p_invoice for update;
  if inv.status not in ('issued', 'partially_paid') then raise exception 'Payments can only be recorded against issued invoices' using errcode = '55000'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a payment amount' using errcode = '23514'; end if;
  if p_amount > inv.total - inv.amount_paid then raise exception 'Payment exceeds the outstanding balance of %', inv.total - inv.amount_paid using errcode = '23514'; end if;
  insert into public.payments (invoice_id, amount, method, paid_on, reference, note, recorded_by)
  values (p_invoice, p_amount, p_method, coalesce(p_paid_on, current_date), p_reference, p_note, auth.uid()) returning id into v_id;
  update public.invoices set amount_paid = amount_paid + p_amount,
         status = case when amount_paid + p_amount >= total then 'paid' else 'partially_paid' end where id = p_invoice;
  return v_id;
end $$;

-- Quote → shipment conversion (creates the customer if needed)
create or replace function public.convert_quote_to_shipment(p_quote uuid, p_customer uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare q public.quote_requests%rowtype; v_cust uuid := p_customer; v_ship uuid;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into q from public.quote_requests where id = p_quote for update;
  if not found then raise exception 'Quote request not found' using errcode = 'P0002'; end if;
  if q.converted_shipment_id is not null then return q.converted_shipment_id; end if;
  if v_cust is null then
    insert into public.customers (name, contact_name, email, phone, created_by)
    values (coalesce(nullif(btrim(q.business), ''), q.name), q.name, q.email, q.phone, auth.uid()) returning id into v_cust;
  end if;
  insert into public.shipments (customer_id, quote_request_id, service_type, origin_name, destination_name, internal_notes, est_departure, created_by)
  values (v_cust, q.id, q.service, q.origin, q.destination, 'From quote ' || q.reference || E'\nCargo: ' || q.cargo || coalesce(E'\nRequirements: ' || q.requirements, ''),
          q.preferred_date::timestamptz, auth.uid()) returning id into v_ship;
  update public.quote_requests set status = 'won', converted_shipment_id = v_ship, handled_by = auth.uid() where id = p_quote;
  return v_ship;
end $$;
